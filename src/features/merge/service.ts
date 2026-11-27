import { db, kvSet, membershipKey } from '../../infrastructure/local-store/db';
import { rpc, isSupabaseConfigured } from '../../infrastructure/supabase/client';
import {
  queueMutation,
  hydrateFromServer,
  pullChanges,
  pushMutations,
} from '../../infrastructure/sync-engine/engine';
import { uuid, normalizeUrl } from '../../shared/utilities/core';
import type { EntityType } from '../../shared/types/domain';

// Anonymous -> account merge (spec §3): preview, dedupe, non-destructive apply.

export interface MergePreview {
  collections: { import: number; duplicates: number };
  bookmarks: { import: number; duplicates: number };
  widgets: number;
  lists: number;
  themes: number;
  mode: 'merge' | 'replace';
}

export async function hasLocalWorkspaceData(): Promise<boolean> {
  const [c, b, w, l, t] = await Promise.all([
    db.collections.count(),
    db.bookmarks.count(),
    db.widgets.count(),
    db.lists.count(),
    db.themes.count(),
  ]);
  return c + b + w + l + t > 0;
}

async function serverSnapshot(): Promise<Record<string, any> | null> {
  if (!isSupabaseConfigured) return null;
  try {
    return (await rpc('keeper_workspace_snapshot')) as Record<string, any>;
  } catch {
    return null;
  }
}

/** Build a dedupe preview without mutating anything. */
export async function buildMergePreview(): Promise<MergePreview> {
  const snap = await serverSnapshot();
  const serverCollections = new Set(
    ((snap?.collections ?? []) as { name?: string }[]).map((c) =>
      (c.name ?? '').trim().toLowerCase()
    )
  );
  const serverBookmarkUrls = new Set(
    ((snap?.bookmarks ?? []) as { url?: string }[]).map((b) => normalizeUrl(b.url ?? ''))
  );
  const localCollections = await db.collections.filter((c) => !c.deletedAt).toArray();
  const localBookmarks = await db.bookmarks.filter((b) => !b.deletedAt).toArray();

  const colDup = localCollections.filter((c) =>
    serverCollections.has(c.name.trim().toLowerCase())
  ).length;
  const bmDup = localBookmarks.filter((b) => serverBookmarkUrls.has(normalizeUrl(b.url))).length;

  return {
    collections: { import: localCollections.length - colDup, duplicates: colDup },
    bookmarks: { import: localBookmarks.length - bmDup, duplicates: bmDup },
    widgets: await db.widgets.filter((w) => !w.deletedAt).count(),
    lists: await db.lists.filter((l) => !l.deletedAt).count(),
    themes: await db.themes.filter((t) => !t.deletedAt).count(),
    mode: 'merge',
  };
}

interface IdMaps {
  collections: Map<string, string>; // localId -> serverId (duplicates only)
  bookmarks: Map<string, string>;
}

async function computeIdMaps(snap: Record<string, any>): Promise<IdMaps> {
  const colByName = new Map<string, string>();
  for (const c of (snap?.collections ?? []) as { id: string; name?: string }[]) {
    colByName.set((c.name ?? '').trim().toLowerCase(), c.id);
  }
  const bmByUrl = new Map<string, string>();
  for (const b of (snap?.bookmarks ?? []) as { id: string; url?: string }[]) {
    bmByUrl.set(normalizeUrl(b.url ?? ''), b.id);
  }
  const collections = new Map<string, string>();
  const bookmarks = new Map<string, string>();
  for (const c of await db.collections.filter((x) => !x.deletedAt).toArray()) {
    const sid = colByName.get(c.name.trim().toLowerCase());
    if (sid) collections.set(c.id, sid);
  }
  for (const b of await db.bookmarks.filter((x) => !x.deletedAt).toArray()) {
    const sid = bmByUrl.get(normalizeUrl(b.url));
    if (sid) bookmarks.set(b.id, sid);
  }
  return { collections, bookmarks };
}

/**
 * Apply the merge. mode 'merge': dedupe by URL/name, union the rest.
 * mode 'replace': local workspace wins; server entities not present locally
 * are deleted via tombstone mutations.
 */
export async function applyMerge(mode: 'merge' | 'replace'): Promise<void> {
  const snap = await serverSnapshot();
  const maps =
    mode === 'merge'
      ? await computeIdMaps(snap ?? {})
      : { collections: new Map(), bookmarks: new Map() };

  // --- remap memberships & list items through duplicate id maps ---
  const memberships = await db.memberships.toArray();
  const remappedMemberships = [];
  for (const m of memberships) {
    const cid = maps.collections.get(m.collectionId) ?? m.collectionId;
    const bid = maps.bookmarks.get(m.bookmarkId) ?? m.bookmarkId;
    if (cid === m.collectionId && bid === m.bookmarkId) {
      remappedMemberships.push(m);
      continue;
    }
    const isDup = maps.collections.has(m.collectionId) || maps.bookmarks.has(m.bookmarkId);
    if (isDup) {
      // keep membership, pointing at canonical server ids
      remappedMemberships.push({
        ...m,
        collectionId: cid,
        bookmarkId: bid,
        key: membershipKey(cid, bid),
      });
    } else {
      remappedMemberships.push(m);
    }
  }
  await db.memberships.clear();
  for (const m of remappedMemberships) await db.memberships.put(m);

  const listItems = await db.listItems.toArray();
  for (const i of listItems) {
    const bid = i.bookmarkId ? (maps.bookmarks.get(i.bookmarkId) ?? i.bookmarkId) : null;
    if (bid !== i.bookmarkId) await db.listItems.put({ ...i, bookmarkId: bid });
  }

  // --- drop local duplicates (server canonical version arrives via hydrate) ---
  for (const localId of maps.collections.keys()) await db.collections.delete(localId);
  for (const localId of maps.bookmarks.keys()) await db.bookmarks.delete(localId);

  // --- 'replace': tombstone every server entity not represented locally ---
  if (mode === 'replace' && snap) {
    const localColIds = new Set((await db.collections.toArray()).map((c) => c.id));
    const localBmIds = new Set((await db.bookmarks.toArray()).map((b) => b.id));
    const localWIds = new Set((await db.widgets.toArray()).map((w) => w.id));
    const localLIds = new Set((await db.lists.toArray()).map((l) => l.id));
    const localTIds = new Set((await db.themes.toArray()).map((t) => t.id));
    const del = async (entityType: EntityType, entityId: string) =>
      queueMutation({ mutationId: uuid(), entityType, entityId, op: 'delete', data: {} });
    for (const c of (snap.collections ?? []) as { id: string }[]) {
      if (!localColIds.has(c.id)) await del('collection', c.id);
    }
    for (const b of (snap.bookmarks ?? []) as { id: string }[]) {
      if (!localBmIds.has(b.id)) await del('bookmark', b.id);
    }
    for (const w of (snap.widgets ?? []) as { id: string }[]) {
      if (!localWIds.has(w.id)) await del('widget', w.id);
    }
    for (const l of (snap.lists ?? []) as { id: string }[]) {
      if (!localLIds.has(l.id)) await del('list', l.id);
    }
    for (const t of (snap.themes ?? []) as { id: string }[]) {
      if (!localTIds.has(t.id)) await del('theme', t.id);
    }
    for (const m of (snap.memberships ?? []) as { collection_id: string; bookmark_id: string }[]) {
      const cid = maps.collections.get(m.collection_id) ?? m.collection_id;
      const bid = maps.bookmarks.get(m.bookmark_id) ?? m.bookmark_id;
      const stillThere = await db.memberships.get(membershipKey(cid, bid));
      if (!stillThere) {
        await queueMutation({
          mutationId: uuid(),
          entityType: 'membership',
          entityId: m.bookmark_id,
          op: 'delete',
          data: { collection_id: m.collection_id },
        });
      }
    }
  }

  // --- enqueue inserts/updates for everything local that survives ---
  for (const c of await db.collections.filter((x) => !x.deletedAt).toArray()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'collection',
      entityId: c.id,
      op: 'insert',
      data: {
        name: c.name,
        description: c.description,
        color: c.color,
        background: c.background,
        font_family: c.fontFamily,
        name_font_family: c.nameFontFamily,
        card_font_family: c.cardFontFamily,
        title_font_size: c.titleFontSize,
        card_font_size: c.cardFontSize,
        sort_order: c.sortOrder,
        is_pinned: c.isPinned,
        archived_at: c.archivedAt,
      },
    });
  }
  for (const b of await db.bookmarks.filter((x) => !x.deletedAt).toArray()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'bookmark',
      entityId: b.id,
      op: 'insert',
      data: {
        name: b.name,
        url: b.url,
        description: b.description,
        notes: b.notes,
        icon: b.icon,
        thumbnail: b.thumbnail,
        tags: b.tags,
        metadata: b.metadata,
        archived_at: b.archivedAt,
      },
    });
  }
  for (const m of await db.memberships.filter((x) => !x.deletedAt).toArray()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'membership',
      entityId: m.bookmarkId,
      op: 'upsert',
      data: { collection_id: m.collectionId, sort_order: m.sortOrder, is_pinned: m.isPinned },
    });
  }
  for (const w of await db.widgets.filter((x) => !x.deletedAt).toArray()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'widget',
      entityId: w.id,
      op: 'insert',
      data: {
        widget_type: w.widgetType,
        x: w.x,
        y: w.y,
        width: w.width,
        height: w.height,
        sort_order: w.sortOrder,
        is_locked: w.isLocked,
        layout: w.layout,
        config: w.config,
      },
    });
  }
  for (const wd of await db.widgetData.toArray()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'widget_data',
      entityId: wd.widgetId,
      op: 'upsert',
      data: { data_key: wd.dataKey, data_version: wd.dataVersion, data: wd.data },
    });
  }
  for (const l of await db.lists.filter((x) => !x.deletedAt).toArray()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'list',
      entityId: l.id,
      op: 'insert',
      data: { name: l.name, description: l.description, config: l.config },
    });
  }
  for (const i of await db.listItems.filter((x) => !x.deletedAt).toArray()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'list_item',
      entityId: i.id,
      op: 'insert',
      data: {
        list_id: i.listId,
        bookmark_id: i.bookmarkId,
        url: i.url,
        title: i.title,
        description: i.description,
        metadata: i.metadata,
        sort_order: i.sortOrder,
      },
    });
  }
  for (const t of await db.themes.filter((x) => !x.deletedAt).toArray()) {
    await queueMutation({
      mutationId: uuid(),
      entityType: 'theme',
      entityId: t.id,
      op: 'insert',
      data: { name: t.name, theme_version: t.themeVersion, theme_data: t.themeData },
    });
  }

  // profile/settings: account (server) values win — local copies are dropped
  await db.profile.clear();
  await db.settings.clear();

  // push everything, then hydrate canonical server state, then replay log
  await pushMutations();
  await hydrateFromServer();
  await kvSet('syncCursor', 0);
  await pullChanges();
}

export async function discardLocalWorkspace(): Promise<void> {
  // preserve identity/sync keys — clearing them would silently disable sync
  const keep = ['authUserId', 'deviceId', 'syncEnabled', 'syncCursor'];
  const saved = new Map<string, unknown>();
  for (const k of keep) {
    const row = await db.kv.get(k);
    if (row) saved.set(k, row.value);
  }
  await Promise.all([
    db.collections.clear(),
    db.bookmarks.clear(),
    db.memberships.clear(),
    db.widgets.clear(),
    db.widgetData.clear(),
    db.lists.clear(),
    db.listItems.clear(),
    db.themes.clear(),
    db.profile.clear(),
    db.settings.clear(),
    db.userData.clear(),
    db.mutations.clear(),
    db.kv.clear(),
  ]);
  for (const [k, v] of saved) await db.kv.put({ key: k, value: v });
}
