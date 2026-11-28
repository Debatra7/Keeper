-- Device/session control for sync diagnostics.
--
-- Devices are identified by a stable client-generated uuid (keeper_devices.id)
-- so every signed-in install gets its own row. Revoking marks revoked_at and
-- blocks keeper_apply_mutations for that id; restoring clears revoked_at while
-- still respecting the per-user active-device entitlement limit.

drop function if exists public.keeper_register_device(text, text, text);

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
begin
  if uid is null then raise exception 'not_authenticated'; end if;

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
             platform = coalesce(p_platform, platform)
       where id = did;
      return jsonb_build_object('device_id', did, 'status', 'active');
    end if;

    select count(*) into dev_count from public.keeper_devices
     where user_id = uid and revoked_at is null;
    dev_limit := nullif((select value->>'limit' from public.keeper_effective_entitlements(uid)
                          where entitlement_key = 'devices'),'')::int;
    if dev_limit is not null and dev_limit >= 0 and dev_count >= dev_limit then
      raise exception 'device_limit_reached';
    end if;
    insert into public.keeper_devices(id, user_id, device_label, platform, app_version)
    values (did, uid, p_label, dev_platform, p_version);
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
    insert into public.keeper_devices(user_id, device_label, platform, app_version)
    values (uid, p_label, dev_platform, p_version)
    returning id into did;
  else
    update public.keeper_devices
       set last_seen_at = now(),
           app_version = coalesce(p_version, app_version),
           device_label = coalesce(p_label, device_label),
           platform = coalesce(p_platform, platform)
     where id = did;
  end if;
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
  return found;
end $$;

revoke all on function public.keeper_register_device(text, text, text, uuid) from public, anon, authenticated;
revoke all on function public.keeper_restore_device(uuid) from public, anon, authenticated;
grant execute on function public.keeper_register_device(text, text, text, uuid) to authenticated;
grant execute on function public.keeper_restore_device(uuid) to authenticated;
