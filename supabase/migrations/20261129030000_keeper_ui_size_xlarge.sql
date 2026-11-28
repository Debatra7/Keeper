-- Allow 'xlarge' as a user font-size preference so the user-facing picker
-- offers the same four sizes as the admin default-size control.
alter table public.keeper_user_settings
  drop constraint if exists keeper_user_settings_ui_size_check;

alter table public.keeper_user_settings
  add constraint keeper_user_settings_ui_size_check
  check (ui_size is null or ui_size in ('small', 'medium', 'large', 'xlarge'));
