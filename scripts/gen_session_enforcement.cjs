// One-off generator for the strict session-enforcement migration.
// Extracts the LATEST definition of each guarded RPC across migrations,
// injects `perform public.keeper_assert_session();` after the auth check,
// and emits supabase/migrations/20261130010000_strict_session_enforcement.sql
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'supabase', 'migrations');
const files = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith('.sql'))
  .sort();

function extractLatest(name) {
  let result = null;
  for (const f of files) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    const marker = `create or replace function public.${name}`;
    let idx = src.indexOf(marker);
    while (idx !== -1) {
      const end = src.indexOf('$$;', idx);
      if (end === -1) break;
      result = { file: f, text: src.slice(idx, end + 3) };
      idx = src.indexOf(marker, end);
    }
  }
  return result;
}

const GUARD = "if uid is null then raise exception 'not_authenticated'; end if;";
function inject(fn, name) {
  // keeper_effective_entitlements guards differently (service-role aware,
  // stable) — inject before its `return query` instead.
  if (name === 'keeper_effective_entitlements') {
    const anchor = '  return query';
    const i = fn.indexOf(anchor);
    if (i === -1) throw new Error(`return query anchor not found in ${name}`);
    return fn.slice(0, i) + '  perform public.keeper_assert_session();\r\n' + fn.slice(i);
  }
  if (name === 'keeper_submit_analytics') {
    const anchor = "  if jsonb_typeof(p_events) <> 'array'";
    const i = fn.indexOf(anchor);
    if (i === -1) throw new Error(`events anchor not found in ${name}`);
    return fn.slice(0, i) + '  perform public.keeper_assert_session();\r\n' + fn.slice(i);
  }
  const i = fn.indexOf(GUARD);
  if (i === -1) throw new Error(`auth guard not found in ${name}`);
  return (
    fn.slice(0, i + GUARD.length) +
    '\r\n  perform public.keeper_assert_session();' +
    fn.slice(i + GUARD.length)
  );
}

const targets = [
  'keeper_create_checkpoint',
  'keeper_delete_checkpoint',
  'keeper_list_checkpoints',
  'keeper_deletion_status',
  'keeper_request_deletion',
  'keeper_cancel_deletion',
  'keeper_effective_entitlements',
  'keeper_submit_analytics',
];

const parts = [];
for (const t of targets) {
  const def = extractLatest(t);
  if (!def) throw new Error(`definition not found: ${t}`);
  console.log(`${t} <- ${def.file} (${def.text.length} chars)`);
  parts.push(`-- source: ${def.file}\r\n${inject(def.text, t)}`);
}

const sql = `-- Strict session enforcement for every database request.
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

${parts.join('\r\n\r\n')}
`;

fs.writeFileSync(path.join(dir, '20261130010000_strict_session_enforcement.sql'), sql);
console.log('written', sql.length, 'bytes');
