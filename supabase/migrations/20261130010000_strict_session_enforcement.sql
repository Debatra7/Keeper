-- Strict session enforcement for every database request.
--
-- 1. keeper_session_ok() validates the caller's JWT session_id against
--    auth.sessions AND verifies no keeper_devices row bound to that session
--    is revoked. It raises instead of returning false so revoked callers get
--    a loud 'session_revoked'/'device_revoked' error on ANY request.
-- 2. A restrictive RLS policy (keeper_session_guard) is installed on every
--    public.keeper_* table, so direct PostgREST table reads/writes are
--    checked on every call — not just RPCs.
-- 3. keeper_assert_session() now delegates to keeper_session_ok(), and the
--    remaining client-facing RPCs (checkpoints, deletion, entitlements,
--    analytics) invoke it right after their auth check.
--
-- Anon callers and tokens without a session_id claim pass through; RLS and
-- auth.uid() continue to handle authorization as before.

create or replace function public.keeper_session_ok()
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  sid uuid;
begin
  if uid is null then return true; end if;
  sid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  if sid is null then return true; end if;
  if not exists (
    select 1 from auth.sessions s where s.id = sid and s.user_id = uid
  ) then
    raise exception 'session_revoked';
  end if;
  if exists (
    select 1 from public.keeper_devices d
     where d.session_id = sid and d.user_id = uid and d.revoked_at is not null
  ) then
    raise exception 'device_revoked';
  end if;
  return true;
end $$;

create or replace function public.keeper_assert_session()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  perform public.keeper_session_ok();
end $$;

revoke all on function public.keeper_session_ok() from public, anon, authenticated;
grant execute on function public.keeper_session_ok() to authenticated;

-- Restrictive guard on every keeper_* table. Restrictive policies AND with
-- the existing permissive policies; 'to authenticated' leaves anon access
-- (e.g. keeper_site_config) untouched. The function raises on violation, so
-- revoked sessions get an explicit error instead of silently empty reads.
do $$
declare
  t text;
begin
  for t in
    select tablename from pg_tables
     where schemaname = 'public' and tablename ~ '^keeper_'
     order by tablename
  loop
    if not exists (
      select 1 from pg_policies
       where schemaname = 'public' and tablename = t
         and policyname = 'keeper_session_guard'
    ) then
      execute format(
        'create policy keeper_session_guard on public.%I as restrictive for all to authenticated using (public.keeper_session_ok()) with check (public.keeper_session_ok())',
        t
      );
    end if;
  end loop;
end $$;

-- source: 20261129010000_keeper_checkpoint_limit_delete.sql
create or replace function public.keeper_create_checkpoint(p_type text default 'manual')
returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
        snap jsonb; cid uuid; keep_limit int := 10; cnt int;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  perform public.keeper_assert_session();
  if p_type not in ('manual','automatic','pre_restore') then
    raise exception 'invalid_checkpoint_type';
  end if;
  if not public.keeper_within_limit(uid, 'checkpoints', 0) then
    -- enabled check only; count limit handled below
    null;
  end if;
  snap := public.keeper_workspace_snapshot();
  insert into public.keeper_checkpoints(user_id, checkpoint_type, snapshot)
  values (uid, p_type, snap) returning id into cid;
  -- retention: keep newest 10
  delete from public.keeper_checkpoints
   where user_id = uid and id not in (
     select id from public.keeper_checkpoints where user_id = uid
      order by created_at desc limit keep_limit);
  select count(*) into cnt from public.keeper_checkpoints where user_id = uid;
  return jsonb_build_object('checkpoint_id', cid, 'retained', cnt);
end $$;

-- source: 20261129010000_keeper_checkpoint_limit_delete.sql
create or replace function public.keeper_delete_checkpoint(p_id uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  perform public.keeper_assert_session();
  delete from public.keeper_checkpoints
   where id = p_id and user_id = uid;
  return found;
end $$;

-- source: 20261128000000_keeper_v2_schema.sql
create or replace function public.keeper_list_checkpoints()
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  perform public.keeper_assert_session();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'type', c.checkpoint_type, 'version', c.checkpoint_version,
      'created_at', c.created_at)
      order by c.created_at desc)
    from public.keeper_checkpoints c where user_id = uid), '[]'::jsonb);
end $$;

-- source: 20261128000000_keeper_v2_schema.sql
create or replace function public.keeper_deletion_status()
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); d jsonb;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  perform public.keeper_assert_session();
  select data into d from public.keeper_user_data
   where user_id = uid and data_key = 'account.deletion_scheduled_at';
  return coalesce(d, 'null'::jsonb);
end $$;

-- source: 20261128000000_keeper_v2_schema.sql
create or replace function public.keeper_request_deletion()
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); grace interval := interval '14 days';
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  perform public.keeper_assert_session();
  insert into public.keeper_user_data(user_id, data_key, data_version, data)
  values (uid, 'account.deletion_scheduled_at', 1,
          jsonb_build_object('delete_after', now() + grace, 'requested_at', now()))
  on conflict (user_id, data_key) do update set data = excluded.data, updated_at = now();
  insert into public.keeper_notifications(user_id, notification_type, title, body, data)
  values (uid, 'account_deletion', 'Account deletion scheduled',
          'Your account and data will be permanently deleted in 14 days. You can cancel anytime in Settings.',
          '{}'::jsonb);
  insert into public.keeper_activity_log(user_id, event_type, summary)
  values (uid, 'account_deletion_requested', 'Account deletion requested (14-day grace period)');
  return jsonb_build_object('delete_after', now() + grace);
end $$;

-- source: 20261128000000_keeper_v2_schema.sql
create or replace function public.keeper_cancel_deletion()
returns boolean language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  perform public.keeper_assert_session();
  delete from public.keeper_user_data
   where user_id = uid and data_key = 'account.deletion_scheduled_at';
  return found;
end $$;

-- source: 20261128000000_keeper_v2_schema.sql
create or replace function public.keeper_effective_entitlements(p_user uuid)
returns table (entitlement_key text, tier_key text, value jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  -- callers may only resolve their own entitlements (service role: auth.uid() is null)
  if auth.uid() is not null and p_user is distinct from auth.uid() then
    raise exception 'forbidden';
  end if;
  perform public.keeper_assert_session();
  return query
  with tiers as (
    select coalesce(
      (select e.tier_key from public.keeper_entitlements e
        where e.user_id = p_user and e.entitlement_key = '__tier__'
          and (e.effective_until is null or e.effective_until > now())
        order by e.effective_from desc limit 1),
      'free'
    ) as tier_key
  ),
  candidates as (
    select e.entitlement_key, e.tier_key, e.user_id, e.value, e.effective_from
    from public.keeper_entitlements e, tiers t
    where e.entitlement_key <> '__tier__'
      and (e.effective_until is null or e.effective_until > now())
      and (
        e.user_id = p_user
        or (e.user_id is null and e.tier_key in (t.tier_key, 'free'))
      )
  )
  select distinct on (c.entitlement_key)
    c.entitlement_key, c.tier_key, c.value
  from candidates c
  order by c.entitlement_key,
    case when c.user_id = p_user then 0 else 1 end,
    case when c.tier_key <> 'free' then 0 else 1 end,
    c.effective_from desc;
end $$;

-- source: 20261128000000_keeper_v2_schema.sql
create or replace function public.keeper_submit_analytics(p_events jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); e jsonb; n int := 0;
        allowed text[] := array[
          'app_open','feature_used','limit_hit','login_prompt_shown','login_completed',
          'import_started','import_completed','export_completed','sync_error',
          'checkpoint_created','restore_completed','anonymous_limit_reached'
        ];
begin
  perform public.keeper_assert_session();
  if jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 50 then
    raise exception 'invalid_events';
  end if;
  for e in select * from jsonb_array_elements(p_events) loop
    if e->>'event_name' = any(allowed)
       and octet_length(coalesce(e->'event_data','{}'::jsonb)::text) <= 4096 then
      insert into public.keeper_analytics_events(user_id, anonymous_id, event_name,
        event_version, platform, app_version, event_data, occurred_at)
      values (uid, nullif(e->>'anonymous_id',''), e->>'event_name',
        coalesce((e->>'event_version')::smallint,1), e->>'platform', e->>'app_version',
        coalesce(e->'event_data','{}'::jsonb),
        coalesce(nullif(e->>'occurred_at','')::timestamptz, now()));
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
