-- Device session tracking, security notifications, audit logging,
-- and storage session guard.
--
-- keeper_sessions records every Supabase Auth session (JWT session_id) seen
-- per device with request metadata; revoking a device now kills ALL auth
-- sessions ever bound to it, not just the latest. New-device sign-ins and
-- revocations/restorals/removals emit keeper_notifications +
-- keeper_activity_log entries. Storage access is guarded by a single
-- restrictive policy so revoked sessions cannot touch keeper buckets.

alter table public.keeper_devices
  add column if not exists last_user_agent text,
  add column if not exists last_ip text;

create table if not exists public.keeper_sessions (
  id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid references public.keeper_devices(id) on delete set null,
  user_agent text,
  ip text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (id)
);
create index if not exists keeper_sessions_user_idx on public.keeper_sessions(user_id, last_seen_at desc);
create index if not exists keeper_sessions_device_idx on public.keeper_sessions(device_id);

alter table public.keeper_sessions enable row level security;
grant select on public.keeper_sessions to authenticated;
create policy keeper_sessions_owner_read on public.keeper_sessions
  for select to authenticated using (user_id = auth.uid());
create policy keeper_session_guard on public.keeper_sessions
  as restrictive for all to authenticated
  using (public.keeper_session_ok()) with check (public.keeper_session_ok());

-- Upserts the auth session row for the caller and refreshes device metadata.
create or replace function public.keeper_touch_session(
  p_session uuid, p_device uuid, p_user_agent text, p_ip text
) returns void language plpgsql security definer set search_path = public as $$
begin
  update public.keeper_devices
     set last_user_agent = p_user_agent, last_ip = p_ip
   where id = p_device and user_id = auth.uid();
  if p_session is null then return; end if;
  insert into public.keeper_sessions(id, user_id, device_id, user_agent, ip)
  select p_session, auth.uid(), p_device, p_user_agent, p_ip
  on conflict (id) do update set
    device_id = excluded.device_id,
    last_seen_at = now(),
    user_agent = excluded.user_agent,
    ip = excluded.ip;
end $$;

-- Removes the device record entirely. Only allowed for revoked devices;
-- session history rows are kept (device_id set null) for audit.
create or replace function public.keeper_remove_device(p_device_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  delete from public.keeper_devices
   where id = p_device_id and user_id = auth.uid() and revoked_at is not null;
  if found then
    insert into public.keeper_activity_log(user_id, event_type, entity_type, entity_id, summary)
    values (auth.uid(), 'device_removed', 'device', p_device_id, 'Device record removed');
  end if;
  return found;
end $$;

-- Revocation now kills every auth session ever bound to the device.
create or replace function public.keeper_revoke_device(p_device_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  did_label text;
  did_platform text;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  update public.keeper_devices
     set revoked_at = now()
   where id = p_device_id and user_id = uid and revoked_at is null
  returning device_label, platform into did_label, did_platform;
  if not found then return false; end if;

  -- Kill every Supabase Auth session bound to this device (tracked sessions
  -- plus the legacy latest-session binding on keeper_devices).
  delete from auth.sessions s
   using public.keeper_sessions ks
   where ks.device_id = p_device_id and ks.user_id = uid
     and s.id = ks.id and s.user_id = uid;
  delete from auth.sessions
   where user_id = uid
     and id = (select session_id from public.keeper_devices where id = p_device_id);

  update public.keeper_sessions
     set revoked_at = now()
   where device_id = p_device_id and user_id = uid and revoked_at is null;

  insert into public.keeper_notifications(user_id, notification_type, title, body, data)
  values (uid, 'security', 'Device access revoked',
    'Sync access was revoked for ' || coalesce(did_label, did_platform, 'a device') ||
    '. Its sessions were signed out and it must sign in again after being restored.',
    jsonb_build_object('device_id', p_device_id));
  insert into public.keeper_activity_log(user_id, event_type, entity_type, entity_id, summary, metadata)
  values (uid, 'device_revoked', 'device', p_device_id,
    'Device revoked: ' || coalesce(did_label, did_platform, 'unknown'),
    jsonb_build_object('platform', did_platform));
  return true;
end $$;

revoke all on function public.keeper_touch_session(uuid, uuid, text, text) from public, anon;
grant execute on function public.keeper_touch_session(uuid, uuid, text, text) to authenticated;
revoke all on function public.keeper_remove_device(uuid) from public, anon;
grant execute on function public.keeper_remove_device(uuid) to authenticated;

create or replace function public.keeper_register_device(
  p_label text default null,
  p_platform text default 'web',
  p_version text default null,
  p_device_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  did uuid := p_device_id;
  existing public.keeper_devices%rowtype;
  dev_limit int;
  dev_count bigint;
  dev_platform text := coalesce(p_platform, 'web');
  sid uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  hdr jsonb;
  ua text;
  ip text;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  begin
    hdr := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);
  exception when others then hdr := '{}'::jsonb; end;
  ua := left(coalesce(hdr->>'user-agent', ''), 300);
  ip := left(split_part(coalesce(hdr->>'x-forwarded-for', hdr->>'x-real-ip', ''), ',', 1), 100);

  if did is not null then
    select * into existing from public.keeper_devices where id = did;
    if found then
      if existing.user_id <> uid then raise exception 'device_id_conflict'; end if;
      if existing.revoked_at is not null then
        return jsonb_build_object(
          'device_id', did,
          'status', 'revoked',
          'revoked_at', existing.revoked_at
        );
      end if;
      update public.keeper_devices
         set last_seen_at = now(),
             app_version = coalesce(p_version, app_version),
             device_label = coalesce(p_label, device_label),
             platform = coalesce(p_platform, platform),
             session_id = sid
       where id = did;
      perform public.keeper_touch_session(sid, did, ua, ip);
      return jsonb_build_object('device_id', did, 'status', 'active');
    end if;

    select count(*) into dev_count from public.keeper_devices
     where user_id = uid and revoked_at is null;
    dev_limit := nullif((select value->>'limit' from public.keeper_effective_entitlements(uid)
                          where entitlement_key = 'devices'),'')::int;
    if dev_limit is not null and dev_limit >= 0 and dev_count >= dev_limit then
      raise exception 'device_limit_reached';
    end if;
    insert into public.keeper_devices(id, user_id, device_label, platform, app_version, session_id)
    values (did, uid, p_label, dev_platform, p_version, sid);
    insert into public.keeper_notifications(user_id, notification_type, title, body, data)
    values (uid, 'security', 'New device signed in',
      'Keeper was signed in on a new device (' || coalesce(p_label, dev_platform) || '). If this was not you, revoke it in Settings → Sync diagnostics.',
      jsonb_build_object('device_id', did));
    insert into public.keeper_activity_log(user_id, event_type, entity_type, entity_id, summary)
    values (uid, 'device_registered', 'device', did, 'New device registered: ' || coalesce(p_label, dev_platform));
    perform public.keeper_touch_session(sid, did, ua, ip);
      return jsonb_build_object('device_id', did, 'status', 'active');
  end if;

  -- Legacy clients do not send a stable device id; keep label+platform reuse so
  -- older app versions do not create a new row on every heartbeat.
  select id into did from public.keeper_devices
   where user_id = uid and revoked_at is null
     and coalesce(device_label,'') = coalesce(p_label,'')
     and platform = dev_platform
   order by last_seen_at desc limit 1;
  if did is null then
    select count(*) into dev_count from public.keeper_devices
     where user_id = uid and revoked_at is null;
    dev_limit := nullif((select value->>'limit' from public.keeper_effective_entitlements(uid)
                          where entitlement_key = 'devices'),'')::int;
    if dev_limit is not null and dev_limit >= 0 and dev_count >= dev_limit then
      raise exception 'device_limit_reached';
    end if;
    insert into public.keeper_devices(user_id, device_label, platform, app_version, session_id)
    values (uid, p_label, dev_platform, p_version, sid)
    returning id into did;
    insert into public.keeper_notifications(user_id, notification_type, title, body, data)
    values (uid, 'security', 'New device signed in',
      'Keeper was signed in on a new device (' || coalesce(p_label, dev_platform) || '). If this was not you, revoke it in Settings → Sync diagnostics.',
      jsonb_build_object('device_id', did));
    insert into public.keeper_activity_log(user_id, event_type, entity_type, entity_id, summary)
    values (uid, 'device_registered', 'device', did, 'New device registered: ' || coalesce(p_label, dev_platform));
  else
    update public.keeper_devices
       set last_seen_at = now(),
           app_version = coalesce(p_version, app_version),
           device_label = coalesce(p_label, device_label),
           platform = coalesce(p_platform, platform),
             session_id = sid
     where id = did;
  end if;
  perform public.keeper_touch_session(sid, did, ua, ip);
      return jsonb_build_object('device_id', did, 'status', 'active');
end $$;

create or replace function public.keeper_restore_device(p_device_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  dev_limit int;
  dev_count bigint;
begin
  if uid is null then raise exception 'not_authenticated'; end if;

  if not exists (
    select 1 from public.keeper_devices
     where id = p_device_id and user_id = uid and revoked_at is not null
  ) then
    return false;
  end if;

  select count(*) into dev_count from public.keeper_devices
   where user_id = uid and revoked_at is null;
  dev_limit := nullif((select value->>'limit' from public.keeper_effective_entitlements(uid)
                        where entitlement_key = 'devices'),'')::int;
  if dev_limit is not null and dev_limit >= 0 and dev_count >= dev_limit then
    raise exception 'device_limit_reached';
  end if;

  update public.keeper_devices
     set revoked_at = null, last_seen_at = now()
   where id = p_device_id and user_id = uid and revoked_at is not null;
  if found then
    insert into public.keeper_activity_log(user_id, event_type, entity_type, entity_id, summary)
    values (auth.uid(), 'device_restored', 'device', p_device_id, 'Device restored');
  end if;
  return found;
end $$;

-- Guard all storage access to keeper buckets with the session check. A
-- single restrictive policy covers current and future keeper buckets without
-- touching the existing per-bucket owner policies.
create policy keeper_storage_session_guard on storage.objects
  as restrictive for all to authenticated
  using (
    bucket_id <> all (array['keeper-assets', 'profile-pictures', 'background-images'])
    or public.keeper_session_ok()
  )
  with check (
    bucket_id <> all (array['keeper-assets', 'profile-pictures', 'background-images'])
    or public.keeper_session_ok()
  );
