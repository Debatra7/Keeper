-- Device session revocation (auth.sessions binding).
--
-- keeper_devices rows are device identities; auth.sessions rows are login
-- sessions. This migration binds them: register_device records the caller's
-- JWT session_id on every heartbeat, keeper_revoke_device deletes that auth
-- session (refresh token dies immediately) and keeper_assert_session() makes
-- privileged sync RPCs reject access tokens whose session was revoked, so a
-- revoked device loses access well before its JWT expires.

alter table public.keeper_devices
  add column if not exists session_id uuid;
create index if not exists keeper_devices_session_idx
  on public.keeper_devices(session_id);

create or replace function public.keeper_assert_session()
returns void language plpgsql stable security definer set search_path = public as $$
declare
  sid uuid;
begin
  if auth.uid() is null then return; end if;
  sid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  if sid is null then return; end if;
  if not exists (
    select 1 from auth.sessions s where s.id = sid and s.user_id = auth.uid()
  ) then
    raise exception 'session_revoked';
  end if;
end $$;

create or replace function public.keeper_register_device(
  p_label text default null,
  p_platform text default 'web',
  p_version text default null,
  p_device_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  did uuid := p_device_id;
  existing public.keeper_devices%rowtype;
  dev_limit int;
  dev_count bigint;
  dev_platform text := coalesce(p_platform, 'web');
  sid uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
begin
  if uid is null then raise exception 'not_authenticated'; end if;

  if did is not null then
    select * into existing from public.keeper_devices where id = did;
    if found then
      if existing.user_id <> uid then raise exception 'device_id_conflict'; end if;
      if existing.revoked_at is not null then
        return jsonb_build_object(
          'device_id', did,
          'status', 'revoked',
          'revoked_at', existing.revoked_at
        );
      end if;
      update public.keeper_devices
         set last_seen_at = now(),
             app_version = coalesce(p_version, app_version),
             device_label = coalesce(p_label, device_label),
             platform = coalesce(p_platform, platform),
             session_id = sid
       where id = did;
      return jsonb_build_object('device_id', did, 'status', 'active');
    end if;

    select count(*) into dev_count from public.keeper_devices
     where user_id = uid and revoked_at is null;
    dev_limit := nullif((select value->>'limit' from public.keeper_effective_entitlements(uid)
                          where entitlement_key = 'devices'),'')::int;
    if dev_limit is not null and dev_limit >= 0 and dev_count >= dev_limit then
      raise exception 'device_limit_reached';
    end if;
    insert into public.keeper_devices(id, user_id, device_label, platform, app_version, session_id)
    values (did, uid, p_label, dev_platform, p_version, sid);
    return jsonb_build_object('device_id', did, 'status', 'active');
  end if;

  -- Legacy clients do not send a stable device id; keep label+platform reuse so
  -- older app versions do not create a new row on every heartbeat.
  select id into did from public.keeper_devices
   where user_id = uid and revoked_at is null
     and coalesce(device_label,'') = coalesce(p_label,'')
     and platform = dev_platform
   order by last_seen_at desc limit 1;
  if did is null then
    select count(*) into dev_count from public.keeper_devices
     where user_id = uid and revoked_at is null;
    dev_limit := nullif((select value->>'limit' from public.keeper_effective_entitlements(uid)
                          where entitlement_key = 'devices'),'')::int;
    if dev_limit is not null and dev_limit >= 0 and dev_count >= dev_limit then
      raise exception 'device_limit_reached';
    end if;
    insert into public.keeper_devices(user_id, device_label, platform, app_version, session_id)
    values (uid, p_label, dev_platform, p_version, sid)
    returning id into did;
  else
    update public.keeper_devices
       set last_seen_at = now(),
           app_version = coalesce(p_version, app_version),
           device_label = coalesce(p_label, device_label),
           platform = coalesce(p_platform, platform),
             session_id = sid
     where id = did;
  end if;
  return jsonb_build_object('device_id', did, 'status', 'active');
end $$;

create or replace function public.keeper_revoke_device(p_device_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  sid uuid;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  update public.keeper_devices
     set revoked_at = now()
   where id = p_device_id and user_id = uid and revoked_at is null
  returning session_id into sid;
  if found and sid is not null then
    -- Kill the Supabase Auth session bound to this device: the refresh token
    -- dies immediately and keeper_assert_session() rejects the still-valid
    -- access token on the next privileged RPC.
    delete from auth.sessions where id = sid and user_id = uid;
  end if;
  return found;
end $$;

create or replace function public.keeper_apply_mutations(
  p_mutations jsonb, p_device_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  m jsonb;
  mid uuid; etype text; eid uuid; op text; mdata jsonb; ctime timestamptz;
  new_cursor bigint;
  results jsonb := '[]'::jsonb;
  status text; err text;
  r record;
  cur_count bigint;
  ent_value jsonb;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  perform public.keeper_assert_session();
  if p_mutations is null or jsonb_typeof(p_mutations) <> 'array' then
    raise exception 'invalid_mutations';
  end if;
  if jsonb_array_length(p_mutations) > 500 then
    raise exception 'batch_too_large';
  end if;
  if p_device_id is not null and not exists (
    select 1 from public.keeper_devices
     where id = p_device_id and user_id = uid and revoked_at is null
  ) then
    raise exception 'device_revoked_or_unknown';
  end if;

  -- serialize per-user cursor
  insert into public.keeper_sync_state(user_id) values (uid) on conflict do nothing;
  perform 1 from public.keeper_sync_state where user_id = uid for update;

  for m in select * from jsonb_array_elements(p_mutations) loop
    status := 'applied'; err := null;
    begin
      mid := (m->>'mutation_id')::uuid;
      etype := m->>'entity_type';
      eid := (m->>'entity_id')::uuid;
      op := m->>'op';
      mdata := coalesce(m->'data', '{}'::jsonb);
      ctime := nullif(m->>'client_time','')::timestamptz;

      if mid is null or etype is null or eid is null or op is null then
        raise exception 'malformed_mutation';
      end if;
      if octet_length(mdata::text) > 262144 then
        raise exception 'payload_too_large';
      end if;

      -- idempotency: already applied?
      if exists (select 1 from public.keeper_change_log
                  where user_id = uid and mutation_id = mid) then
        status := 'duplicate';
      else
        -- entitlement gate for creates
        if op in ('insert','upsert') then
          if etype = 'collection' then
            select count(*) into cur_count from public.keeper_collections
             where user_id = uid and deleted_at is null;
            if not public.keeper_within_limit(uid, 'collections', cur_count)
               and not exists (select 1 from public.keeper_collections where id = eid and user_id = uid) then
              raise exception 'entitlement_limit:collections';
            end if;
          elsif etype = 'bookmark' then
            select count(*) into cur_count from public.keeper_bookmarks
             where user_id = uid and deleted_at is null;
            if not public.keeper_within_limit(uid, 'bookmarks', cur_count)
               and not exists (select 1 from public.keeper_bookmarks where id = eid and user_id = uid) then
              raise exception 'entitlement_limit:bookmarks';
            end if;
          elsif etype = 'widget' then
            select count(*) into cur_count from public.keeper_widgets
             where user_id = uid and deleted_at is null;
            if not public.keeper_within_limit(uid, 'widgets', cur_count)
               and not exists (select 1 from public.keeper_widgets where id = eid and user_id = uid) then
              raise exception 'entitlement_limit:widgets';
            end if;
          end if;
        end if;

        case etype
          when 'profile' then
            insert into public.keeper_profiles(user_id, display_name, hide_email, avatar_asset_id)
            values (uid,
                    coalesce(mdata->>'display_name', mdata->>'name'),
                    coalesce((mdata->>'hide_email')::boolean, false),
                    nullif(mdata->>'avatar_asset_id','')::uuid)
            on conflict (user_id) do update set
              display_name = excluded.display_name,
              hide_email = excluded.hide_email,
              avatar_asset_id = excluded.avatar_asset_id;
          when 'settings' then
            insert into public.keeper_user_settings(user_id, settings_version, accent_color,
              background_mode, background_color_1, background_color_2, background_image,
              font_family, ui_size, search_position, wallpaper_urls, locale, timezone,
              accessibility, shortcuts)
            values (uid,
              coalesce((mdata->>'settings_version')::smallint, 1),
              mdata->>'accent_color', mdata->>'background_mode',
              mdata->>'background_color_1', mdata->>'background_color_2',
              mdata->'background_image', mdata->>'font_family', mdata->>'ui_size',
              mdata->'search_position', mdata->'wallpaper_urls',
              mdata->>'locale', mdata->>'timezone',
              coalesce(mdata->'accessibility','{}'::jsonb),
              coalesce(mdata->'shortcuts','{}'::jsonb))
            on conflict (user_id) do update set
              settings_version = excluded.settings_version,
              accent_color = excluded.accent_color,
              background_mode = excluded.background_mode,
              background_color_1 = excluded.background_color_1,
              background_color_2 = excluded.background_color_2,
              background_image = excluded.background_image,
              font_family = excluded.font_family,
              ui_size = excluded.ui_size,
              search_position = excluded.search_position,
              wallpaper_urls = excluded.wallpaper_urls,
              locale = excluded.locale,
              timezone = excluded.timezone,
              accessibility = excluded.accessibility,
              shortcuts = excluded.shortcuts;
          when 'collection' then
            if op = 'delete' then
              update public.keeper_collections set deleted_at = now()
               where id = eid and user_id = uid;
            else
              insert into public.keeper_collections(id, user_id, name, description, color,
                background, font_family, name_font_family, card_font_family,
                title_font_size, card_font_size, sort_order, is_pinned, archived_at)
              values (eid, uid, mdata->>'name', mdata->>'description', mdata->>'color',
                mdata->'background', mdata->>'font_family', mdata->>'name_font_family',
                mdata->>'card_font_family', (mdata->>'title_font_size')::int,
                (mdata->>'card_font_size')::int,
                coalesce((mdata->>'sort_order')::int, 0),
                coalesce((mdata->>'is_pinned')::boolean, false),
                nullif(mdata->>'archived_at','')::timestamptz)
              on conflict (id) do update set
                name = excluded.name, description = excluded.description,
                color = excluded.color, background = excluded.background,
                font_family = excluded.font_family, name_font_family = excluded.name_font_family,
                card_font_family = excluded.card_font_family,
                title_font_size = excluded.title_font_size, card_font_size = excluded.card_font_size,
                sort_order = excluded.sort_order, is_pinned = excluded.is_pinned,
                archived_at = excluded.archived_at, deleted_at = null
              where keeper_collections.user_id = uid;
            end if;
          when 'bookmark' then
            if op = 'delete' then
              update public.keeper_bookmarks set deleted_at = now()
               where id = eid and user_id = uid;
              update public.keeper_collection_bookmarks set deleted_at = now()
               where bookmark_id = eid and user_id = uid;
            else
              insert into public.keeper_bookmarks(id, user_id, name, url, description, notes,
                icon, thumbnail, tags, metadata, archived_at)
              values (eid, uid, mdata->>'name', mdata->>'url', mdata->>'description',
                mdata->>'notes', mdata->'icon', mdata->'thumbnail',
                coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(mdata->'tags','[]'::jsonb)) x), '{}'),
                coalesce(mdata->'metadata','{}'::jsonb),
                nullif(mdata->>'archived_at','')::timestamptz)
              on conflict (id) do update set
                name = excluded.name, url = excluded.url, description = excluded.description,
                notes = excluded.notes, icon = excluded.icon, thumbnail = excluded.thumbnail,
                tags = excluded.tags, metadata = excluded.metadata,
                archived_at = excluded.archived_at, deleted_at = null
              where keeper_bookmarks.user_id = uid;
            end if;
          when 'membership' then
            if op = 'delete' then
              delete from public.keeper_collection_bookmarks
               where collection_id = (mdata->>'collection_id')::uuid
                 and bookmark_id = eid and user_id = uid;
            else
              insert into public.keeper_collection_bookmarks(collection_id, bookmark_id, user_id,
                sort_order, is_pinned)
              values ((mdata->>'collection_id')::uuid, eid, uid,
                coalesce((mdata->>'sort_order')::int, 0),
                coalesce((mdata->>'is_pinned')::boolean, false))
              on conflict (collection_id, bookmark_id, user_id) do update set
                sort_order = excluded.sort_order, is_pinned = excluded.is_pinned;
            end if;
          when 'widget' then
            if op = 'delete' then
              update public.keeper_widgets set deleted_at = now()
               where id = eid and user_id = uid;
            else
              insert into public.keeper_widgets(id, user_id, widget_type, x, y, width, height,
                sort_order, is_locked, layout, config)
              values (eid, uid, mdata->>'widget_type',
                coalesce((mdata->>'x')::float8, 0), coalesce((mdata->>'y')::float8, 0),
                coalesce((mdata->>'width')::float8, 220), coalesce((mdata->>'height')::float8, 160),
                coalesce((mdata->>'sort_order')::int, 0),
                coalesce((mdata->>'is_locked')::boolean, false),
                coalesce(mdata->'layout','{}'::jsonb), coalesce(mdata->'config','{}'::jsonb))
              on conflict (id) do update set
                widget_type = excluded.widget_type, x = excluded.x, y = excluded.y,
                width = excluded.width, height = excluded.height, sort_order = excluded.sort_order,
                is_locked = excluded.is_locked, layout = excluded.layout, config = excluded.config,
                deleted_at = null
              where keeper_widgets.user_id = uid;
            end if;
          when 'widget_data' then
            if op = 'delete' then
              delete from public.keeper_widget_data
               where widget_id = eid and data_key = mdata->>'data_key' and user_id = uid;
            else
              insert into public.keeper_widget_data(widget_id, user_id, data_key, data_version, data)
              values (eid, uid, mdata->>'data_key',
                coalesce((mdata->>'data_version')::smallint, 1),
                coalesce(mdata->'data', mdata))
              on conflict (widget_id, user_id, data_key) do update set
                data_version = excluded.data_version, data = excluded.data;
            end if;
          when 'list' then
            if op = 'delete' then
              update public.keeper_lists set deleted_at = now() where id = eid and user_id = uid;
            else
              insert into public.keeper_lists(id, user_id, name, description, config)
              values (eid, uid, mdata->>'name', mdata->>'description',
                coalesce(mdata->'config','{}'::jsonb))
              on conflict (id) do update set
                name = excluded.name, description = excluded.description,
                config = excluded.config, deleted_at = null
              where keeper_lists.user_id = uid;
            end if;
          when 'list_item' then
            if op = 'delete' then
              update public.keeper_list_items set deleted_at = now()
               where id = eid and user_id = uid;
            else
              insert into public.keeper_list_items(id, user_id, list_id, bookmark_id, url, title,
                description, metadata, sort_order)
              values (eid, uid, (mdata->>'list_id')::uuid,
                nullif(mdata->>'bookmark_id','')::uuid, mdata->>'url', mdata->>'title',
                mdata->>'description', coalesce(mdata->'metadata','{}'::jsonb),
                coalesce((mdata->>'sort_order')::int, 0))
              on conflict (id) do update set
                list_id = excluded.list_id, bookmark_id = excluded.bookmark_id,
                url = excluded.url, title = excluded.title, description = excluded.description,
                metadata = excluded.metadata, sort_order = excluded.sort_order,
                deleted_at = null
              where keeper_list_items.user_id = uid;
            end if;
          when 'theme' then
            if op = 'delete' then
              update public.keeper_themes set deleted_at = now() where id = eid and user_id = uid;
            else
              insert into public.keeper_themes(id, user_id, name, theme_version, theme_data)
              values (eid, uid, mdata->>'name',
                coalesce((mdata->>'theme_version')::smallint, 1),
                coalesce(mdata->'theme_data','{}'::jsonb))
              on conflict (id) do update set
                name = excluded.name, theme_version = excluded.theme_version,
                theme_data = excluded.theme_data, deleted_at = null
              where keeper_themes.user_id = uid;
            end if;
          when 'asset' then
            if op = 'delete' then
              update public.keeper_assets set deleted_at = now() where id = eid and user_id = uid;
            else
              insert into public.keeper_assets(id, user_id, storage_bucket, storage_path,
                mime_type, file_size_bytes, width, height, checksum, asset_type, metadata)
              values (eid, uid, coalesce(mdata->>'storage_bucket','keeper-assets'),
                mdata->>'storage_path', mdata->>'mime_type',
                coalesce((mdata->>'file_size_bytes')::bigint, 0),
                (mdata->>'width')::int, (mdata->>'height')::int, mdata->>'checksum',
                coalesce(mdata->>'asset_type','image'),
                coalesce(mdata->'metadata','{}'::jsonb))
              on conflict (id) do update set
                mime_type = excluded.mime_type, file_size_bytes = excluded.file_size_bytes,
                width = excluded.width, height = excluded.height, checksum = excluded.checksum,
                asset_type = excluded.asset_type, metadata = excluded.metadata,
                deleted_at = null
              where keeper_assets.user_id = uid;
            end if;
          when 'user_data' then
            if op = 'delete' then
              delete from public.keeper_user_data
               where user_id = uid and data_key = mdata->>'data_key';
            else
              insert into public.keeper_user_data(user_id, data_key, data_version, data)
              values (uid, mdata->>'data_key',
                coalesce((mdata->>'data_version')::smallint, 1),
                coalesce(mdata->'data', mdata))
              on conflict (user_id, data_key) do update set
                data_version = excluded.data_version, data = excluded.data;
            end if;
          else
            raise exception 'unknown_entity_type';
        end case;

        -- advance cursor + revision and log the change atomically
        update public.keeper_sync_state
           set cursor = cursor + 1, revision = revision + 1
         where user_id = uid returning cursor into new_cursor;

        insert into public.keeper_change_log(user_id, cursor, device_id, mutation_id,
          entity_type, entity_id, operation, data, client_time)
        values (uid, new_cursor, p_device_id, mid, etype, eid, op, mdata, ctime);
      end if;
    exception when others then
      get stacked diagnostics err = message_text;
      status := 'error';
    end;

    results := results || jsonb_build_object(
      'mutation_id', coalesce(m->>'mutation_id','null'),
      'status', status,
      'error', err
    );
  end loop;

  return jsonb_build_object(
    'cursor', (select cursor from public.keeper_sync_state where user_id = uid),
    'revision', (select revision from public.keeper_sync_state where user_id = uid),
    'results', results
  );
end $$;

create or replace function public.keeper_pull_changes(p_since_cursor bigint default 0)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
        cur bigint; rev bigint; changes jsonb;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  perform public.keeper_assert_session();
  insert into public.keeper_sync_state(user_id) values (uid) on conflict do nothing;
  select cursor, revision into cur, rev from public.keeper_sync_state where user_id = uid;
  select coalesce(jsonb_agg(row_to_json(c)::jsonb order by c.cursor), '[]'::jsonb)
    into changes
    from (select cursor, entity_type, entity_id, operation, data, client_time, server_time
            from public.keeper_change_log
           where user_id = uid and cursor > p_since_cursor
           order by cursor limit 5000) c;
  return jsonb_build_object('cursor', cur, 'revision', rev, 'changes', changes);
end $$;

create or replace function public.keeper_workspace_snapshot()
returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); out jsonb;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  perform public.keeper_assert_session();
  select jsonb_build_object(
    'profile', (select to_jsonb(p) - 'user_id' from public.keeper_profiles p where user_id = uid),
    'settings', (select to_jsonb(s) - 'user_id' from public.keeper_user_settings s where user_id = uid),
    'collections', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id') from public.keeper_collections c where user_id = uid and deleted_at is null), '[]'),
    'bookmarks', coalesce((select jsonb_agg(to_jsonb(b) - 'user_id') from public.keeper_bookmarks b where user_id = uid and deleted_at is null), '[]'),
    'memberships', coalesce((select jsonb_agg(to_jsonb(m) - 'user_id') from public.keeper_collection_bookmarks m where user_id = uid and deleted_at is null), '[]'),
    'widgets', coalesce((select jsonb_agg(to_jsonb(w) - 'user_id') from public.keeper_widgets w where user_id = uid and deleted_at is null), '[]'),
    'widget_data', coalesce((select jsonb_agg(to_jsonb(d) - 'user_id') from public.keeper_widget_data d where user_id = uid), '[]'),
    'lists', coalesce((select jsonb_agg(to_jsonb(l) - 'user_id') from public.keeper_lists l where user_id = uid and deleted_at is null), '[]'),
    'list_items', coalesce((select jsonb_agg(to_jsonb(i) - 'user_id') from public.keeper_list_items i where user_id = uid and deleted_at is null), '[]'),
    'themes', coalesce((select jsonb_agg(to_jsonb(t) - 'user_id') from public.keeper_themes t where user_id = uid and deleted_at is null), '[]'),
    'user_data', coalesce((select jsonb_agg(to_jsonb(d) - 'user_id') from public.keeper_user_data d where user_id = uid), '[]')
  ) into out;
  return out;
end $$;
revoke all on function public.keeper_assert_session() from public, anon, authenticated;
grant execute on function public.keeper_assert_session() to authenticated;
