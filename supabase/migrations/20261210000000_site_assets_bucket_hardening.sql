-- Pin the public site-assets bucket configuration and remove objects left
-- over from before favicon uploads were restricted to raster image types.
-- SVG and other scriptable types must never be publicly served from the
-- Supabase project origin.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'site-assets',
  'site-assets',
  true,
  2097152,
  array['image/png', 'image/jpeg', 'image/webp', 'image/x-icon', 'image/vnd.microsoft.icon']
)
on conflict (id) do update
  set public = true,
      file_size_limit = 2097152,
      allowed_mime_types = excluded.allowed_mime_types;

-- The favicon uploader only ever writes favicon.<ext> with ext in
-- (png, jpg, jpeg, webp, ico). Drop every other object row so previously
-- uploaded files (e.g. favicon.svg) are no longer publicly served.
delete from storage.objects
where bucket_id = 'site-assets'
  and name not in ('favicon.png', 'favicon.jpg', 'favicon.jpeg', 'favicon.webp', 'favicon.ico');
