-- Activity history retention: keep one week of keeper_activity_log entries.
--
-- A trigger purges a user's entries older than 7 days on every insert, so
-- retention is enforced server-side regardless of client behavior. A one-time
-- delete clears the existing backlog. Manual clearing stays client-side via
-- RLS (owner delete policy already exists).

create or replace function public.keeper_activity_log_retention()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.keeper_activity_log
   where user_id = new.user_id
     and created_at < now() - interval '7 days';
  return new;
end $$;

drop trigger if exists keeper_activity_log_retention on public.keeper_activity_log;
create trigger keeper_activity_log_retention
  after insert on public.keeper_activity_log
  for each row execute function public.keeper_activity_log_retention();

-- Purge existing entries older than the retention window.
delete from public.keeper_activity_log
 where created_at < now() - interval '7 days';
