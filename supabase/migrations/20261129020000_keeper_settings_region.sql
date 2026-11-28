-- Region preferences: time format + date style alongside existing locale/timezone.
alter table public.keeper_user_settings
  add column if not exists time_format text
    check (time_format is null or time_format in ('12','24')),
  add column if not exists date_style text
    check (date_style is null or date_style in ('short','medium','long','full'));
