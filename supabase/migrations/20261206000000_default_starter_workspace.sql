-- Restore a built-in starter workspace. The admin-managed column was reset to
-- '[]' by 20261204000000_starter_workspace_admin_managed.sql and never
-- repopulated, so new anonymous visitors and new signups received an empty
-- workspace. Seed a sensible default only where the admin has not configured
-- (or explicitly cleared) content; admin edits are preserved.

update public.keeper_site_config
   set starter_workspace = '[
     {
       "name": "Essentials",
       "color": "#a8b5ff",
       "sites": [
         { "name": "YouTube", "url": "https://www.youtube.com" },
         { "name": "Gmail", "url": "https://mail.google.com" },
         { "name": "GitHub", "url": "https://github.com" },
         { "name": "Wikipedia", "url": "https://www.wikipedia.org" }
       ]
     },
     {
       "name": "Reading",
       "color": "#10b981",
       "sites": [
         { "name": "MDN Web Docs", "url": "https://developer.mozilla.org" },
         { "name": "Hacker News", "url": "https://news.ycombinator.com" }
       ]
     }
   ]'::jsonb
 where id = 'global'
   and starter_workspace = '[]'::jsonb;
