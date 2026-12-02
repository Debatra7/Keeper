-- ============================================================================
-- Rename "collections" -> "categories" across the V2 schema.
--
-- Product terminology change: the workspace grouping entity is now called a
-- "category". This migration renames the tables/columns/indexes/constraints,
-- rewrites stored keys (entitlements, analytics event types, change-log
-- entity types) and recreates the RPCs whose bodies referenced the old names.
-- Applied migrations are intentionally left untouched.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables, columns, indexes, constraints
-- ---------------------------------------------------------------------------
alter table public.keeper_collections rename to keeper_categories;
alter table public.keeper_collection_bookmarks rename to keeper_category_bookmarks;
alter table public.keeper_category_bookmarks rename column collection_id to category_id;

alter index public.keeper_collections_user_idx rename to keeper_categories_user_idx;
alter index public.keeper_cb_collection_idx rename to keeper_cb_category_idx;

-- Constraint names are auto-generated; rename them where they still carry the
-- old table/column names (no-op when already renamed or absent).
do $$
declare r record;
begin
  for r in
    select conname, conrelid::regclass::text as tbl
      from pg_constraint
     where connamespace = 'public'::regnamespace
       and conrelid in ('public.keeper_categories'::regclass,
                        'public.keeper_category_bookmarks'::regclass)
       and conname like '%collection%'
  loop
    execute format('alter table %s rename constraint %I to %I',
      r.tbl, r.conname, replace(r.conname, 'collection', 'category'));
  end loop;
  for r in
    select indexname from pg_indexes
     where schemaname = 'public' and indexname like '%collection%'
  loop
    execute format('alter index public.%I rename to %I',
      r.indexname, replace(r.indexname, 'collection', 'category'));
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Stored keys / rows that embed the old terminology
-- ---------------------------------------------------------------------------
update public.keeper_entitlements
   set entitlement_key = 'categories', updated_at = now()
 where entitlement_key = 'collections';

update public.keeper_analytics_event_types
   set key = 'category_created', description = 'Category created'
 where key = 'collection_created';

-- Drop the entity_type check first so 'category' is allowed while rows are
-- rewritten; re-add it afterwards.
alter table public.keeper_change_log
  drop constraint if exists keeper_change_log_entity_type_check;

update public.keeper_change_log set entity_type = 'category'
 where entity_type = 'collection';
-- Membership payloads inside logged changes still carry the old key.
update public.keeper_change_log
   set data = (data - 'collection_id') || jsonb_build_object('category_id', data->'collection_id')
 where data ? 'collection_id' and not (data ? 'category_id');
update public.keeper_activity_log set entity_type = 'category'
 where entity_type = 'collection';

alter table public.keeper_change_log
  add constraint keeper_change_log_entity_type_check
  check (entity_type in (
    'profile','settings','category','bookmark','membership',
    'widget','widget_data','list','list_item','theme','asset','user_data'
  ));

-- ---------------------------------------------------------------------------
-- 3. RPCs whose bodies referenced the old names (recreated verbatim with the
--    rename applied; CREATE OR REPLACE preserves grants/ownership)
-- ---------------------------------------------------------------------------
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
      if mdata ? 'collection_id' and not (mdata ? 'category_id') then
        mdata := mdata || jsonb_build_object('category_id', mdata->'collection_id');
      end if;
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
          if etype = 'category' then
            select count(*) into cur_count from public.keeper_categories
             where user_id = uid and deleted_at is null;
            if not public.keeper_within_limit(uid, 'categories', cur_count)
               and not exists (select 1 from public.keeper_categories where id = eid and user_id = uid) then
              raise exception 'entitlement_limit:categories';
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
              background_mode, background_color_1, background_color_2, background_colors,
              background_image, font_family, ui_size, search_position, wallpaper_urls,
              locale, timezone, time_format, date_style, accessibility, shortcuts)
            values (uid,
              coalesce((mdata->>'settings_version')::smallint, 1),
              mdata->>'accent_color', mdata->>'background_mode',
              mdata->>'background_color_1', mdata->>'background_color_2',
              mdata->'background_colors',
              mdata->'background_image', mdata->>'font_family', mdata->>'ui_size',
              mdata->'search_position', mdata->'wallpaper_urls',
              mdata->>'locale', mdata->>'timezone',
              mdata->>'time_format', mdata->>'date_style',
              coalesce(mdata->'accessibility','{}'::jsonb),
              coalesce(mdata->'shortcuts','{}'::jsonb))
            on conflict (user_id) do update set
              settings_version = excluded.settings_version,
              accent_color = excluded.accent_color,
              background_mode = excluded.background_mode,
              background_color_1 = excluded.background_color_1,
              background_color_2 = excluded.background_color_2,
              background_colors = excluded.background_colors,
              background_image = excluded.background_image,
              font_family = excluded.font_family,
              ui_size = excluded.ui_size,
              search_position = excluded.search_position,
              wallpaper_urls = excluded.wallpaper_urls,
              locale = excluded.locale,
              timezone = excluded.timezone,
              time_format = excluded.time_format,
              date_style = excluded.date_style,
              accessibility = excluded.accessibility,
              shortcuts = excluded.shortcuts;
          when 'category' then
            if op = 'delete' then
              update public.keeper_categories set deleted_at = now()
               where id = eid and user_id = uid;
            else
              insert into public.keeper_categories(id, user_id, name, description, color,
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
              where keeper_categories.user_id = uid;
            end if;
          when 'bookmark' then
            if op = 'delete' then
              update public.keeper_bookmarks set deleted_at = now()
               where id = eid and user_id = uid;
              update public.keeper_category_bookmarks set deleted_at = now()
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
              delete from public.keeper_category_bookmarks
               where category_id = (mdata->>'category_id')::uuid
                 and bookmark_id = eid and user_id = uid;
            else
              insert into public.keeper_category_bookmarks(category_id, bookmark_id, user_id,
                sort_order, is_pinned)
              values ((mdata->>'category_id')::uuid, eid, uid,
                coalesce((mdata->>'sort_order')::int, 0),
                coalesce((mdata->>'is_pinned')::boolean, false))
              on conflict (category_id, bookmark_id, user_id) do update set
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
    'categories', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id') from public.keeper_categories c where user_id = uid and deleted_at is null), '[]'),
    'bookmarks', coalesce((select jsonb_agg(to_jsonb(b) - 'user_id') from public.keeper_bookmarks b where user_id = uid and deleted_at is null), '[]'),
    'memberships', coalesce((select jsonb_agg(to_jsonb(m) - 'user_id') from public.keeper_category_bookmarks m where user_id = uid and deleted_at is null), '[]'),
    'widgets', coalesce((select jsonb_agg(to_jsonb(w) - 'user_id') from public.keeper_widgets w where user_id = uid and deleted_at is null), '[]'),
    'widget_data', coalesce((select jsonb_agg(to_jsonb(d) - 'user_id') from public.keeper_widget_data d where user_id = uid), '[]'),
    'lists', coalesce((select jsonb_agg(to_jsonb(l) - 'user_id') from public.keeper_lists l where user_id = uid and deleted_at is null), '[]'),
    'list_items', coalesce((select jsonb_agg(to_jsonb(i) - 'user_id') from public.keeper_list_items i where user_id = uid and deleted_at is null), '[]'),
    'themes', coalesce((select jsonb_agg(to_jsonb(t) - 'user_id') from public.keeper_themes t where user_id = uid and deleted_at is null), '[]'),
    'user_data', coalesce((select jsonb_agg(to_jsonb(d) - 'user_id') from public.keeper_user_data d where user_id = uid), '[]')
  ) into out;
  return out;
end $$;

create or replace function public.keeper_rollup_analytics(p_date date default current_date)
returns void language plpgsql security definer set search_path = public as $$
declare
  d0 date := p_date;
  d6 date := p_date - 6;
  d29 date := p_date - 29;
begin
  -- Activity windows from compact actor-days.
  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, m.metric_name, '{}'::jsonb, m.metric_value
    from (values
      ('dau', (select count(distinct actor_key) from public.keeper_analytics_actor_days
                where event_date = d0)),
      ('wau', (select count(distinct actor_key) from public.keeper_analytics_actor_days
                where event_date between d6 and d0)),
      ('mau', (select count(distinct actor_key) from public.keeper_analytics_actor_days
                where event_date between d29 and d0)),
      ('new_actors', (select count(*) from public.keeper_analytics_actor_days
                where event_date = d0 and first_event_at::date = d0)),
      ('registered_active', (select count(distinct user_id) from public.keeper_analytics_actor_days
                where event_date = d0 and user_id is not null)),
      ('registered_users_total', (select count(*) from public.keeper_profiles)),
      ('signups', (select count(*) from public.keeper_profiles
                where created_at::date = d0))
    ) as m(metric_name, metric_value)
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();

  -- Event-derived metrics with controlled dimensions.
  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, 'events_total', '{}'::jsonb, count(*)
    from public.keeper_analytics_events where occurred_at::date = d0
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();

  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, 'events_by_name', jsonb_build_object('event_name', e.event_name), count(*)
    from public.keeper_analytics_events e where e.occurred_at::date = d0
   group by e.event_name
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();

  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, 'feature_usage', jsonb_build_object('feature', f.feature), count(*)
    from (select e.event_data->>'feature' as feature
            from public.keeper_analytics_events e
           where e.occurred_at::date = d0 and e.event_name = 'feature_used') f
   where f.feature is not null and f.feature <> ''
   group by f.feature
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();

  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, 'platform_share', jsonb_build_object('platform', coalesce(e.platform, 'unknown')), count(*)
    from public.keeper_analytics_events e where e.occurred_at::date = d0
   group by coalesce(e.platform, 'unknown')
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();

  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, 'version_share', jsonb_build_object('app_version', coalesce(e.app_version, 'unknown')), count(*)
    from public.keeper_analytics_events e where e.occurred_at::date = d0
   group by coalesce(e.app_version, 'unknown')
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();

  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, m.metric_name, '{}'::jsonb, m.metric_value
    from (values
      ('limit_hits', (select count(*) from public.keeper_analytics_events
                where occurred_at::date = d0 and event_name = 'limit_hit')),
      ('anonymous_limit_hits', (select count(*) from public.keeper_analytics_events
                where occurred_at::date = d0 and event_name = 'anonymous_limit_reached')),
      ('sync_errors', (select count(*) from public.keeper_analytics_events
                where occurred_at::date = d0 and event_name = 'sync_error')),
      ('deletions_requested', (select count(*) from public.keeper_analytics_events
                where occurred_at::date = d0 and event_name = 'deletion_requested')),
      ('accounts_deleted', (select count(*) from public.keeper_analytics_events
                where occurred_at::date = d0 and event_name = 'account_deleted'))
    ) as m(metric_name, metric_value)
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();

  -- Workspace/storage snapshots (global totals, content-free).
  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, m.metric_name, '{}'::jsonb, m.metric_value
    from (values
      ('bookmarks_total', (select count(*) from public.keeper_bookmarks where deleted_at is null)),
      ('categories_total', (select count(*) from public.keeper_categories where deleted_at is null)),
      ('lists_total', (select count(*) from public.keeper_lists where deleted_at is null)),
      ('widgets_total', (select count(*) from public.keeper_widgets where deleted_at is null)),
      ('assets_bytes_total', (select coalesce(sum(file_size_bytes), 0) from public.keeper_assets where deleted_at is null))
    ) as m(metric_name, metric_value)
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();

  -- Ops health rollups (30d retention table; daily counts + avg duration).
  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, 'ops_events_by_name', jsonb_build_object('event_name', o.event_name), count(*)
    from public.keeper_ops_events o where o.occurred_at::date = d0
   group by o.event_name
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();

  insert into public.keeper_analytics_daily(metric_date, metric_name, dimensions, metric_value)
  select d0, 'ops_duration_avg_ms', jsonb_build_object('event_name', o.event_name),
         round(avg(o.duration_ms)::numeric, 2)
    from public.keeper_ops_events o
   where o.occurred_at::date = d0 and o.duration_ms is not null
   group by o.event_name
  on conflict (metric_date, metric_name, dimensions)
  do update set metric_value = excluded.metric_value, updated_at = now();
end $$;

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
  v_category_id uuid;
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

    insert into public.keeper_categories(
      user_id, name, description, color, sort_order, is_pinned
    ) values (
      new.id, v_name, v_description, v_color, v_category_index, false
    ) returning id into v_category_id;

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

      insert into public.keeper_category_bookmarks(
        category_id, bookmark_id, user_id, sort_order, is_pinned
      ) values (
        v_category_id, v_bookmark_id, new.id, v_site_index, false
      ) on conflict do nothing;

      v_site_index := v_site_index + 1;
      v_site_count := v_site_count + 1;
    end loop;

    v_category_index := v_category_index + 1;
  end loop;

  return new;
end;
$$;
