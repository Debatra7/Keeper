-- Reset the public schema before applying Keeper V2.
-- Drops all existing user tables/views/functions/sequences/types and the V1
-- private implementation schema, then recreates keeper_site_config.

do $$
declare r record;
begin
  for r in
    select n.nspname as schema_name, p.proname as function_name,
           pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and not exists (
        select 1
        from pg_depend d
        where d.classid = 'pg_proc'::regclass
          and d.objid = p.oid
          and d.refclassid = 'pg_extension'::regclass
          and d.deptype = 'e'
      )
  loop
    execute format('drop function %I.%I(%s) cascade',
                   r.schema_name, r.function_name, r.args);
  end loop;

  for r in
    select c.relname, c.relkind
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
      and not exists (
        select 1
        from pg_depend d
        where d.classid = 'pg_class'::regclass
          and d.objid = c.oid
          and d.refclassid = 'pg_extension'::regclass
          and d.deptype = 'e'
      )
  loop
    case r.relkind
      when 'v' then
        execute format('drop view if exists public.%I cascade', r.relname);
      when 'm' then
        execute format('drop materialized view if exists public.%I cascade', r.relname);
      when 'S' then
        execute format('drop sequence if exists public.%I cascade', r.relname);
      when 'f' then
        execute format('drop foreign table if exists public.%I cascade', r.relname);
      else
        execute format('drop table if exists public.%I cascade', r.relname);
    end case;
  end loop;

  for r in
    select t.typname
    from pg_type t
    join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public'
      and t.typtype in ('e', 'd', 'r', 'm')
      and not exists (
        select 1
        from pg_depend d
        where d.classid = 'pg_type'::regclass
          and d.objid = t.oid
          and d.refclassid = 'pg_extension'::regclass
          and d.deptype = 'e'
      )
  loop
    execute format('drop type if exists public.%I cascade', r.typname);
  end loop;

  drop schema if exists keeper_private cascade;
end $$;

drop table if exists public.keeper_site_config cascade;

create table public.keeper_site_config (
  id text primary key default 'global',
  favicon_url text,
  site_title text not null default 'Keeper',
  default_accent text not null default '#a8b5ff',
  default_background text not null default 'solid'
    check (default_background in ('solid', 'gradient', 'image')),
  default_color1 text not null default '#08090b',
  default_color2 text not null default '#242832',
  default_image text,
  default_font text not null default 'Roboto',
  default_font_size smallint not null default 16
    check (default_font_size in (14, 16, 20, 24)),
  allowed_fonts jsonb not null default '[
    "Roboto", "Roboto Slab", "Merriweather", "Playfair Display",
    "Black Ops One", "Anton", "Zeyada", "PT Serif", "Dancing Script",
    "Caveat", "Changa One", "Bitter", "Orbitron", "Pacifico"
  ]'::jsonb,
  accent_palette jsonb not null default '[
    "#a8b5ff", "#f59e0b", "#10b981", "#3b82f6",
    "#ec4899", "#8b5cf6", "#ef4444", "#14b8a6"
  ]'::jsonb,
  updated_at timestamptz not null default timezone('utc'::text, now()),
  constraint keeper_site_config_global_id check (id = 'global'),
  constraint keeper_site_config_allowed_fonts_array
    check (jsonb_typeof(allowed_fonts) = 'array' and jsonb_array_length(allowed_fonts) between 1 and 50),
  constraint keeper_site_config_accent_palette_array
    check (jsonb_typeof(accent_palette) = 'array' and jsonb_array_length(accent_palette) between 1 and 50)
);

alter table public.keeper_site_config enable row level security;

revoke all on table public.keeper_site_config from public, anon, authenticated;
grant select on table public.keeper_site_config to anon, authenticated;

drop policy if exists "Public can view site config" on public.keeper_site_config;
create policy "Public can view site config"
  on public.keeper_site_config
  for select
  using (true);

insert into public.keeper_site_config (id) values ('global')
on conflict (id) do nothing;
