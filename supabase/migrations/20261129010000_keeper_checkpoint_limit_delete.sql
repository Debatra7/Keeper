-- Checkpoints: hard cap retention at 10 and add an owner delete RPC.
-- Existing retention already prunes oldest beyond the entitlement limit; this
-- makes 10 the universal ceiling and lets users remove checkpoints manually.

update public.keeper_entitlements
   set value = jsonb_set(coalesce(value, '{}'::jsonb), '{limit}', to_jsonb(10), true),
       updated_at = now()
 where entitlement_key = 'checkpoints'
   and tier_key in ('free', 'pro');

create or replace function public.keeper_create_checkpoint(p_type text default 'manual')
returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
        snap jsonb; cid uuid; keep_limit int := 10; cnt int;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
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

create or replace function public.keeper_delete_checkpoint(p_id uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  delete from public.keeper_checkpoints
   where id = p_id and user_id = uid;
  return found;
end $$;

revoke all on function public.keeper_delete_checkpoint(uuid) from public;
grant execute on function public.keeper_delete_checkpoint(uuid) to authenticated;
