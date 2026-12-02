-- Multi-stop gradient defaults for the site-wide Blend background.
-- Nullable: existing rows fall back to default_color1/default_color2.
alter table public.keeper_site_config
  add column if not exists default_colors jsonb;

alter table public.keeper_site_config
  drop constraint if exists keeper_site_config_default_colors_check;
alter table public.keeper_site_config
  add constraint keeper_site_config_default_colors_check
  check (
    default_colors is null
    or (jsonb_typeof(default_colors) = 'array'
        and jsonb_array_length(default_colors) between 2 and 7)
  );
