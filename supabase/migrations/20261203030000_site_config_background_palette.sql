-- Admin-managed palette of suggested colors for the site-wide solid
-- background default. Nullable: rows fall back to the built-in list.
alter table public.keeper_site_config
  add column if not exists background_palette jsonb;

alter table public.keeper_site_config
  drop constraint if exists keeper_site_config_background_palette_check;
alter table public.keeper_site_config
  add constraint keeper_site_config_background_palette_check
  check (
    background_palette is null
    or (jsonb_typeof(background_palette) = 'array'
        and jsonb_array_length(background_palette) <= 50)
  );
