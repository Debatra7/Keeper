-- ============================================================================
-- Keeper V2 — canonical schema (spec §20–§24)
--
-- Strategy: V1 tables are renamed to keeper_v1_* (data preserved for the
-- deferred §26 migration). All V2 tables are created fresh with UUID ids,
-- composite (id, user_id) ownership, tombstones, RLS and RPC-only privileged
-- paths. keeper_site_config is global config and is kept as-is.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0. Archive V1 tables (non-destructive)
-- ---------------------------------------------------------------------------
alter table if exists public.keeper_documents        rename to keeper_v1_documents;
alter table if exists public.keeper_documents_legacy rename to keeper_v1_documents_legacy;
alter table if exists public.keeper_sync_state       rename to keeper_v1_sync_state;
alter table if exists public.keeper_profiles         rename to keeper_v1_profiles;
alter table if exists public.keeper_preferences      rename to keeper_v1_preferences;
alter table if exists public.keeper_collections      rename to keeper_v1_collections;
alter table if exists public.keeper_sites            rename to keeper_v1_sites;
alter table if exists public.keeper_widgets          rename to keeper_v1_widgets;
alter table if exists public.keeper_checkpoints      rename to keeper_v1_checkpoints;
alter table if exists public.keeper_feature_data     rename to keeper_v1_feature_data;

-- Drop V1 RPCs (they reference archived tables; V2 uses keeper_* RPCs below).
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure::text as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'sync_keeper_changes', 'update_keeper_document', 'get_keeper_document',
        'replace_keeper_document', 'bump_keeper_document_revision',
        'clear_keeper_data', 'get_keeper_feature_data',
        'update_keeper_feature_data', 'reset_keeper_feature_data'
      )
  loop
    execute 'drop function ' || r.sig || ' cascade';
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Shared helpers
-- ---------------------------------------------------------------------------
create or replace function public.keeper_set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Effective entitlements for a user: user override > tier row > 'free' row.
-- Entitlement value convention (jsonb): {"enabled": bool, "limit": int, ...}
create or replace function public.keeper_effective_entitlements(p_user uuid)
returns table (entitlement_key text, tier_key text, value jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  -- callers may only resolve their own entitlements (service role: auth.uid() is null)
  if auth.uid() is not null and p_user is distinct from auth.uid() then
    raise exception 'forbidden';
  end if;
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

-- Returns true when the user is within the entitlement limit for a resource.
-- limit < 0 means unlimited. Missing entitlement => allowed.
create or replace function public.keeper_within_limit(p_user uuid, p_key text, p_current bigint)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare v jsonb; v_limit int;
begin
  select value into v from public.keeper_effective_entitlements(p_user)
   where entitlement_key = p_key;
  if v is null then return true; end if;
  if coalesce((v->>'enabled')::boolean, true) = false then return false; end if;
  v_limit := nullif(v->>'limit','')::int;
  if v_limit is null or v_limit < 0 then return true; end if;
  return p_current < v_limit;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Identity-adjacent tables
-- ---------------------------------------------------------------------------
create table public.keeper_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) <= 200),
  hide_email boolean not null default false,
  avatar_asset_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.keeper_user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  settings_version smallint not null default 1 check (settings_version > 0),
  accent_color text check (accent_color is null or accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  background_mode text check (background_mode is null or background_mode in ('solid','gradient','image','upload')),
  background_color_1 text,
  background_color_2 text,
  background_image jsonb check (background_image is null or jsonb_typeof(background_image) = 'object'),
  font_family text,
  ui_size text check (ui_size is null or ui_size in ('small','medium','large')),
  search_position jsonb,
  wallpaper_urls jsonb,
  locale text,
  timezone text,
  accessibility jsonb not null default '{}'::jsonb,
  shortcuts jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 3. Workspace entities
-- ---------------------------------------------------------------------------
create table public.keeper_collections (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  description text check (description is null or char_length(description) <= 2000),
  color text check (color is null or color ~ '^#[0-9A-Fa-f]{6}$'),
  background jsonb,
  font_family text,
  name_font_family text,
  card_font_family text,
  title_font_size integer check (title_font_size is null or title_font_size between 8 and 96),
  card_font_size integer check (card_font_size is null or card_font_size between 8 and 96),
  sort_order integer not null default 0,
  is_pinned boolean not null default false,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (id),
  unique (id, user_id)
);
create index keeper_collections_user_idx on public.keeper_collections(user_id, sort_order) where deleted_at is null;

create table public.keeper_bookmarks (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 300),
  url text not null check (char_length(url) between 1 and 4096),
  description text check (description is null or char_length(description) <= 2000),
  notes text check (notes is null or char_length(notes) <= 20000),
  icon jsonb,
  thumbnail jsonb,
  tags text[] not null default '{}',
  metadata jsonb not null default '{}'::jsonb,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (id),
  unique (id, user_id)
);
create index keeper_bookmarks_user_idx on public.keeper_bookmarks(user_id) where deleted_at is null;
create index keeper_bookmarks_url_idx on public.keeper_bookmarks(user_id, url) where deleted_at is null;

create table public.keeper_collection_bookmarks (
  collection_id uuid not null,
  bookmark_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  sort_order integer not null default 0,
  is_pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (collection_id, bookmark_id, user_id),
  foreign key (collection_id, user_id) references public.keeper_collections(id, user_id) on delete cascade,
  foreign key (bookmark_id, user_id) references public.keeper_bookmarks(id, user_id) on delete cascade
);
create index keeper_cb_collection_idx on public.keeper_collection_bookmarks(user_id, collection_id, sort_order) where deleted_at is null;

create table public.keeper_widgets (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  widget_type text not null check (widget_type in ('clock','calendar','list','notes','countdown','weather')),
  x double precision not null default 0 check (abs(x) <= 100000),
  y double precision not null default 0 check (abs(y) <= 100000),
  width double precision not null default 220 check (width between 40 and 4000),
  height double precision not null default 160 check (height between 40 and 4000),
  sort_order integer not null default 0,
  is_locked boolean not null default false,
  layout jsonb not null default '{}'::jsonb,
  config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (id),
  unique (id, user_id)
);

create table public.keeper_lists (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  description text,
  config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (id),
  unique (id, user_id)
);

create table public.keeper_list_items (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  list_id uuid not null,
  bookmark_id uuid,
  url text check (url is null or char_length(url) <= 4096),
  title text not null check (char_length(title) between 1 and 300),
  description text,
  metadata jsonb not null default '{}'::jsonb,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (id),
  unique (id, user_id),
  foreign key (list_id, user_id) references public.keeper_lists(id, user_id) on delete cascade,
  foreign key (bookmark_id, user_id) references public.keeper_bookmarks(id, user_id) on delete set null (bookmark_id),
  check (bookmark_id is not null or url is not null)
);

create table public.keeper_widget_data (
  widget_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  data_key text not null check (char_length(data_key) between 1 and 100),
  data_version smallint not null default 1,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (widget_id, user_id, data_key),
  foreign key (widget_id, user_id) references public.keeper_widgets(id, user_id) on delete cascade
);

create table public.keeper_themes (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  theme_version smallint not null default 1,
  theme_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (id),
  unique (id, user_id)
);

-- ---------------------------------------------------------------------------
-- 4. Assets
-- ---------------------------------------------------------------------------
create table public.keeper_assets (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  storage_bucket text not null default 'keeper-assets',
  storage_path text not null,
  mime_type text not null,
  file_size_bytes bigint not null check (file_size_bytes >= 0),
  width integer check (width is null or width > 0),
  height integer check (height is null or height > 0),
  checksum text,
  asset_type text not null default 'image' check (asset_type in ('image','font','attachment')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (id),
  unique (id, user_id),
  unique (storage_bucket, storage_path)
);

alter table public.keeper_profiles
  add constraint keeper_profiles_avatar_fk
  foreign key (avatar_asset_id, user_id) references public.keeper_assets(id, user_id) on delete set null (avatar_asset_id);

-- ---------------------------------------------------------------------------
-- 5. Sync infrastructure
-- ---------------------------------------------------------------------------
create table public.keeper_devices (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_label text,
  platform text not null default 'web',
  app_version text,
  last_seen_at timestamptz not null default now(),
  registered_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (id),
  unique (id, user_id)
);

create table public.keeper_sync_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null default 0 check (revision >= 0),
  cursor bigint not null default 0 check (cursor >= 0),
  updated_at timestamptz not null default now()
);

create table public.keeper_change_log (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  cursor bigint not null,
  device_id uuid,
  mutation_id uuid not null,
  entity_type text not null check (entity_type in (
    'profile','settings','collection','bookmark','membership',
    'widget','widget_data','list','list_item','theme','asset','user_data'
  )),
  entity_id uuid not null,
  operation text not null check (operation in ('insert','update','delete','upsert')),
  data jsonb not null default '{}'::jsonb,
  client_time timestamptz,
  server_time timestamptz not null default now(),
  primary key (id),
  unique (user_id, cursor),
  unique (user_id, mutation_id)
);
create index keeper_change_log_user_cursor_idx on public.keeper_change_log(user_id, cursor);

-- ---------------------------------------------------------------------------
-- 6. Checkpoints, misc user data, notifications, activity
-- ---------------------------------------------------------------------------
create table public.keeper_checkpoints (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  checkpoint_version smallint not null default 1,
  checkpoint_type text not null default 'manual' check (checkpoint_type in ('manual','automatic','pre_restore')),
  snapshot jsonb not null,
  asset_manifest jsonb,
  created_at timestamptz not null default now(),
  primary key (id),
  unique (id, user_id)
);

create table public.keeper_user_data (
  user_id uuid not null references auth.users(id) on delete cascade,
  data_key text not null check (char_length(data_key) between 1 and 100),
  data_version smallint not null default 1,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, data_key)
);

create table public.keeper_notifications (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  notification_type text not null,
  title text not null check (char_length(title) <= 300),
  body text check (body is null or char_length(body) <= 2000),
  data jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  primary key (id)
);
create index keeper_notifications_user_idx on public.keeper_notifications(user_id, created_at desc);

create table public.keeper_activity_log (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null,
  entity_type text,
  entity_id uuid,
  summary text not null check (char_length(summary) <= 500),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key (id)
);
create index keeper_activity_user_idx on public.keeper_activity_log(user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 7. Analytics (privacy-minimized; ingestion via RPC only)
-- ---------------------------------------------------------------------------
create table public.keeper_analytics_events (
  id uuid not null default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  anonymous_id text,
  event_name text not null,
  event_version smallint not null default 1,
  platform text,
  app_version text,
  event_data jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  received_at timestamptz not null default now(),
  primary key (id)
);
create index keeper_analytics_events_name_idx on public.keeper_analytics_events(event_name, occurred_at);

create table public.keeper_analytics_daily (
  metric_date date not null,
  metric_name text not null,
  dimensions jsonb not null default '{}'::jsonb,
  metric_value numeric not null default 0,
  updated_at timestamptz not null default now(),
  primary key (metric_date, metric_name, dimensions)
);

-- ---------------------------------------------------------------------------
-- 8. Feature flags & entitlements
-- ---------------------------------------------------------------------------
create table public.keeper_feature_flags (
  key text primary key check (char_length(key) between 1 and 100),
  enabled boolean not null default false,
  rules jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table public.keeper_entitlements (
  id uuid not null default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  tier_key text not null,
  entitlement_key text not null,
  value jsonb not null default '{}'::jsonb,
  effective_from timestamptz not null default now(),
  effective_until timestamptz,
  source text not null default 'system' check (source in ('system','subscription','admin','trial')),
  updated_at timestamptz not null default now(),
  primary key (id)
);
create index keeper_entitlements_lookup_idx
  on public.keeper_entitlements(user_id, tier_key, entitlement_key);

-- Seed default feature flags
insert into public.keeper_feature_flags(key, enabled, rules) values
  ('anonymous_mode',        true,  '{}'),
  ('uploads',               false, '{}'),
  ('checkpoints',           true,  '{}'),
  ('analytics_dashboard',   true,  '{}'),
  ('collaboration',         false, '{}'),
  ('workspace_export',      true,  '{}'),
  ('browser_import',        true,  '{}')
on conflict (key) do nothing;

-- Seed default entitlement tiers (centrally configurable; free = generous)
insert into public.keeper_entitlements(tier_key, entitlement_key, value, source) values
  ('free', '__tier__',            '{"name":"Free"}', 'system'),
  ('free', 'collections',         '{"limit":-1,"enabled":true}', 'system'),
  ('free', 'bookmarks',           '{"limit":-1,"enabled":true}', 'system'),
  ('free', 'widgets',             '{"limit":-1,"enabled":true}', 'system'),
  ('free', 'uploads',             '{"enabled":false,"max_bytes":0}', 'system'),
  ('free', 'checkpoints',         '{"enabled":true,"limit":5}', 'system'),
  ('free', 'storage_bytes',       '{"limit":536870912}', 'system'),
  ('free', 'devices',             '{"limit":5}', 'system'),
  ('free', 'workspace_export',    '{"enabled":true}', 'system'),
  ('free', 'browser_import',      '{"enabled":true}', 'system'),
  ('pro',  '__tier__',            '{"name":"Pro"}', 'system'),
  ('pro',  'collections',         '{"limit":-1,"enabled":true}', 'system'),
  ('pro',  'bookmarks',           '{"limit":-1,"enabled":true}', 'system'),
  ('pro',  'widgets',             '{"limit":-1,"enabled":true}', 'system'),
  ('pro',  'uploads',             '{"enabled":true,"max_bytes":52428800}', 'system'),
  ('pro',  'checkpoints',         '{"enabled":true,"limit":25}', 'system'),
  ('pro',  'storage_bytes',       '{"limit":5368709120}', 'system'),
  ('pro',  'devices',             '{"limit":20}', 'system')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 9. updated_at triggers
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'keeper_profiles','keeper_user_settings','keeper_collections','keeper_bookmarks',
    'keeper_collection_bookmarks','keeper_widgets','keeper_lists','keeper_list_items',
    'keeper_widget_data','keeper_themes','keeper_devices','keeper_sync_state',
    'keeper_user_data','keeper_entitlements','keeper_feature_flags'
  ] loop
    execute format('drop trigger if exists keeper_touch_updated_at on public.%I', t);
    execute format('create trigger keeper_touch_updated_at before update on public.%I
                    for each row execute function public.keeper_set_updated_at()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 10. RLS — enable everywhere, owner policies on user tables
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'keeper_profiles','keeper_user_settings','keeper_collections','keeper_bookmarks',
    'keeper_collection_bookmarks','keeper_widgets','keeper_lists','keeper_list_items',
    'keeper_widget_data','keeper_themes','keeper_assets','keeper_devices',
    'keeper_sync_state','keeper_change_log','keeper_checkpoints','keeper_user_data',
    'keeper_notifications','keeper_activity_log','keeper_analytics_events',
    'keeper_entitlements'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists keeper_owner on public.%I', t);
  end loop;
end $$;

-- Owner full-access policies (user_id scoped)
do $$
declare t text;
begin
  foreach t in array array[
    'keeper_profiles','keeper_user_settings','keeper_collections','keeper_bookmarks',
    'keeper_collection_bookmarks','keeper_widgets','keeper_lists','keeper_list_items',
    'keeper_widget_data','keeper_themes','keeper_assets','keeper_devices',
    'keeper_checkpoints','keeper_user_data','keeper_notifications','keeper_activity_log'
  ] loop
    execute format(
      'create policy keeper_owner on public.%I for all to authenticated
       using (user_id = (select auth.uid()))
       with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;

-- Read-only owner policies for privileged tables
create policy keeper_owner_read on public.keeper_sync_state
  for select to authenticated using (user_id = (select auth.uid()));
create policy keeper_owner_read on public.keeper_change_log
  for select to authenticated using (user_id = (select auth.uid()));
create policy keeper_owner_read on public.keeper_entitlements
  for select to authenticated using (user_id is null or user_id = (select auth.uid()));
create policy keeper_owner_read on public.keeper_analytics_events
  for select to authenticated using (user_id = (select auth.uid()));

-- Global read for feature flags (writes only via service role / admin)
alter table public.keeper_feature_flags enable row level security;
drop policy if exists keeper_flags_read on public.keeper_feature_flags;
create policy keeper_flags_read on public.keeper_feature_flags
  for select to anon, authenticated using (true);

-- Analytics aggregates: no direct client access (admin/service role only)
alter table public.keeper_analytics_daily enable row level security;

-- Grants
grant select, insert, update, delete on
  public.keeper_profiles, public.keeper_user_settings, public.keeper_collections,
  public.keeper_bookmarks, public.keeper_collection_bookmarks, public.keeper_widgets,
  public.keeper_lists, public.keeper_list_items, public.keeper_widget_data,
  public.keeper_themes, public.keeper_assets, public.keeper_devices,
  public.keeper_checkpoints, public.keeper_user_data, public.keeper_notifications,
  public.keeper_activity_log
  to authenticated;
grant select on public.keeper_sync_state, public.keeper_change_log,
  public.keeper_entitlements, public.keeper_analytics_events, public.keeper_feature_flags
  to authenticated;
grant select on public.keeper_site_config to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 11. Privileged RPCs (security definer, auth.uid() enforced)
-- ---------------------------------------------------------------------------

-- 11.1 Device registration / heartbeat / revocation
create or replace function public.keeper_register_device(
  p_label text default null, p_platform text default 'web', p_version text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  did uuid;
  dev_limit int;
  dev_count bigint;
begin
  if uid is null then raise exception 'not_authenticated'; end if;

  -- reuse an existing active device with same label+platform if present
  select id into did from public.keeper_devices
   where user_id = uid and revoked_at is null
     and coalesce(device_label,'') = coalesce(p_label,'')
     and platform = coalesce(p_platform,'web')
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
    values (uid, p_label, coalesce(p_platform,'web'), p_version)
    returning id into did;
  else
    update public.keeper_devices set last_seen_at = now(), app_version = coalesce(p_version, app_version)
     where id = did;
  end if;
  return jsonb_build_object('device_id', did);
end $$;

create or replace function public.keeper_revoke_device(p_device_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update public.keeper_devices set revoked_at = now()
   where id = p_device_id and user_id = auth.uid() and revoked_at is null;
  return found;
end $$;

-- 11.2 Idempotent mutation pipeline (spec §24)
-- p_mutations: jsonb array of {mutation_id, entity_type, entity_id, op, data, client_time}
create or replace function public.keeper_apply_mutations(
  p_mutations jsonb, p_device_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  m jsonb;
  mid uuid; etype text; eid uuid; op text; mdata jsonb; ctime timestamptz;
  new_cursor bigint;
  results jsonb := '[]'::jsonb;
  status text; err text;
  r record;
  cur_count bigint;
  ent_value jsonb;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  if p_mutations is null or jsonb_typeof(p_mutations) <> 'array' then
    raise exception 'invalid_mutations';
  end if;
  if jsonb_array_length(p_mutations) > 500 then
    raise exception 'batch_too_large';
  end if;
  if p_device_id is not null and not exists (
    select 1 from public.keeper_devices
     where id = p_device_id and user_id = uid and revoked_at is null
  ) then
    raise exception 'device_revoked_or_unknown';
  end if;

  -- serialize per-user cursor
  insert into public.keeper_sync_state(user_id) values (uid) on conflict do nothing;
  perform 1 from public.keeper_sync_state where user_id = uid for update;

  for m in select * from jsonb_array_elements(p_mutations) loop
    status := 'applied'; err := null;
    begin
      mid := (m->>'mutation_id')::uuid;
      etype := m->>'entity_type';
      eid := (m->>'entity_id')::uuid;
      op := m->>'op';
      mdata := coalesce(m->'data', '{}'::jsonb);
      ctime := nullif(m->>'client_time','')::timestamptz;

      if mid is null or etype is null or eid is null or op is null then
        raise exception 'malformed_mutation';
      end if;
      if octet_length(mdata::text) > 262144 then
        raise exception 'payload_too_large';
      end if;

      -- idempotency: already applied?
      if exists (select 1 from public.keeper_change_log
                  where user_id = uid and mutation_id = mid) then
        status := 'duplicate';
      else
        -- entitlement gate for creates
        if op in ('insert','upsert') then
          if etype = 'collection' then
            select count(*) into cur_count from public.keeper_collections
             where user_id = uid and deleted_at is null;
            if not public.keeper_within_limit(uid, 'collections', cur_count)
               and not exists (select 1 from public.keeper_collections where id = eid and user_id = uid) then
              raise exception 'entitlement_limit:collections';
            end if;
          elsif etype = 'bookmark' then
            select count(*) into cur_count from public.keeper_bookmarks
             where user_id = uid and deleted_at is null;
            if not public.keeper_within_limit(uid, 'bookmarks', cur_count)
               and not exists (select 1 from public.keeper_bookmarks where id = eid and user_id = uid) then
              raise exception 'entitlement_limit:bookmarks';
            end if;
          elsif etype = 'widget' then
            select count(*) into cur_count from public.keeper_widgets
             where user_id = uid and deleted_at is null;
            if not public.keeper_within_limit(uid, 'widgets', cur_count)
               and not exists (select 1 from public.keeper_widgets where id = eid and user_id = uid) then
              raise exception 'entitlement_limit:widgets';
            end if;
          end if;
        end if;

        case etype
          when 'profile' then
            insert into public.keeper_profiles(user_id, display_name, hide_email, avatar_asset_id)
            values (uid,
                    coalesce(mdata->>'display_name', mdata->>'name'),
                    coalesce((mdata->>'hide_email')::boolean, false),
                    nullif(mdata->>'avatar_asset_id','')::uuid)
            on conflict (user_id) do update set
              display_name = excluded.display_name,
              hide_email = excluded.hide_email,
              avatar_asset_id = excluded.avatar_asset_id;
          when 'settings' then
            insert into public.keeper_user_settings(user_id, settings_version, accent_color,
              background_mode, background_color_1, background_color_2, background_image,
              font_family, ui_size, search_position, wallpaper_urls, locale, timezone,
              accessibility, shortcuts)
            values (uid,
              coalesce((mdata->>'settings_version')::smallint, 1),
              mdata->>'accent_color', mdata->>'background_mode',
              mdata->>'background_color_1', mdata->>'background_color_2',
              mdata->'background_image', mdata->>'font_family', mdata->>'ui_size',
              mdata->'search_position', mdata->'wallpaper_urls',
              mdata->>'locale', mdata->>'timezone',
              coalesce(mdata->'accessibility','{}'::jsonb),
              coalesce(mdata->'shortcuts','{}'::jsonb))
            on conflict (user_id) do update set
              settings_version = excluded.settings_version,
              accent_color = excluded.accent_color,
              background_mode = excluded.background_mode,
              background_color_1 = excluded.background_color_1,
              background_color_2 = excluded.background_color_2,
              background_image = excluded.background_image,
              font_family = excluded.font_family,
              ui_size = excluded.ui_size,
              search_position = excluded.search_position,
              wallpaper_urls = excluded.wallpaper_urls,
              locale = excluded.locale,
              timezone = excluded.timezone,
              accessibility = excluded.accessibility,
              shortcuts = excluded.shortcuts;
          when 'collection' then
            if op = 'delete' then
              update public.keeper_collections set deleted_at = now()
               where id = eid and user_id = uid;
            else
              insert into public.keeper_collections(id, user_id, name, description, color,
                background, font_family, name_font_family, card_font_family,
                title_font_size, card_font_size, sort_order, is_pinned, archived_at)
              values (eid, uid, mdata->>'name', mdata->>'description', mdata->>'color',
                mdata->'background', mdata->>'font_family', mdata->>'name_font_family',
                mdata->>'card_font_family', (mdata->>'title_font_size')::int,
                (mdata->>'card_font_size')::int,
                coalesce((mdata->>'sort_order')::int, 0),
                coalesce((mdata->>'is_pinned')::boolean, false),
                nullif(mdata->>'archived_at','')::timestamptz)
              on conflict (id) do update set
                name = excluded.name, description = excluded.description,
                color = excluded.color, background = excluded.background,
                font_family = excluded.font_family, name_font_family = excluded.name_font_family,
                card_font_family = excluded.card_font_family,
                title_font_size = excluded.title_font_size, card_font_size = excluded.card_font_size,
                sort_order = excluded.sort_order, is_pinned = excluded.is_pinned,
                archived_at = excluded.archived_at, deleted_at = null
              where keeper_collections.user_id = uid;
            end if;
          when 'bookmark' then
            if op = 'delete' then
              update public.keeper_bookmarks set deleted_at = now()
               where id = eid and user_id = uid;
              update public.keeper_collection_bookmarks set deleted_at = now()
               where bookmark_id = eid and user_id = uid;
            else
              insert into public.keeper_bookmarks(id, user_id, name, url, description, notes,
                icon, thumbnail, tags, metadata, archived_at)
              values (eid, uid, mdata->>'name', mdata->>'url', mdata->>'description',
                mdata->>'notes', mdata->'icon', mdata->'thumbnail',
                coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(mdata->'tags','[]'::jsonb)) x), '{}'),
                coalesce(mdata->'metadata','{}'::jsonb),
                nullif(mdata->>'archived_at','')::timestamptz)
              on conflict (id) do update set
                name = excluded.name, url = excluded.url, description = excluded.description,
                notes = excluded.notes, icon = excluded.icon, thumbnail = excluded.thumbnail,
                tags = excluded.tags, metadata = excluded.metadata,
                archived_at = excluded.archived_at, deleted_at = null
              where keeper_bookmarks.user_id = uid;
            end if;
          when 'membership' then
            if op = 'delete' then
              delete from public.keeper_collection_bookmarks
               where collection_id = (mdata->>'collection_id')::uuid
                 and bookmark_id = eid and user_id = uid;
            else
              insert into public.keeper_collection_bookmarks(collection_id, bookmark_id, user_id,
                sort_order, is_pinned)
              values ((mdata->>'collection_id')::uuid, eid, uid,
                coalesce((mdata->>'sort_order')::int, 0),
                coalesce((mdata->>'is_pinned')::boolean, false))
              on conflict (collection_id, bookmark_id, user_id) do update set
                sort_order = excluded.sort_order, is_pinned = excluded.is_pinned;
            end if;
          when 'widget' then
            if op = 'delete' then
              update public.keeper_widgets set deleted_at = now()
               where id = eid and user_id = uid;
            else
              insert into public.keeper_widgets(id, user_id, widget_type, x, y, width, height,
                sort_order, is_locked, layout, config)
              values (eid, uid, mdata->>'widget_type',
                coalesce((mdata->>'x')::float8, 0), coalesce((mdata->>'y')::float8, 0),
                coalesce((mdata->>'width')::float8, 220), coalesce((mdata->>'height')::float8, 160),
                coalesce((mdata->>'sort_order')::int, 0),
                coalesce((mdata->>'is_locked')::boolean, false),
                coalesce(mdata->'layout','{}'::jsonb), coalesce(mdata->'config','{}'::jsonb))
              on conflict (id) do update set
                widget_type = excluded.widget_type, x = excluded.x, y = excluded.y,
                width = excluded.width, height = excluded.height, sort_order = excluded.sort_order,
                is_locked = excluded.is_locked, layout = excluded.layout, config = excluded.config,
                deleted_at = null
              where keeper_widgets.user_id = uid;
            end if;
          when 'widget_data' then
            if op = 'delete' then
              delete from public.keeper_widget_data
               where widget_id = eid and data_key = mdata->>'data_key' and user_id = uid;
            else
              insert into public.keeper_widget_data(widget_id, user_id, data_key, data_version, data)
              values (eid, uid, mdata->>'data_key',
                coalesce((mdata->>'data_version')::smallint, 1),
                coalesce(mdata->'data', mdata))
              on conflict (widget_id, user_id, data_key) do update set
                data_version = excluded.data_version, data = excluded.data;
            end if;
          when 'list' then
            if op = 'delete' then
              update public.keeper_lists set deleted_at = now() where id = eid and user_id = uid;
            else
              insert into public.keeper_lists(id, user_id, name, description, config)
              values (eid, uid, mdata->>'name', mdata->>'description',
                coalesce(mdata->'config','{}'::jsonb))
              on conflict (id) do update set
                name = excluded.name, description = excluded.description,
                config = excluded.config, deleted_at = null
              where keeper_lists.user_id = uid;
            end if;
          when 'list_item' then
            if op = 'delete' then
              update public.keeper_list_items set deleted_at = now()
               where id = eid and user_id = uid;
            else
              insert into public.keeper_list_items(id, user_id, list_id, bookmark_id, url, title,
                description, metadata, sort_order)
              values (eid, uid, (mdata->>'list_id')::uuid,
                nullif(mdata->>'bookmark_id','')::uuid, mdata->>'url', mdata->>'title',
                mdata->>'description', coalesce(mdata->'metadata','{}'::jsonb),
                coalesce((mdata->>'sort_order')::int, 0))
              on conflict (id) do update set
                list_id = excluded.list_id, bookmark_id = excluded.bookmark_id,
                url = excluded.url, title = excluded.title, description = excluded.description,
                metadata = excluded.metadata, sort_order = excluded.sort_order,
                deleted_at = null
              where keeper_list_items.user_id = uid;
            end if;
          when 'theme' then
            if op = 'delete' then
              update public.keeper_themes set deleted_at = now() where id = eid and user_id = uid;
            else
              insert into public.keeper_themes(id, user_id, name, theme_version, theme_data)
              values (eid, uid, mdata->>'name',
                coalesce((mdata->>'theme_version')::smallint, 1),
                coalesce(mdata->'theme_data','{}'::jsonb))
              on conflict (id) do update set
                name = excluded.name, theme_version = excluded.theme_version,
                theme_data = excluded.theme_data, deleted_at = null
              where keeper_themes.user_id = uid;
            end if;
          when 'asset' then
            if op = 'delete' then
              update public.keeper_assets set deleted_at = now() where id = eid and user_id = uid;
            else
              insert into public.keeper_assets(id, user_id, storage_bucket, storage_path,
                mime_type, file_size_bytes, width, height, checksum, asset_type, metadata)
              values (eid, uid, coalesce(mdata->>'storage_bucket','keeper-assets'),
                mdata->>'storage_path', mdata->>'mime_type',
                coalesce((mdata->>'file_size_bytes')::bigint, 0),
                (mdata->>'width')::int, (mdata->>'height')::int, mdata->>'checksum',
                coalesce(mdata->>'asset_type','image'),
                coalesce(mdata->'metadata','{}'::jsonb))
              on conflict (id) do update set
                mime_type = excluded.mime_type, file_size_bytes = excluded.file_size_bytes,
                width = excluded.width, height = excluded.height, checksum = excluded.checksum,
                asset_type = excluded.asset_type, metadata = excluded.metadata,
                deleted_at = null
              where keeper_assets.user_id = uid;
            end if;
          when 'user_data' then
            if op = 'delete' then
              delete from public.keeper_user_data
               where user_id = uid and data_key = mdata->>'data_key';
            else
              insert into public.keeper_user_data(user_id, data_key, data_version, data)
              values (uid, mdata->>'data_key',
                coalesce((mdata->>'data_version')::smallint, 1),
                coalesce(mdata->'data', mdata))
              on conflict (user_id, data_key) do update set
                data_version = excluded.data_version, data = excluded.data;
            end if;
          else
            raise exception 'unknown_entity_type';
        end case;

        -- advance cursor + revision and log the change atomically
        update public.keeper_sync_state
           set cursor = cursor + 1, revision = revision + 1
         where user_id = uid returning cursor into new_cursor;

        insert into public.keeper_change_log(user_id, cursor, device_id, mutation_id,
          entity_type, entity_id, operation, data, client_time)
        values (uid, new_cursor, p_device_id, mid, etype, eid, op, mdata, ctime);
      end if;
    exception when others then
      get stacked diagnostics err = message_text;
      status := 'error';
    end;

    results := results || jsonb_build_object(
      'mutation_id', coalesce(m->>'mutation_id','null'),
      'status', status,
      'error', err
    );
  end loop;

  return jsonb_build_object(
    'cursor', (select cursor from public.keeper_sync_state where user_id = uid),
    'revision', (select revision from public.keeper_sync_state where user_id = uid),
    'results', results
  );
end $$;

-- 11.3 Pull changes since cursor (spec §12.5 safe cursor)
create or replace function public.keeper_pull_changes(p_since_cursor bigint default 0)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
        cur bigint; rev bigint; changes jsonb;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  insert into public.keeper_sync_state(user_id) values (uid) on conflict do nothing;
  select cursor, revision into cur, rev from public.keeper_sync_state where user_id = uid;
  select coalesce(jsonb_agg(row_to_json(c)::jsonb order by c.cursor), '[]'::jsonb)
    into changes
    from (select cursor, entity_type, entity_id, operation, data, client_time, server_time
            from public.keeper_change_log
           where user_id = uid and cursor > p_since_cursor
           order by cursor limit 5000) c;
  return jsonb_build_object('cursor', cur, 'revision', rev, 'changes', changes);
end $$;

-- 11.4 Full workspace snapshot for initial sync / export
create or replace function public.keeper_workspace_snapshot()
returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); out jsonb;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  select jsonb_build_object(
    'profile', (select to_jsonb(p) - 'user_id' from public.keeper_profiles p where user_id = uid),
    'settings', (select to_jsonb(s) - 'user_id' from public.keeper_user_settings s where user_id = uid),
    'collections', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id') from public.keeper_collections c where user_id = uid and deleted_at is null), '[]'),
    'bookmarks', coalesce((select jsonb_agg(to_jsonb(b) - 'user_id') from public.keeper_bookmarks b where user_id = uid and deleted_at is null), '[]'),
    'memberships', coalesce((select jsonb_agg(to_jsonb(m) - 'user_id') from public.keeper_collection_bookmarks m where user_id = uid and deleted_at is null), '[]'),
    'widgets', coalesce((select jsonb_agg(to_jsonb(w) - 'user_id') from public.keeper_widgets w where user_id = uid and deleted_at is null), '[]'),
    'widget_data', coalesce((select jsonb_agg(to_jsonb(d) - 'user_id') from public.keeper_widget_data d where user_id = uid), '[]'),
    'lists', coalesce((select jsonb_agg(to_jsonb(l) - 'user_id') from public.keeper_lists l where user_id = uid and deleted_at is null), '[]'),
    'list_items', coalesce((select jsonb_agg(to_jsonb(i) - 'user_id') from public.keeper_list_items i where user_id = uid and deleted_at is null), '[]'),
    'themes', coalesce((select jsonb_agg(to_jsonb(t) - 'user_id') from public.keeper_themes t where user_id = uid and deleted_at is null), '[]'),
    'user_data', coalesce((select jsonb_agg(to_jsonb(d) - 'user_id') from public.keeper_user_data d where user_id = uid), '[]')
  ) into out;
  return out;
end $$;

-- 11.5 Checkpoint creation (immutable snapshot; retention enforced)
create or replace function public.keeper_create_checkpoint(p_type text default 'manual')
returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
        snap jsonb; cid uuid; keep_limit int; cnt int;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  if p_type not in ('manual','automatic','pre_restore') then
    raise exception 'invalid_checkpoint_type';
  end if;
  if not public.keeper_within_limit(uid, 'checkpoints', 0) then
    -- enabled check only; count limit handled below
    null;
  end if;
  keep_limit := nullif((select value->>'limit' from public.keeper_effective_entitlements(uid)
                        where entitlement_key = 'checkpoints'),'')::int;
  snap := public.keeper_workspace_snapshot();
  insert into public.keeper_checkpoints(user_id, checkpoint_type, snapshot)
  values (uid, p_type, snap) returning id into cid;
  -- retention: keep newest N (default 5)
  if keep_limit is null or keep_limit < 0 then keep_limit := 5; end if;
  delete from public.keeper_checkpoints
   where user_id = uid and id not in (
     select id from public.keeper_checkpoints where user_id = uid
      order by created_at desc limit keep_limit);
  select count(*) into cnt from public.keeper_checkpoints where user_id = uid;
  return jsonb_build_object('checkpoint_id', cid, 'retained', cnt);
end $$;

create or replace function public.keeper_list_checkpoints()
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'type', c.checkpoint_type, 'version', c.checkpoint_version,
      'created_at', c.created_at)
      order by c.created_at desc)
    from public.keeper_checkpoints c where user_id = uid), '[]'::jsonb);
end $$;

-- 11.6 Analytics ingestion — allowlisted, minimized payloads only
create or replace function public.keeper_submit_analytics(p_events jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); e jsonb; n int := 0;
        allowed text[] := array[
          'app_open','feature_used','limit_hit','login_prompt_shown','login_completed',
          'import_started','import_completed','export_completed','sync_error',
          'checkpoint_created','restore_completed','anonymous_limit_reached'
        ];
begin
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

-- 11.7 Daily aggregation (called by pg_cron / admin; service-role preferred)
create or replace function public.keeper_aggregate_daily(p_date date default current_date)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select p_date, 'dau', '{}'::jsonb, count(distinct coalesce(user_id::text, anonymous_id))
    from public.keeper_analytics_events
   where occurred_at::date = p_date
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();
end $$;

-- 11.8 Account deletion workflow (spec §4.3): grace period, cancellable,
-- idempotent. Actual purge is performed by a scheduled job/edge function that
-- reads keeper_user_data 'account.deletion_scheduled_at'.
create or replace function public.keeper_request_deletion()
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); grace interval := interval '14 days';
begin
  if uid is null then raise exception 'not_authenticated'; end if;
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

create or replace function public.keeper_cancel_deletion()
returns boolean language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  delete from public.keeper_user_data
   where user_id = uid and data_key = 'account.deletion_scheduled_at';
  return found;
end $$;

create or replace function public.keeper_deletion_status()
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); d jsonb;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  select data into d from public.keeper_user_data
   where user_id = uid and data_key = 'account.deletion_scheduled_at';
  return coalesce(d, 'null'::jsonb);
end $$;

revoke all on function public.keeper_request_deletion() from public;
revoke all on function public.keeper_cancel_deletion() from public;
revoke all on function public.keeper_deletion_status() from public;
grant execute on function public.keeper_request_deletion() to authenticated;
grant execute on function public.keeper_cancel_deletion() to authenticated;
grant execute on function public.keeper_deletion_status() to authenticated;

revoke all on function public.keeper_apply_mutations(jsonb, uuid) from public;
revoke all on function public.keeper_pull_changes(bigint) from public;
revoke all on function public.keeper_workspace_snapshot() from public;
revoke all on function public.keeper_create_checkpoint(text) from public;
revoke all on function public.keeper_list_checkpoints() from public;
revoke all on function public.keeper_register_device(text, text, text) from public;
revoke all on function public.keeper_revoke_device(uuid) from public;
revoke all on function public.keeper_submit_analytics(jsonb) from public;
grant execute on function public.keeper_apply_mutations(jsonb, uuid) to authenticated;
grant execute on function public.keeper_pull_changes(bigint) to authenticated;
grant execute on function public.keeper_workspace_snapshot() to authenticated;
grant execute on function public.keeper_create_checkpoint(text) to authenticated;
grant execute on function public.keeper_list_checkpoints() to authenticated;
grant execute on function public.keeper_register_device(text, text, text) to authenticated;
grant execute on function public.keeper_revoke_device(uuid) to authenticated;
grant execute on function public.keeper_submit_analytics(jsonb) to authenticated;
grant execute on function public.keeper_effective_entitlements(uuid) to authenticated;
grant execute on function public.keeper_within_limit(uuid, text, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- 12. Private asset storage bucket + owner-scoped policies
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('keeper-assets', 'keeper-assets', false)
on conflict (id) do nothing;

drop policy if exists keeper_assets_insert on storage.objects;
drop policy if exists keeper_assets_select on storage.objects;
drop policy if exists keeper_assets_update on storage.objects;
drop policy if exists keeper_assets_delete on storage.objects;

create policy keeper_assets_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'keeper-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (storage.foldername(name))[2] is not null);
create policy keeper_assets_select on storage.objects
  for select to authenticated
  using (bucket_id = 'keeper-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy keeper_assets_update on storage.objects
  for update to authenticated
  using (bucket_id = 'keeper-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'keeper-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy keeper_assets_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'keeper-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text);
