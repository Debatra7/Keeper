-- Analytics expansion (spec §14): taxonomy-driven event ingestion, compact
-- actor-day rollups for DAU/WAU/MAU + retention, separate ops telemetry,
-- expanded daily aggregation, and defined retention windows.
--
-- Retention: raw product events 90d, ops events 30d, actor-days 400d.
-- New product/ops events are added by inserting into
-- keeper_analytics_event_types — no migration required per event.

-- ---------------------------------------------------------------------------
-- 1. Event taxonomy (controlled allowlist, admin-managed)
-- ---------------------------------------------------------------------------
create table public.keeper_analytics_event_types (
  key text primary key check (char_length(key) between 1 and 100),
  kind text not null check (kind in ('product','ops')),
  description text,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.keeper_analytics_event_types(key, kind, description) values
  ('app_open', 'product', 'Application opened'),
  ('feature_used', 'product', 'Feature interaction (event_data.feature label only)'),
  ('limit_hit', 'product', 'Anonymous/account limit reached'),
  ('login_prompt_shown', 'product', 'Sign-in prompt displayed'),
  ('login_prompt_dismissed', 'product', 'Sign-in prompt dismissed'),
  ('login_completed', 'product', 'Successful sign-in'),
  ('import_started', 'product', 'Import flow started'),
  ('import_completed', 'product', 'Import finished (event_data.kind = format)'),
  ('export_completed', 'product', 'Export finished'),
  ('sync_error', 'product', 'User-visible sync failure'),
  ('sync_completed', 'product', 'Sync cycle completed successfully'),
  ('checkpoint_created', 'product', 'Checkpoint snapshot created'),
  ('restore_completed', 'product', 'Checkpoint restore finished'),
  ('anonymous_limit_reached', 'product', 'Anonymous-mode quota wall hit'),
  ('onboarding_completed', 'product', 'First-run onboarding finished/dismissed'),
  ('bookmark_created', 'product', 'Bookmark added'),
  ('collection_created', 'product', 'Collection created'),
  ('widget_added', 'product', 'Dashboard widget added'),
  ('theme_applied', 'product', 'Theme applied to workspace'),
  ('settings_changed', 'product', 'User settings saved (no values collected)'),
  ('asset_uploaded', 'product', 'Asset upload finished'),
  ('deletion_requested', 'product', 'Account/data deletion requested'),
  ('deletion_cancelled', 'product', 'Scheduled deletion cancelled'),
  ('account_deleted', 'product', 'Account permanently deleted'),
  ('sync_push', 'ops', 'Mutation push batch (duration_ms, counts)'),
  ('sync_pull', 'ops', 'Change pull batch (duration_ms, counts)'),
  ('sync_apply_failed', 'ops', 'Server rejected a mutation batch'),
  ('rpc_failed', 'ops', 'Privileged RPC call failed (error_code only)'),
  ('asset_upload_failed', 'ops', 'Asset upload/storage failure')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Ops telemetry events (separate from product analytics per spec §14.2)
-- ---------------------------------------------------------------------------
create table public.keeper_ops_events (
  id uuid not null default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  anonymous_id text,
  event_name text not null,
  event_version smallint not null default 1,
  duration_ms numeric check (duration_ms is null or duration_ms >= 0),
  error_code text check (error_code is null or char_length(error_code) <= 100),
  dimensions jsonb not null default '{}'::jsonb check (octet_length(dimensions::text) <= 2048),
  occurred_at timestamptz not null default now(),
  received_at timestamptz not null default now(),
  primary key (id)
);
create index keeper_ops_events_name_idx on public.keeper_ops_events(event_name, occurred_at);
create index keeper_ops_events_occurred_idx on public.keeper_ops_events(occurred_at);

-- ---------------------------------------------------------------------------
-- 3. Compact per-actor daily rollup + anonymous→registered identity links
-- ---------------------------------------------------------------------------
create table public.keeper_analytics_actor_days (
  actor_key text not null,
  event_date date not null,
  user_id uuid,
  is_registered boolean not null default false,
  event_count integer not null default 0,
  first_event_at timestamptz not null,
  last_event_at timestamptz not null,
  primary key (actor_key, event_date)
);
create index keeper_actor_days_date_idx on public.keeper_analytics_actor_days(event_date);
create index keeper_actor_days_user_idx
  on public.keeper_analytics_actor_days(user_id) where user_id is not null;

create table public.keeper_analytics_identity_links (
  anonymous_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  linked_at timestamptz not null default now(),
  primary key (anonymous_id, user_id)
);
create index keeper_identity_links_user_idx on public.keeper_analytics_identity_links(user_id);

-- Backfill actor-days from retained raw events so rollups are immediately useful.
insert into public.keeper_analytics_actor_days(
    actor_key, event_date, user_id, is_registered, event_count, first_event_at, last_event_at)
select coalesce(e.user_id::text, e.anonymous_id, 'unknown'),
       e.occurred_at::date,
       e.user_id,
       e.user_id is not null,
       count(*),
       min(e.occurred_at),
       max(e.occurred_at)
  from public.keeper_analytics_events e
 group by 1, 2, 3, 4
on conflict (actor_key, event_date) do nothing;

insert into public.keeper_analytics_identity_links(anonymous_id, user_id)
select distinct e.anonymous_id, e.user_id
  from public.keeper_analytics_events e
 where e.user_id is not null and e.anonymous_id is not null and e.anonymous_id <> ''
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 4. Product analytics ingestion — taxonomy-validated, feeds actor-days
-- ---------------------------------------------------------------------------
create or replace function public.keeper_submit_analytics(p_events jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); e jsonb; n int := 0;
        ev_at timestamptz; akey text; aid text;
begin
  if jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 50 then
    raise exception 'invalid_events';
  end if;
  for e in select * from jsonb_array_elements(p_events) loop
    if exists (select 1 from public.keeper_analytics_event_types t
                where t.key = e->>'event_name'
                  and t.kind = 'product' and t.enabled)
       and octet_length(coalesce(e->'event_data','{}'::jsonb)::text) <= 4096 then
      ev_at := coalesce(nullif(e->>'occurred_at','')::timestamptz, now());
      aid := nullif(e->>'anonymous_id','');
      insert into public.keeper_analytics_events(user_id, anonymous_id, event_name,
        event_version, platform, app_version, event_data, occurred_at)
      values (uid, aid, e->>'event_name',
        coalesce((e->>'event_version')::smallint,1), e->>'platform', e->>'app_version',
        coalesce(e->'event_data','{}'::jsonb), ev_at);

      akey := coalesce(uid::text, aid, 'unknown');
      insert into public.keeper_analytics_actor_days(
          actor_key, event_date, user_id, is_registered, event_count,
          first_event_at, last_event_at)
      values (akey, ev_at::date, uid, uid is not null, 1, ev_at, ev_at)
      on conflict (actor_key, event_date) do update set
        event_count = keeper_analytics_actor_days.event_count + 1,
        first_event_at = least(keeper_analytics_actor_days.first_event_at, excluded.first_event_at),
        last_event_at = greatest(keeper_analytics_actor_days.last_event_at, excluded.last_event_at),
        is_registered = keeper_analytics_actor_days.is_registered or excluded.is_registered,
        user_id = coalesce(keeper_analytics_actor_days.user_id, excluded.user_id);

      if uid is not null and aid is not null then
        insert into public.keeper_analytics_identity_links(anonymous_id, user_id)
        values (aid, uid) on conflict do nothing;
      end if;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Ops telemetry ingestion — separate table, ops taxonomy only
-- ---------------------------------------------------------------------------
create or replace function public.keeper_submit_telemetry(p_events jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); e jsonb; n int := 0;
        ev_at timestamptz; aid text;
begin
  if jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 50 then
    raise exception 'invalid_events';
  end if;
  for e in select * from jsonb_array_elements(p_events) loop
    if exists (select 1 from public.keeper_analytics_event_types t
                where t.key = e->>'event_name'
                  and t.kind = 'ops' and t.enabled)
       and octet_length(coalesce(coalesce(e->'dimensions', e->'event_data','{}'::jsonb))::text) <= 2048 then
      ev_at := coalesce(nullif(e->>'occurred_at','')::timestamptz, now());
      aid := nullif(e->>'anonymous_id','');
      insert into public.keeper_ops_events(user_id, anonymous_id, event_name,
        event_version, duration_ms, error_code, dimensions, occurred_at)
      values (uid, aid, e->>'event_name',
        coalesce((e->>'event_version')::smallint,1),
        nullif(e->>'duration_ms','')::numeric,
        nullif(left(coalesce(e->>'error_code',''), 100), ''),
        coalesce(e->'dimensions', e->'event_data', '{}'::jsonb), ev_at);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Daily rollup — trustworthy server-side aggregates (spec §14.3)
-- ---------------------------------------------------------------------------
create or replace function public.keeper_rollup_analytics(p_date date default current_date)
returns void language plpgsql security definer set search_path = public as $$
declare
  d0 date := p_date;
  d6 date := p_date - 6;
  d29 date := p_date - 29;
begin
  -- Activity windows from compact actor-days.
  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, m.metric_name, '{}'::jsonb, m.metric_value
    from (values
      ('dau', (select count(distinct actor_key) from public.keeper_analytics_actor_days
                where event_date = d0)),
      ('wau', (select count(distinct actor_key) from public.keeper_analytics_actor_days
                where event_date between d6 and d0)),
      ('mau', (select count(distinct actor_key) from public.keeper_analytics_actor_days
                where event_date between d29 and d0)),
      ('new_actors', (select count(*) from public.keeper_analytics_actor_days
                where event_date = d0 and first_event_at::date = d0)),
      ('registered_active', (select count(distinct user_id) from public.keeper_analytics_actor_days
                where event_date = d0 and user_id is not null)),
      ('registered_users_total', (select count(*) from public.keeper_profiles)),
      ('signups', (select count(*) from public.keeper_profiles
                where created_at::date = d0))
    ) as m(metric_name, metric_value)
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();

  -- Event-derived metrics with controlled dimensions.
  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, 'events_total', '{}'::jsonb, count(*)
    from public.keeper_analytics_events where occurred_at::date = d0
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();

  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, 'events_by_name', jsonb_build_object('event_name', e.event_name), count(*)
    from public.keeper_analytics_events e where e.occurred_at::date = d0
   group by e.event_name
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();

  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, 'feature_usage', jsonb_build_object('feature', f.feature), count(*)
    from (select e.event_data->>'feature' as feature
            from public.keeper_analytics_events e
           where e.occurred_at::date = d0 and e.event_name = 'feature_used') f
   where f.feature is not null and f.feature <> ''
   group by f.feature
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();

  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, 'platform_share', jsonb_build_object('platform', coalesce(e.platform, 'unknown')), count(*)
    from public.keeper_analytics_events e where e.occurred_at::date = d0
   group by coalesce(e.platform, 'unknown')
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();

  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, 'version_share', jsonb_build_object('app_version', coalesce(e.app_version, 'unknown')), count(*)
    from public.keeper_analytics_events e where e.occurred_at::date = d0
   group by coalesce(e.app_version, 'unknown')
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();

  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, m.metric_name, '{}'::jsonb, m.metric_value
    from (values
      ('limit_hits', (select count(*) from public.keeper_analytics_events
                where occurred_at::date = d0 and event_name = 'limit_hit')),
      ('anonymous_limit_hits', (select count(*) from public.keeper_analytics_events
                where occurred_at::date = d0 and event_name = 'anonymous_limit_reached')),
      ('sync_errors', (select count(*) from public.keeper_analytics_events
                where occurred_at::date = d0 and event_name = 'sync_error')),
      ('deletions_requested', (select count(*) from public.keeper_analytics_events
                where occurred_at::date = d0 and event_name = 'deletion_requested')),
      ('accounts_deleted', (select count(*) from public.keeper_analytics_events
                where occurred_at::date = d0 and event_name = 'account_deleted'))
    ) as m(metric_name, metric_value)
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();

  -- Workspace/storage snapshots (global totals, content-free).
  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, m.metric_name, '{}'::jsonb, m.metric_value
    from (values
      ('bookmarks_total', (select count(*) from public.keeper_bookmarks where deleted_at is null)),
      ('collections_total', (select count(*) from public.keeper_collections where deleted_at is null)),
      ('lists_total', (select count(*) from public.keeper_lists where deleted_at is null)),
      ('widgets_total', (select count(*) from public.keeper_widgets where deleted_at is null)),
      ('assets_bytes_total', (select coalesce(sum(file_size_bytes), 0) from public.keeper_assets where deleted_at is null))
    ) as m(metric_name, metric_value)
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();

  -- Ops health rollups (30d retention table; daily counts + avg duration).
  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, 'ops_events_by_name', jsonb_build_object('event_name', o.event_name), count(*)
    from public.keeper_ops_events o where o.occurred_at::date = d0
   group by o.event_name
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();

  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, 'ops_duration_avg_ms', jsonb_build_object('event_name', o.event_name),
         round(avg(o.duration_ms)::numeric, 2)
    from public.keeper_ops_events o
   where o.occurred_at::date = d0 and o.duration_ms is not null
   group by o.event_name
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();
end $$;

-- ---------------------------------------------------------------------------
-- 7. Retention purge (spec §14.2): raw events 90d, ops 30d, actor-days 400d.
-- Scheduled via keeper_analytics_jobs migration / admin-analytics run-rollup.
-- ---------------------------------------------------------------------------
create or replace function public.keeper_purge_analytics()
returns jsonb language plpgsql security definer set search_path = public as $$
declare n_events bigint; n_ops bigint; n_days bigint;
begin
  delete from public.keeper_analytics_events
   where occurred_at < now() - interval '90 days';
  get diagnostics n_events = row_count;
  delete from public.keeper_ops_events
   where occurred_at < now() - interval '30 days';
  get diagnostics n_ops = row_count;
  delete from public.keeper_analytics_actor_days
   where event_date < current_date - 400;
  get diagnostics n_days = row_count;
  return jsonb_build_object('events', n_events, 'ops_events', n_ops, 'actor_days', n_days);
end $$;

-- ---------------------------------------------------------------------------
-- 8. RLS + grants
-- ---------------------------------------------------------------------------
alter table public.keeper_analytics_event_types enable row level security;
alter table public.keeper_ops_events enable row level security;
alter table public.keeper_analytics_actor_days enable row level security;
alter table public.keeper_analytics_identity_links enable row level security;

drop policy if exists keeper_taxonomy_read on public.keeper_analytics_event_types;
create policy keeper_taxonomy_read on public.keeper_analytics_event_types
  for select to authenticated using (true);

-- Admin/service-role only tables: strip any default-privilege grants so the
-- API roles can't reach them even though RLS already denies row access.
revoke all on public.keeper_ops_events,
  public.keeper_analytics_actor_days,
  public.keeper_analytics_identity_links
  from anon, authenticated;

create index keeper_analytics_events_occurred_idx on public.keeper_analytics_events(occurred_at);

grant select on public.keeper_analytics_event_types to authenticated;

revoke all on function public.keeper_submit_analytics(jsonb) from public;
revoke all on function public.keeper_submit_telemetry(jsonb) from public;
revoke all on function public.keeper_rollup_analytics(date) from public;
revoke all on function public.keeper_purge_analytics() from public;
grant execute on function public.keeper_submit_analytics(jsonb) to authenticated;
grant execute on function public.keeper_submit_telemetry(jsonb) to authenticated;
-- rollup/purge are service-role-only (pg_cron / admin-analytics run-rollup).
grant execute on function public.keeper_rollup_analytics(date) to service_role;
grant execute on function public.keeper_purge_analytics() to service_role;
