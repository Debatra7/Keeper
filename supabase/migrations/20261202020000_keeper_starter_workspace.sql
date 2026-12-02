-- Admin-managed starter workspace: public site config carries the default
-- categories/sites; a signup trigger copies them into new registered accounts.

alter table public.keeper_site_config
  add column if not exists starter_workspace jsonb not null default '[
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
  ]'::jsonb;

alter table public.keeper_site_config
  drop constraint if exists keeper_site_config_starter_workspace_array;
alter table public.keeper_site_config
  add constraint keeper_site_config_starter_workspace_array
  check (
    jsonb_typeof(starter_workspace) = 'array'
    and jsonb_array_length(starter_workspace) <= 20
  );

create or replace function public.keeper_seed_starter_workspace()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_starter jsonb;
  v_category jsonb;
  v_site jsonb;
  v_sites jsonb;
  v_name text;
  v_description text;
  v_color text;
  v_site_name text;
  v_site_description text;
  v_url text;
  v_collection_id uuid;
  v_bookmark_id uuid;
  v_category_index integer := 0;
  v_site_index integer;
  v_site_count integer := 0;
begin
  select starter_workspace into v_starter
    from public.keeper_site_config
   where id = 'global';

  if v_starter is null or jsonb_typeof(v_starter) <> 'array' then
    return new;
  end if;

  for v_category in
    select value as category
      from jsonb_array_elements(v_starter)
  loop
    exit when v_category_index >= 20;

    if jsonb_typeof(v_category) <> 'object' then
      continue;
    end if;
    v_name := nullif(btrim(coalesce(v_category ->> 'name', '')), '');
    if v_name is null or char_length(v_name) > 200 then
      continue;
    end if;

    v_description := nullif(
      left(btrim(coalesce(v_category ->> 'description', '')), 2000),
      ''
    );
    v_color := lower(btrim(coalesce(v_category ->> 'color', '')));
    if v_color !~ '^#[0-9a-f]{6}$' then
      v_color := null;
    end if;
    v_sites := case
      when jsonb_typeof(v_category -> 'sites') = 'array' then v_category -> 'sites'
      else '[]'::jsonb
    end;

    insert into public.keeper_collections(
      user_id, name, description, color, sort_order, is_pinned
    ) values (
      new.id, v_name, v_description, v_color, v_category_index, false
    ) returning id into v_collection_id;

    v_site_index := 0;
    for v_site in
      select value as site
        from jsonb_array_elements(v_sites)
    loop
      exit when v_site_index >= 50 or v_site_count >= 200;

      if jsonb_typeof(v_site) <> 'object' then
        continue;
      end if;
      v_site_name := nullif(btrim(coalesce(v_site ->> 'name', '')), '');
      v_url := btrim(coalesce(v_site ->> 'url', ''));
      if v_site_name is null
         or char_length(v_site_name) > 300
         or char_length(v_url) > 4096
         or v_url !~* '^https?://' then
        continue;
      end if;

      v_site_description := nullif(
        left(btrim(coalesce(v_site ->> 'description', '')), 2000),
        ''
      );

      select id into v_bookmark_id
        from public.keeper_bookmarks
       where user_id = new.id
         and url = v_url
         and deleted_at is null
       limit 1;

      if v_bookmark_id is null then
        insert into public.keeper_bookmarks(user_id, name, url, description)
        values (new.id, left(v_site_name, 300), v_url, v_site_description)
        returning id into v_bookmark_id;
      end if;

      insert into public.keeper_collection_bookmarks(
        collection_id, bookmark_id, user_id, sort_order, is_pinned
      ) values (
        v_collection_id, v_bookmark_id, new.id, v_site_index, false
      ) on conflict do nothing;

      v_site_index := v_site_index + 1;
      v_site_count := v_site_count + 1;
    end loop;

    v_category_index := v_category_index + 1;
  end loop;

  return new;
end;
$$;

drop trigger if exists keeper_seed_starter_workspace on auth.users;
create trigger keeper_seed_starter_workspace
  after insert on auth.users
  for each row execute function public.keeper_seed_starter_workspace();
