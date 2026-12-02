import { db, membershipKey, widgetDataKey, kvGet, kvSet } from './db';
import { queueMutation } from '../sync-engine/engine';
import { nowIso, uuid, uuidFromKey } from '../../shared/utilities/core';
import { ANON_DATA_MARKER, WORKSPACE_OWNER_KEY } from '../../shared/constants/config';
import type {
  Bookmark,
  Category,
  ImageRef,
  List,
  ListItem,
  Theme,
  UserSettings,
  Widget,
} from '../../shared/types/domain';

// Write helpers: every mutation writes the local store first (local-first),
// then enqueues a sync mutation when the user is authenticated. Anonymous
// users stay local-only (spec §2.1).

async function isAuthenticated(): Promise<boolean> {
  const id = await kvGet<string>('authUserId');
  if (!id) {
    // Signed-out writes to an account-owned workspace (synced cache) must not
    // be flagged as anonymous data — only genuinely ownerless workspaces are.
    const owner = await kvGet<string>(WORKSPACE_OWNER_KEY);
    if (!owner || owner === 'anonymous') await kvSet(ANON_DATA_MARKER, true);
  }
  return Boolean(id);
}

function img(v: unknown): ImageRef {
  if (v == null || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (o.type === 'url' && typeof o.url === 'string') return { type: 'url', url: o.url };
  if (o.type === 'upload' && typeof o.asset_id === 'string') {
    return { type: 'upload', asset_id: String(o.asset_id) };
  }
  return null;
}

const pickString = (next: string | null | undefined, prev: string | null | undefined) =>
  next === undefined ? (prev ?? null) : next || null;
const pickValue = <T>(next: T | null | undefined, prev: T | null | undefined): T | null =>
  next === undefined ? (prev ?? null) : next;

// Ordered gradient stops: 2–7 hex colors, lowercased; anything else clears.
const pickGradientStops = (
  next: string[] | null | undefined,
  prev: string[] | null | undefined
): string[] | null => {
  if (next === undefined) return prev ?? null;
  if (!Array.isArray(next)) return null;
  const stops = next
    .filter((c): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c))
    .map((c) => c.toLowerCase())
    .slice(0, 7);
  return stops.length >= 2 ? stops : null;
};

// Server-side category upserts overwrite every column, so mutations must
// always carry the full field set (spec §24).
function categoryPayload(row: Category) {
  return {
    name: row.name,
    description: row.description,
    color: row.color,
    background: row.background,
    font_family: row.fontFamily,
    name_font_family: row.nameFontFamily,
    card_font_family: row.cardFontFamily,
    title_font_size: row.titleFontSize,
    card_font_size: row.cardFontSize,
    sort_order: row.sortOrder,
    is_pinned: row.isPinned,
    archived_at: row.archivedAt,
  };
}

// ---- categories ----
export async function saveCategory(input: Partial<Category> & { name: string }, id?: string) {
  const existing = id ? await db.categories.get(id) : undefined;
  const now = nowIso();
  const row: Category = {
    id: id ?? existing?.id ?? uuid(),
    name: input.name,
    description:
      input.description === undefined ? (existing?.description ?? null) : input.description,
    color: pickString(input.color, existing?.color),
    background: input.background === undefined ? img(existing?.background) : img(input.background),
    fontFamily: input.fontFamily === undefined ? (existing?.fontFamily ?? null) : input.fontFamily,
    nameFontFamily:
      input.nameFontFamily === undefined
        ? (existing?.nameFontFamily ?? null)
        : input.nameFontFamily,
    cardFontFamily:
      input.cardFontFamily === undefined
        ? (existing?.cardFontFamily ?? null)
        : input.cardFontFamily,
    titleFontSize:
      input.titleFontSize === undefined ? (existing?.titleFontSize ?? null) : input.titleFontSize,
    cardFontSize:
      input.cardFontSize === undefined ? (existing?.cardFontSize ?? null) : input.cardFontSize,
    sortOrder: input.sortOrder ?? existing?.sortOrder ?? 0,
    isPinned: input.isPinned ?? existing?.isPinned ?? false,
    archivedAt: input.archivedAt ?? existing?.archivedAt ?? null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    deletedAt: null,
  };
  await db.categories.put(row);
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'category',
      entityId: row.id,
      op: existing ? 'update' : 'insert',
      data: categoryPayload(row),
    });
  }
  return row;
}

/** Persist a new category order (e.g. tab drag). Normalizes sortOrder to
 *  0..n-1 across the given id sequence. */
export async function reorderCategories(orderedIds: string[]) {
  const authed = await isAuthenticated();
  for (let i = 0; i < orderedIds.length; i++) {
    const row = await db.categories.get(orderedIds[i]);
    if (!row || row.deletedAt || row.sortOrder === i) continue;
    const updated = { ...row, sortOrder: i, updatedAt: nowIso() };
    await db.categories.put(updated);
    if (authed) {
      await queueMutation({
        mutationId: uuid(),
        entityType: 'category',
        entityId: row.id,
        op: 'update',
        data: categoryPayload(updated),
      });
    }
  }
}

export async function deleteCategory(id: string) {
  const now = nowIso();
  const members = await db.memberships.where('categoryId').equals(id).toArray();
  await db.categories.update(id, { deletedAt: now, updatedAt: now });
  await db.memberships.where('categoryId').equals(id).modify({ deletedAt: now });
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'category',
      entityId: id,
      op: 'delete',
      data: {},
    });
    for (const m of members) {
      if (m.deletedAt) continue;
      await queueMutation({
        mutationId: uuid(),
        entityType: 'membership',
        entityId: m.bookmarkId,
        op: 'delete',
        data: { category_id: id },
      });
    }
  }
}

// ---- bookmarks ----
export async function saveBookmark(
  input: Partial<Bookmark> & { name: string; url: string },
  id?: string
) {
  const existing = id ? await db.bookmarks.get(id) : undefined;
  const now = nowIso();
  const row: Bookmark = {
    id: id ?? existing?.id ?? uuid(),
    name: input.name,
    url: input.url,
    description: input.description ?? existing?.description ?? null,
    notes: input.notes ?? existing?.notes ?? null,
    icon: img(input.icon ?? existing?.icon),
    thumbnail: img(input.thumbnail ?? existing?.thumbnail),
    tags: input.tags ?? existing?.tags ?? [],
    metadata: input.metadata ?? existing?.metadata ?? {},
    archivedAt: input.archivedAt ?? existing?.archivedAt ?? null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    deletedAt: null,
  };
  await db.bookmarks.put(row);
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'bookmark',
      entityId: row.id,
      op: existing ? 'update' : 'insert',
      data: {
        name: row.name,
        url: row.url,
        description: row.description,
        notes: row.notes,
        icon: row.icon,
        thumbnail: row.thumbnail,
        tags: row.tags,
        metadata: row.metadata,
        archived_at: row.archivedAt,
      },
    });
  }
  return row;
}

export async function deleteBookmark(id: string) {
  const now = nowIso();
  await db.bookmarks.update(id, { deletedAt: now, updatedAt: now });
  await db.memberships.where('bookmarkId').equals(id).modify({ deletedAt: now });
  const items = await db.listItems.where('bookmarkId').equals(id).toArray();
  for (const item of items) {
    if (item.deletedAt) continue;
    if (item.url) {
      await db.listItems.update(item.id, { bookmarkId: null, updatedAt: now });
    } else {
      await db.listItems.update(item.id, { deletedAt: now, updatedAt: now });
    }
  }
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'bookmark',
      entityId: id,
      op: 'delete',
      data: {},
    });
    for (const item of items) {
      if (item.deletedAt) continue;
      if (item.url) {
        await queueMutation({
          mutationId: uuid(),
          entityType: 'list_item',
          entityId: item.id,
          op: 'update',
          data: {
            list_id: item.listId,
            bookmark_id: null,
            url: item.url,
            title: item.title,
            description: item.description,
            metadata: item.metadata,
            sort_order: item.sortOrder,
          },
        });
      } else {
        await queueMutation({
          mutationId: uuid(),
          entityType: 'list_item',
          entityId: item.id,
          op: 'delete',
          data: {},
        });
      }
    }
  }
}

// ---- membership (bookmark <-> category) ----
export async function addToCategory(
  bookmarkId: string,
  categoryId: string,
  sortOrder?: number
) {
  const now = nowIso();
  const key = membershipKey(categoryId, bookmarkId);
  const existing = await db.memberships.get(key);
  // New memberships append after the current last item unless an explicit
  // position is given; existing memberships keep their slot.
  let order = existing?.sortOrder;
  if (order === undefined) {
    if (sortOrder !== undefined) {
      order = sortOrder;
    } else {
      const siblings = await db.memberships.where('categoryId').equals(categoryId).toArray();
      order = siblings.reduce((max, m) => Math.max(max, m.sortOrder), -1) + 1;
    }
  }
  await db.memberships.put({
    key,
    categoryId,
    bookmarkId,
    sortOrder: order,
    isPinned: existing?.isPinned ?? false,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    deletedAt: null,
  });
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'membership',
      entityId: bookmarkId,
      op: 'upsert',
      data: {
        category_id: categoryId,
        sort_order: order,
        is_pinned: existing?.isPinned ?? false,
      },
    });
  }
}

export async function removeFromCategory(bookmarkId: string, categoryId: string) {
  const key = membershipKey(categoryId, bookmarkId);
  const now = nowIso();
  const existing = await db.memberships.get(key);
  if (existing && !existing.deletedAt) {
    await db.memberships.update(key, { deletedAt: now, updatedAt: now });
  }
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'membership',
      entityId: bookmarkId,
      op: 'delete',
      data: { category_id: categoryId },
    });
  }
}

/** Persist a new site order within a category (card drag). Normalizes
 *  membership sortOrder to the given bookmark id sequence. */
export async function reorderCategoryBookmarks(
  categoryId: string,
  orderedBookmarkIds: string[]
) {
  const authed = await isAuthenticated();
  for (let i = 0; i < orderedBookmarkIds.length; i++) {
    const bookmarkId = orderedBookmarkIds[i];
    const key = membershipKey(categoryId, bookmarkId);
    const existing = await db.memberships.get(key);
    if (!existing || existing.deletedAt || existing.sortOrder === i) continue;
    const updated = { ...existing, sortOrder: i, updatedAt: nowIso() };
    await db.memberships.put(updated);
    if (authed) {
      await queueMutation({
        mutationId: uuid(),
        entityType: 'membership',
        entityId: bookmarkId,
        op: 'update',
        data: {
          category_id: categoryId,
          sort_order: i,
          is_pinned: updated.isPinned,
        },
      });
    }
  }
}

export async function setMembershipState(
  bookmarkId: string,
  categoryId: string,
  patch: { sortOrder?: number; isPinned?: boolean }
) {
  const key = membershipKey(categoryId, bookmarkId);
  const existing = await db.memberships.get(key);
  if (!existing) return;
  const updated = {
    ...existing,
    sortOrder: patch.sortOrder ?? existing.sortOrder,
    isPinned: patch.isPinned ?? existing.isPinned,
    updatedAt: nowIso(),
  };
  await db.memberships.put(updated);
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'membership',
      entityId: bookmarkId,
      op: 'update',
      data: {
        category_id: categoryId,
        sort_order: updated.sortOrder,
        is_pinned: updated.isPinned,
      },
    });
  }
}

// ---- widgets ----
export async function saveWidget(input: Partial<Widget>, id?: string) {
  const existing = id ? await db.widgets.get(id) : undefined;
  const now = nowIso();
  const row: Widget = {
    id: id ?? existing?.id ?? uuid(),
    widgetType: input.widgetType ?? existing?.widgetType ?? 'notes',
    x: input.x ?? existing?.x ?? 40,
    y: input.y ?? existing?.y ?? 40,
    width: input.width ?? existing?.width ?? 240,
    height: input.height ?? existing?.height ?? 170,
    sortOrder: input.sortOrder ?? existing?.sortOrder ?? 0,
    isLocked: input.isLocked ?? existing?.isLocked ?? false,
    layout: input.layout ?? existing?.layout ?? {},
    config: input.config ?? existing?.config ?? {},
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    deletedAt: null,
  };
  await db.widgets.put(row);
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'widget',
      entityId: row.id,
      op: existing ? 'update' : 'insert',
      data: {
        widget_type: row.widgetType,
        x: row.x,
        y: row.y,
        width: row.width,
        height: row.height,
        sort_order: row.sortOrder,
        is_locked: row.isLocked,
        layout: row.layout,
        config: row.config,
      },
    });
  }
  return row;
}

export async function deleteWidget(id: string) {
  const now = nowIso();
  const dataRows = await db.widgetData.where('widgetId').equals(id).toArray();
  await db.widgets.update(id, { deletedAt: now, updatedAt: now });
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'widget',
      entityId: id,
      op: 'delete',
      data: {},
    });
    for (const row of dataRows) {
      await queueMutation({
        mutationId: uuid(),
        entityType: 'widget_data',
        entityId: id,
        op: 'delete',
        data: { data_key: row.dataKey },
      });
    }
  }
}

export type WidgetListItem = { id: string; name: string; url: string };

// Appends a site to a 'list' widget's widget_data 'sites' entry.
export async function appendWidgetListItem(
  widgetId: string,
  item: { name: string; url: string }
): Promise<void> {
  const key = widgetDataKey(widgetId, 'sites');
  const existing = await db.widgetData.get(key);
  const items = (existing?.data?.items as WidgetListItem[] | undefined) ?? [];
  await saveWidgetData(widgetId, 'sites', {
    items: [...items, { id: uuid(), ...item }],
  });
}

export async function saveWidgetData(
  widgetId: string,
  dataKey: string,
  data: Record<string, unknown>
) {
  const key = widgetDataKey(widgetId, dataKey);
  const existing = await db.widgetData.get(key);
  await db.widgetData.put({
    key,
    widgetId,
    dataKey,
    dataVersion: (existing?.dataVersion ?? 0) + 1,
    data,
    updatedAt: nowIso(),
  });
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'widget_data',
      entityId: widgetId,
      op: 'upsert',
      data: { data_key: dataKey, data_version: (existing?.dataVersion ?? 0) + 1, data },
    });
  }
}

// ---- lists ----
export async function saveList(input: Partial<List> & { name: string }, id?: string) {
  const existing = id ? await db.lists.get(id) : undefined;
  const now = nowIso();
  const row: List = {
    id: id ?? existing?.id ?? uuid(),
    name: input.name,
    description: input.description ?? existing?.description ?? null,
    config: input.config ?? existing?.config ?? {},
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    deletedAt: null,
  };
  await db.lists.put(row);
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'list',
      entityId: row.id,
      op: existing ? 'update' : 'insert',
      data: { name: row.name, description: row.description, config: row.config },
    });
  }
  return row;
}

export async function deleteList(id: string) {
  const now = nowIso();
  const items = await db.listItems
    .where('listId')
    .equals(id)
    .filter((i) => !i.deletedAt)
    .toArray();
  await db.lists.update(id, { deletedAt: now, updatedAt: now });
  await db.listItems.where('listId').equals(id).modify({ deletedAt: now });
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'list',
      entityId: id,
      op: 'delete',
      data: {},
    });
    for (const item of items) {
      await queueMutation({
        mutationId: uuid(),
        entityType: 'list_item',
        entityId: item.id,
        op: 'delete',
        data: {},
      });
    }
  }
}

export async function saveListItem(
  input: Partial<ListItem> & { listId: string; title: string },
  id?: string
) {
  const existing = id ? await db.listItems.get(id) : undefined;
  const now = nowIso();
  const row: ListItem = {
    id: id ?? existing?.id ?? uuid(),
    listId: input.listId,
    bookmarkId:
      input.bookmarkId === undefined ? (existing?.bookmarkId ?? null) : input.bookmarkId || null,
    url: input.url === undefined ? (existing?.url ?? null) : input.url || null,
    title: input.title,
    description: input.description ?? existing?.description ?? null,
    metadata: input.metadata ?? existing?.metadata ?? {},
    sortOrder: input.sortOrder ?? existing?.sortOrder ?? 0,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    deletedAt: null,
  };
  if (!row.bookmarkId && !row.url) {
    throw new Error('List items need a bookmark reference or a URL');
  }
  await db.listItems.put(row);
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'list_item',
      entityId: row.id,
      op: existing ? 'update' : 'insert',
      data: {
        list_id: row.listId,
        bookmark_id: row.bookmarkId,
        url: row.url,
        title: row.title,
        description: row.description,
        metadata: row.metadata,
        sort_order: row.sortOrder,
      },
    });
  }
  return row;
}

export async function deleteListItem(id: string) {
  const now = nowIso();
  await db.listItems.update(id, { deletedAt: now, updatedAt: now });
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'list_item',
      entityId: id,
      op: 'delete',
      data: {},
    });
  }
}

// ---- themes ----
export async function saveTheme(
  input: { name: string; themeData: Record<string, unknown> },
  id?: string
) {
  const existing = id ? await db.themes.get(id) : undefined;
  const now = nowIso();
  const row: Theme = {
    id: id ?? existing?.id ?? uuid(),
    name: input.name,
    themeVersion: 1,
    themeData: input.themeData,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    deletedAt: null,
  };
  await db.themes.put(row);
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'theme',
      entityId: row.id,
      op: existing ? 'update' : 'insert',
      data: { name: row.name, theme_version: row.themeVersion, theme_data: row.themeData },
    });
  }
  return row;
}

export async function deleteTheme(id: string) {
  const now = nowIso();
  await db.themes.update(id, { deletedAt: now, updatedAt: now });
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'theme',
      entityId: id,
      op: 'delete',
      data: {},
    });
  }
}

// ---- settings ----
export async function saveSettings(input: Partial<UserSettings>) {
  const existing = await db.settings.get('self');
  const row: UserSettings & { key: string } = {
    key: 'self',
    settingsVersion: (existing?.settingsVersion ?? 0) + 1 || 1,
    accentColor: pickString(input.accentColor, existing?.accentColor),
    backgroundMode: pickValue(input.backgroundMode, existing?.backgroundMode),
    backgroundColor1: pickString(input.backgroundColor1, existing?.backgroundColor1),
    backgroundColor2: pickString(input.backgroundColor2, existing?.backgroundColor2),
    backgroundColors: pickGradientStops(input.backgroundColors, existing?.backgroundColors),
    backgroundImage:
      input.backgroundImage === undefined
        ? img(existing?.backgroundImage)
        : img(input.backgroundImage),
    fontFamily: pickString(input.fontFamily, existing?.fontFamily),
    uiSize: pickValue(input.uiSize, existing?.uiSize),
    searchPosition: pickValue(input.searchPosition, existing?.searchPosition),
    wallpaperUrls: pickValue(input.wallpaperUrls, existing?.wallpaperUrls),
    locale: pickString(input.locale, existing?.locale),
    timezone: pickString(input.timezone, existing?.timezone),
    timeFormat:
      input.timeFormat === undefined ? (existing?.timeFormat ?? null) : input.timeFormat || null,
    dateStyle:
      input.dateStyle === undefined ? (existing?.dateStyle ?? null) : input.dateStyle || null,
    accessibility: input.accessibility ?? existing?.accessibility ?? {},
    shortcuts: input.shortcuts ?? existing?.shortcuts ?? {},
    updatedAt: nowIso(),
  };
  await db.settings.put(row);
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'settings',
      entityId: await authEntityId(),
      op: 'upsert',
      data: {
        settings_version: row.settingsVersion,
        accent_color: row.accentColor,
        background_mode: row.backgroundMode,
        background_color_1: row.backgroundColor1,
        background_color_2: row.backgroundColor2,
        background_colors: row.backgroundColors,
        background_image: row.backgroundImage,
        font_family: row.fontFamily,
        ui_size: row.uiSize,
        search_position: row.searchPosition,
        wallpaper_urls: row.wallpaperUrls,
        locale: row.locale,
        timezone: row.timezone,
        time_format: row.timeFormat,
        date_style: row.dateStyle,
        accessibility: row.accessibility,
        shortcuts: row.shortcuts,
      },
    });
  }
  return row;
}

async function authEntityId(): Promise<string> {
  const id = await kvGet<string>('authUserId');
  return id && id !== 'anonymous' ? id : '00000000-0000-0000-0000-000000000000';
}

// ---- profile ----
export async function saveProfile(input: {
  displayName?: string | null;
  hideEmail?: boolean;
  avatarAssetId?: string | null;
}) {
  const existing = await db.profile.get('self');
  const row = {
    key: 'self',
    displayName: pickString(input.displayName, existing?.displayName),
    hideEmail: input.hideEmail ?? existing?.hideEmail ?? false,
    avatarAssetId: pickString(input.avatarAssetId, existing?.avatarAssetId),
    updatedAt: nowIso(),
  };
  await db.profile.put(row);
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'profile',
      entityId: await authEntityId(),
      op: 'upsert',
      data: {
        display_name: row.displayName,
        hide_email: row.hideEmail,
        avatar_asset_id: row.avatarAssetId,
      },
    });
  }
  return row;
}

// ---- user data ----
// Misc per-user key/value blobs backed by keeper_user_data. entity_id must be
// a uuid for the change log, so derive a stable one from the data key — the
// server keys user_data by data_key and ignores entity_id.
export async function saveUserData(dataKey: string, data: Record<string, unknown>) {
  const existing = await db.userData.get(dataKey);
  const dataVersion = (existing?.dataVersion ?? 0) + 1;
  await db.userData.put({
    key: dataKey,
    dataKey,
    dataVersion,
    data,
    updatedAt: nowIso(),
  });
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'user_data',
      entityId: uuidFromKey(dataKey),
      op: 'upsert',
      data: { data_key: dataKey, data_version: dataVersion, data },
    });
  }
}

export async function deleteUserData(dataKey: string) {
  await db.userData.delete(dataKey);
  if (await isAuthenticated()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'user_data',
      entityId: uuidFromKey(dataKey),
      op: 'delete',
      data: { data_key: dataKey },
    });
  }
}
