-- Keep the settings sanitizer in sync with the ui_size check constraint:
-- 'xlarge' is a valid font-size preference and must not be coerced to null.
create or replace function public.keeper_sanitize_user_settings()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.background_image is not null and jsonb_typeof(new.background_image) <> 'object' then
    new.background_image := null;
  end if;
  if new.accent_color is not null and new.accent_color !~ '^#[0-9A-Fa-f]{6}$' then
    new.accent_color := null;
  end if;
  if new.background_mode is not null
     and new.background_mode not in ('solid', 'gradient', 'image', 'upload') then
    new.background_mode := null;
  end if;
  if new.ui_size is not null and new.ui_size not in ('small', 'medium', 'large', 'xlarge') then
    new.ui_size := null;
  end if;
  return new;
end;
$$;
