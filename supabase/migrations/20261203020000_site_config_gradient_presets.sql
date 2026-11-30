-- Saved blend presets for the admin-editable site-wide gradient background.
-- Nullable: rows without presets simply show an empty gallery in admin.
alter table public.keeper_site_config
  add column if not exists gradient_presets jsonb;

alter table public.keeper_site_config
  drop constraint if exists keeper_site_config_gradient_presets_check;
alter table public.keeper_site_config
  add constraint keeper_site_config_gradient_presets_check
  check (
    gradient_presets is null
    or (jsonb_typeof(gradient_presets) = 'array'
        and jsonb_array_length(gradient_presets) <= 24)
  );
