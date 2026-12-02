-- Starter workspace content is admin-managed via keeper_site_config and
-- fetched live by clients; it must not be baked into migrations. Reset the
-- column default to an empty list and clear the global row only when it still
-- holds a previously shipped built-in default (admin edits are preserved).

alter table public.keeper_site_config
  alter column starter_workspace set default '[]'::jsonb;

update public.keeper_site_config
   set starter_workspace = '[]'::jsonb
 where id = 'global'
   and starter_workspace in (
     '[
        {
          "name": "Getting started",
          "description": "Sample shortcuts to help you explore Keeper.",
          "color": "#a8b5ff",
          "sites": [
            {
              "name": "Example website",
              "url": "https://example.com",
              "description": "A simple example site for testing links."
            },
            {
              "name": "MDN Web Docs",
              "url": "https://developer.mozilla.org",
              "description": "Web platform documentation and references."
            },
            {
              "name": "Wikipedia",
              "url": "https://www.wikipedia.org",
              "description": "A general-purpose reference encyclopedia."
            }
          ]
        }
      ]'::jsonb,
     '[
        {
          "name": "Collection 1",
          "description": "Sample shortcuts to help you explore Keeper.",
          "color": "#a8b5ff",
          "sites": [
            {
              "name": "YouTube",
              "url": "https://www.youtube.com",
              "description": "Watch videos and streams."
            },
            {
              "name": "ChatGPT",
              "url": "https://chatgpt.com",
              "description": "AI assistant for questions and writing."
            },
            {
              "name": "Gmail",
              "url": "https://mail.google.com",
              "description": "Google email inbox."
            }
          ]
        }
      ]'::jsonb,
     '[
        {
          "name": "Collection 1",
          "color": "#a8b5ff",
          "sites": [
            { "name": "YouTube", "url": "https://www.youtube.com" },
            { "name": "ChatGPT", "url": "https://chatgpt.com" },
            { "name": "Gmail", "url": "https://mail.google.com" }
          ]
        }
      ]'::jsonb
   );
