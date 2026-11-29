-- Fix: keeper_devices has no updated_at column, but the shared
-- keeper_touch_updated_at trigger (added for all keeper_* tables in the V2
-- schema) was attached to it. Every UPDATE on keeper_devices raised
-- 'record "new" has no field "updated_at"', which broke:
--   * keeper_register_device heartbeats (last_seen_at, session_id,
--     last_user_agent/last_ip never updated for existing devices)
--   * keeper_revoke_device (revoked_at never set -> revoke always errored)
--   * keeper_restore_device
--
-- Drop the trigger from keeper_devices (it tracks last_seen_at/
-- registered_at instead) and harden the shared trigger function so a table
-- without updated_at can never break updates again.

drop trigger if exists keeper_touch_updated_at on public.keeper_devices;

create or replace function public.keeper_set_updated_at()
returns trigger language plpgsql as $$
begin
  if to_jsonb(new) ? 'updated_at' then
    new.updated_at := now();
  end if;
  return new;
end $$;
