import type { Table } from 'dexie';
import { db, kvGet, kvSet, pendingCount, membershipKey, widgetDataKey } from '../local-store/db';
import { supabase, rpc, isSupabaseConfigured } from '../supabase/client';
import {
  APP_VERSION,
  AUTOMATED_SYNC_KEY,
  DEVICE_ID_KEY,
  SYNC_CURSOR_KEY,
  SYNC_ENABLED_KEY,
} from '../../shared/constants/config';
import type { EntityType, PendingMutation } from '../../shared/types/domain';
import { nowIso, uuid } from '../../shared/utilities/core';

// Sync engine (spec §12, §24): client mutation queue -> idempotent RPC ->
// serialized per-user cursor -> change-log pull. Local pending mutations are
// never discarded; remote changes never overwrite entities with pending local
// mutations (basic conflict guard; meaningful conflicts surface in UI later).

export type SyncStatus = 'idle' | 'syncing' | 'error' | 'offline' | 'disabled';

export interface SyncState {
  status: SyncStatus;
  pending: number;
  cursor: number;
  lastSyncAt: string | null;
  lastError: string | null;
  online: boolean;
}

type Listener = (s: SyncState) => void;

const listeners = new Set<Listener>();
let state: SyncState = {
  status: 'idle',
  pending: 0,
  cursor: 0,
  lastSyncAt: null,
  lastError: null,
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
};

function emit() {
  listeners.forEach((l) => l(state));
}
export function onSyncState(l: Listener): () => void {
  listeners.add(l);
  l(state);
  return () => listeners.delete(l);
}
function set(patch: Partial<SyncState>) {
  state = { ...state, ...patch };
  emit();
}

async function refreshPending() {
  set({ pending: await pendingCount() });
}

export async function getSyncEnabled(): Promise<boolean> {
  const v = await kvGet<boolean>(SYNC_ENABLED_KEY);
  return v ?? true; // default on for authenticated users
}
export async function setSyncEnabled(enabled: boolean) {
  await kvSet(SYNC_ENABLED_KEY, enabled);
  if (enabled) void syncNow();
  await refreshPending();
}

export async function getAutomatedSyncEnabled(): Promise<boolean> {
  const v = await kvGet<boolean>(AUTOMATED_SYNC_KEY);
  return v ?? true; // default on for authenticated users
}

export async function setAutomatedSyncEnabled(enabled: boolean) {
  await kvSet(AUTOMATED_SYNC_KEY, enabled);
  if (enabled && (await getSyncEnabled())) void syncNow();
  await refreshPending();
}

async function autoSyncAllowed(): Promise<boolean> {
  return (await getSyncEnabled()) && (await getAutomatedSyncEnabled());
}

export async function getDeviceId(): Promise<string | null> {
  return (await kvGet<string>(DEVICE_ID_KEY)) ?? null;
}

export async function ensureDeviceRegistered(): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  const existing = await getDeviceId();
  if (existing) {
    // heartbeat refresh
    void rpc('keeper_register_device', {
      p_label: navigator.platform || 'web',
      p_platform: 'web',
      p_version: APP_VERSION,
    }).catch(() => {});
    return existing;
  }
  try {
    const res = (await rpc<{ device_id: string }>('keeper_register_device', {
      p_label: navigator.platform || 'web',
      p_platform: 'web',
      p_version: APP_VERSION,
    })) as { device_id: string };
    await kvSet(DEVICE_ID_KEY, res.device_id);
    return res.device_id;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Push: drain the pending mutation queue through the idempotent RPC.
// ---------------------------------------------------------------------------
export async function pushMutations(): Promise<{ sent: number; failed: number }> {
  if (!isSupabaseConfigured || !supabase) return { sent: 0, failed: 0 };
  const queued = await db.mutations.orderBy('createdAt').toArray();
  if (queued.length === 0) return { sent: 0, failed: 0 };

  const deviceId = await getDeviceId();
  const payload = queued.slice(0, 200).map((m) => ({
    mutation_id: m.mutationId,
    entity_type: m.entityType,
    entity_id: m.entityId,
    op: m.op,
    data: m.data,
    client_time: m.clientTime,
  }));

  const res = (await rpc('keeper_apply_mutations', {
    p_mutations: payload,
    p_device_id: deviceId,
  })) as { results: { mutation_id: string; status: string; error: string | null }[] };

  const byId = new Map(queued.map((m) => [m.mutationId, m]));
  let sent = 0;
  let failed = 0;
  for (const r of res.results ?? []) {
    const local = r.mutation_id !== 'null' ? byId.get(r.mutation_id) : undefined;
    if (r.status === 'applied' || r.status === 'duplicate') {
      if (local) await db.mutations.delete(local.mutationId);
      sent++;
    } else {
      if (local) {
        await db.mutations.update(local.mutationId, {
          attempts: local.attempts + 1,
          lastError: r.error ?? 'unknown',
        });
      }
      failed++;
    }
  }
  // mutations beyond the batch slice stay queued
  await refreshPending();
  return { sent, failed };
}

// ---------------------------------------------------------------------------
// Pull: apply server change-log entries newer than our cursor.
// ---------------------------------------------------------------------------
async function hasPendingLocal(entityType: EntityType, entityId: string): Promise<boolean> {
  return (
    (await db.mutations.where('entityType').equals(entityType).count()) > 0 &&
    (await db.mutations
      .where('entityType')
      .equals(entityType)
      .filter((m) => m.entityId === entityId)
      .count()) > 0
  );
}

async function applyRemoteChange(c: {
  entity_type: EntityType;
  entity_id: string;
  operation: string;
  data: Record<string, unknown>;
}) {
  const d = c.data ?? {};
  const deleted = c.operation === 'delete';
  const ts = nowIso();

  switch (c.entity_type) {
    case 'profile': {
      if (await hasPendingLocal('profile', c.entity_id)) return;
      await db.profile.put({
        key: 'self',
        displayName: (d.display_name as string) ?? null,
        hideEmail: Boolean(d.hide_email),
        avatarAssetId: (d.avatar_asset_id as string) ?? null,
        updatedAt: ts,
      });
      return;
    }
    case 'settings': {
      if (await hasPendingLocal('settings', c.entity_id)) return;
      await db.settings.put({
        key: 'self',
        settingsVersion: Number(d.settings_version ?? 1),
        accentColor: (d.accent_color as string) ?? null,
        backgroundMode: (d.background_mode as never) ?? null,
        backgroundColor1: (d.background_color_1 as string) ?? null,
        backgroundColor2: (d.background_color_2 as string) ?? null,
        backgroundImage: (d.background_image as never) ?? null,
        fontFamily: (d.font_family as string) ?? null,
        uiSize: (d.ui_size as never) ?? null,
        searchPosition: (d.search_position as never) ?? null,
        wallpaperUrls: (d.wallpaper_urls as string[]) ?? null,
        locale: (d.locale as string) ?? null,
        timezone: (d.timezone as string) ?? null,
        accessibility: (d.accessibility as Record<string, unknown>) ?? {},
        shortcuts: (d.shortcuts as Record<string, unknown>) ?? {},
        updatedAt: ts,
      });
      return;
    }
    case 'collection': {
      if (await hasPendingLocal('collection', c.entity_id)) return;
      if (deleted) {
        await db.collections.update(c.entity_id, { deletedAt: ts });
      } else {
        await db.collections.put({
          id: c.entity_id,
          name: String(d.name ?? 'Collection'),
          description: (d.description as string) ?? null,
          color: (d.color as string) ?? null,
          background: (d.background as never) ?? null,
          fontFamily: (d.font_family as string) ?? null,
          nameFontFamily: (d.name_font_family as string) ?? null,
          cardFontFamily: (d.card_font_family as string) ?? null,
          titleFontSize: (d.title_font_size as number) ?? null,
          cardFontSize: (d.card_font_size as number) ?? null,
          sortOrder: Number(d.sort_order ?? 0),
          isPinned: Boolean(d.is_pinned),
          archivedAt: (d.archived_at as string) ?? null,
          createdAt: (d.created_at as string) ?? ts,
          updatedAt: ts,
          deletedAt: null,
        });
      }
      return;
    }
    case 'bookmark': {
      if (await hasPendingLocal('bookmark', c.entity_id)) return;
      if (deleted) {
        await db.bookmarks.update(c.entity_id, { deletedAt: ts });
        await db.memberships.where('bookmarkId').equals(c.entity_id).modify({ deletedAt: ts });
      } else {
        await db.bookmarks.put({
          id: c.entity_id,
          name: String(d.name ?? 'Bookmark'),
          url: String(d.url ?? ''),
          description: (d.description as string) ?? null,
          notes: (d.notes as string) ?? null,
          icon: (d.icon as never) ?? null,
          thumbnail: (d.thumbnail as never) ?? null,
          tags: Array.isArray(d.tags) ? (d.tags as string[]) : [],
          metadata: (d.metadata as Record<string, unknown>) ?? {},
          archivedAt: (d.archived_at as string) ?? null,
          createdAt: (d.created_at as string) ?? ts,
          updatedAt: ts,
          deletedAt: null,
        });
      }
      return;
    }
    case 'membership': {
      const bookmarkId = c.entity_id;
      const collectionId = String(d.collection_id ?? '');
      if (!collectionId) return;
      if (await hasPendingLocal('membership', bookmarkId)) return;
      const key = membershipKey(collectionId, bookmarkId);
      if (deleted) {
        await db.memberships.delete(key);
      } else {
        await db.memberships.put({
          key,
          collectionId,
          bookmarkId,
          sortOrder: Number(d.sort_order ?? 0),
          isPinned: Boolean(d.is_pinned),
          createdAt: (d.created_at as string) ?? ts,
          updatedAt: ts,
          deletedAt: null,
        });
      }
      return;
    }
    case 'widget': {
      if (await hasPendingLocal('widget', c.entity_id)) return;
      if (deleted) {
        await db.widgets.update(c.entity_id, { deletedAt: ts });
      } else {
        await db.widgets.put({
          id: c.entity_id,
          widgetType: (d.widget_type as never) ?? 'notes',
          x: Number(d.x ?? 0),
          y: Number(d.y ?? 0),
          width: Number(d.width ?? 220),
          height: Number(d.height ?? 160),
          sortOrder: Number(d.sort_order ?? 0),
          isLocked: Boolean(d.is_locked),
          layout: (d.layout as Record<string, unknown>) ?? {},
          config: (d.config as Record<string, unknown>) ?? {},
          createdAt: (d.created_at as string) ?? ts,
          updatedAt: ts,
          deletedAt: null,
        });
      }
      return;
    }
    case 'widget_data': {
      if (await hasPendingLocal('widget_data', c.entity_id)) return;
      const dataKey = String(d.data_key ?? '');
      const key = widgetDataKey(c.entity_id, dataKey);
      if (deleted || c.operation === 'delete') {
        await db.widgetData.delete(key);
      } else {
        await db.widgetData.put({
          key,
          widgetId: c.entity_id,
          dataKey,
          dataVersion: Number(d.data_version ?? 1),
          data: (d.data as Record<string, unknown>) ?? {},
          updatedAt: ts,
        });
      }
      return;
    }
    case 'list': {
      if (await hasPendingLocal('list', c.entity_id)) return;
      if (deleted) {
        await db.lists.update(c.entity_id, { deletedAt: ts });
      } else {
        await db.lists.put({
          id: c.entity_id,
          name: String(d.name ?? 'List'),
          description: (d.description as string) ?? null,
          config: (d.config as Record<string, unknown>) ?? {},
          createdAt: (d.created_at as string) ?? ts,
          updatedAt: ts,
          deletedAt: null,
        });
      }
      return;
    }
    case 'list_item': {
      if (await hasPendingLocal('list_item', c.entity_id)) return;
      if (deleted) {
        await db.listItems.update(c.entity_id, { deletedAt: ts });
      } else {
        await db.listItems.put({
          id: c.entity_id,
          listId: String(d.list_id ?? ''),
          bookmarkId: (d.bookmark_id as string) ?? null,
          url: (d.url as string) ?? null,
          title: String(d.title ?? ''),
          description: (d.description as string) ?? null,
          metadata: (d.metadata as Record<string, unknown>) ?? {},
          sortOrder: Number(d.sort_order ?? 0),
          createdAt: (d.created_at as string) ?? ts,
          updatedAt: ts,
          deletedAt: null,
        });
      }
      return;
    }
    case 'theme': {
      if (await hasPendingLocal('theme', c.entity_id)) return;
      if (deleted) {
        await db.themes.update(c.entity_id, { deletedAt: ts });
      } else {
        await db.themes.put({
          id: c.entity_id,
          name: String(d.name ?? 'Theme'),
          themeVersion: Number(d.theme_version ?? 1),
          themeData: (d.theme_data as Record<string, unknown>) ?? {},
          createdAt: (d.created_at as string) ?? ts,
          updatedAt: ts,
          deletedAt: null,
        });
      }
      return;
    }
    case 'user_data': {
      if (await hasPendingLocal('user_data', c.entity_id)) return;
      const dataKey = String(d.data_key ?? '');
      if (!dataKey) return;
      if (deleted) {
        await db.userData.delete(dataKey);
      } else {
        await db.userData.put({
          key: dataKey,
          dataKey,
          dataVersion: Number(d.data_version ?? 1),
          data: d.data ?? {},
          updatedAt: ts,
        });
      }
      return;
    }
    default:
      return;
  }
}

export async function pullChanges(): Promise<number> {
  if (!isSupabaseConfigured || !supabase) return 0;
  let total = 0;
  // loop in case the change log exceeds the per-call batch cap
  for (let i = 0; i < 10; i++) {
    const n = await pullChangesOnce();
    total += n;
    if (n < 5000) break;
  }
  return total;
}

async function pullChangesOnce(): Promise<number> {
  const since = Number((await kvGet<number>(SYNC_CURSOR_KEY)) ?? 0);
  const res = (await rpc('keeper_pull_changes', { p_since_cursor: since })) as {
    cursor: number;
    changes: {
      cursor: number;
      entity_type: EntityType;
      entity_id: string;
      operation: string;
      data: Record<string, unknown>;
    }[];
  };
  for (const c of res.changes ?? []) {
    await applyRemoteChange(c);
  }
  await kvSet(SYNC_CURSOR_KEY, res.cursor ?? since);
  return res.changes?.length ?? 0;
}

// ---------------------------------------------------------------------------
// Hydration: initial load of server workspace into the local store.
// ---------------------------------------------------------------------------
export async function hydrateFromServer(): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;
  const snap = (await rpc('keeper_workspace_snapshot')) as Record<string, unknown> | null;
  if (!snap) return;
  const ts = nowIso();

  if (snap.profile) {
    const p = snap.profile as Record<string, unknown>;
    await db.profile.put({
      key: 'self',
      displayName: (p.display_name as string) ?? null,
      hideEmail: Boolean(p.hide_email),
      avatarAssetId: (p.avatar_asset_id as string) ?? null,
      updatedAt: ts,
    });
  }
  if (snap.settings) {
    const s = snap.settings as Record<string, unknown>;
    await db.settings.put({
      key: 'self',
      settingsVersion: Number(s.settings_version ?? 1),
      accentColor: (s.accent_color as string) ?? null,
      backgroundMode: (s.background_mode as never) ?? null,
      backgroundColor1: (s.background_color_1 as string) ?? null,
      backgroundColor2: (s.background_color_2 as string) ?? null,
      backgroundImage: (s.background_image as never) ?? null,
      fontFamily: (s.font_family as string) ?? null,
      uiSize: (s.ui_size as never) ?? null,
      searchPosition: (s.search_position as never) ?? null,
      wallpaperUrls: (s.wallpaper_urls as string[]) ?? null,
      locale: (s.locale as string) ?? null,
      timezone: (s.timezone as string) ?? null,
      accessibility: (s.accessibility as Record<string, unknown>) ?? {},
      shortcuts: (s.shortcuts as Record<string, unknown>) ?? {},
      updatedAt: ts,
    });
  }
  const putAll = async <T>(
    table: Table<T, string>,
    rows: unknown[],
    map: (r: Record<string, unknown>) => T
  ) => {
    for (const r of rows ?? []) await table.put(map(r as Record<string, unknown>));
  };
  await putAll(db.collections, snap.collections as unknown[], (c) => ({
    id: String(c.id),
    name: String(c.name ?? ''),
    description: (c.description as string) ?? null,
    color: (c.color as string) ?? null,
    background: (c.background as never) ?? null,
    fontFamily: (c.font_family as string) ?? null,
    nameFontFamily: (c.name_font_family as string) ?? null,
    cardFontFamily: (c.card_font_family as string) ?? null,
    titleFontSize: (c.title_font_size as number) ?? null,
    cardFontSize: (c.card_font_size as number) ?? null,
    sortOrder: Number(c.sort_order ?? 0),
    isPinned: Boolean(c.is_pinned),
    archivedAt: (c.archived_at as string) ?? null,
    createdAt: (c.created_at as string) ?? ts,
    updatedAt: ts,
    deletedAt: null,
  }));
  await putAll(db.bookmarks, snap.bookmarks as unknown[], (b) => ({
    id: String(b.id),
    name: String(b.name ?? ''),
    url: String(b.url ?? ''),
    description: (b.description as string) ?? null,
    notes: (b.notes as string) ?? null,
    icon: (b.icon as never) ?? null,
    thumbnail: (b.thumbnail as never) ?? null,
    tags: Array.isArray(b.tags) ? (b.tags as string[]) : [],
    metadata: (b.metadata as Record<string, unknown>) ?? {},
    archivedAt: (b.archived_at as string) ?? null,
    createdAt: (b.created_at as string) ?? ts,
    updatedAt: ts,
    deletedAt: null,
  }));
  await putAll(db.memberships, snap.memberships as unknown[], (m) => ({
    key: membershipKey(String(m.collection_id), String(m.bookmark_id)),
    collectionId: String(m.collection_id),
    bookmarkId: String(m.bookmark_id),
    sortOrder: Number(m.sort_order ?? 0),
    isPinned: Boolean(m.is_pinned),
    createdAt: (m.created_at as string) ?? ts,
    updatedAt: ts,
    deletedAt: null,
  }));
  await putAll(db.widgets, snap.widgets as unknown[], (w) => ({
    id: String(w.id),
    widgetType: (w.widget_type as never) ?? 'notes',
    x: Number(w.x ?? 0),
    y: Number(w.y ?? 0),
    width: Number(w.width ?? 220),
    height: Number(w.height ?? 160),
    sortOrder: Number(w.sort_order ?? 0),
    isLocked: Boolean(w.is_locked),
    layout: (w.layout as Record<string, unknown>) ?? {},
    config: (w.config as Record<string, unknown>) ?? {},
    createdAt: (w.created_at as string) ?? ts,
    updatedAt: ts,
    deletedAt: null,
  }));
  await putAll(db.widgetData, snap.widget_data as unknown[], (d) => ({
    key: widgetDataKey(String(d.widget_id), String(d.data_key)),
    widgetId: String(d.widget_id),
    dataKey: String(d.data_key),
    dataVersion: Number(d.data_version ?? 1),
    data: (d.data as Record<string, unknown>) ?? {},
    updatedAt: ts,
  }));
  await putAll(db.lists, snap.lists as unknown[], (l) => ({
    id: String(l.id),
    name: String(l.name ?? ''),
    description: (l.description as string) ?? null,
    config: (l.config as Record<string, unknown>) ?? {},
    createdAt: (l.created_at as string) ?? ts,
    updatedAt: ts,
    deletedAt: null,
  }));
  await putAll(db.listItems, snap.list_items as unknown[], (i) => ({
    id: String(i.id),
    listId: String(i.list_id),
    bookmarkId: (i.bookmark_id as string) ?? null,
    url: (i.url as string) ?? null,
    title: String(i.title ?? ''),
    description: (i.description as string) ?? null,
    metadata: (i.metadata as Record<string, unknown>) ?? {},
    sortOrder: Number(i.sort_order ?? 0),
    createdAt: (i.created_at as string) ?? ts,
    updatedAt: ts,
    deletedAt: null,
  }));
  await putAll(db.themes, snap.themes as unknown[], (t) => ({
    id: String(t.id),
    name: String(t.name ?? ''),
    themeVersion: Number(t.theme_version ?? 1),
    themeData: (t.theme_data as Record<string, unknown>) ?? {},
    createdAt: (t.created_at as string) ?? ts,
    updatedAt: ts,
    deletedAt: null,
  }));
  await putAll(db.userData, snap.user_data as unknown[], (d) => ({
    key: String(d.data_key),
    dataKey: String(d.data_key),
    dataVersion: Number(d.data_version ?? 1),
    data: d.data ?? {},
    updatedAt: ts,
  }));

  // move cursor to current server head so we only pull future changes
  const head = (await rpc('keeper_pull_changes', {
    p_since_cursor: Number.MAX_SAFE_INTEGER / 2,
  })) as {
    cursor: number;
  };
  await kvSet(SYNC_CURSOR_KEY, head?.cursor ?? 0);
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------
let syncing = false;
export async function syncNow(): Promise<void> {
  if (syncing) return;
  if (!isSupabaseConfigured || !supabase) {
    set({ status: 'disabled' });
    return;
  }
  if (!(await getSyncEnabled())) {
    set({ status: 'disabled' });
    await refreshPending();
    return;
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    set({ status: 'offline' });
    return;
  }
  syncing = true;
  set({ status: 'syncing', lastError: null });
  try {
    await ensureDeviceRegistered();
    const { failed } = await pushMutations();
    await pullChanges();
    await kvSet('lastSyncAt', nowIso());
    set({
      status: failed > 0 ? 'error' : 'idle',
      lastSyncAt: (await kvGet<string>('lastSyncAt')) ?? null,
      lastError: failed > 0 ? `${failed} mutation(s) rejected` : null,
    });
  } catch (e) {
    set({ status: 'error', lastError: e instanceof Error ? e.message : String(e) });
  } finally {
    syncing = false;
    await refreshPending();
  }
}

export async function initSyncEngine(): Promise<void> {
  await refreshPending();
  const cursor = await kvGet<number>(SYNC_CURSOR_KEY);
  set({ cursor: cursor ?? 0 });
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      void (async () => {
        if (await autoSyncAllowed()) void syncNow();
      })();
    });
    window.addEventListener('offline', () => set({ status: 'offline', online: false }));
    window.addEventListener('online', () => set({ online: true }));
  }
  // periodic soft sync
  setInterval(() => {
    void (async () => {
      if (await autoSyncAllowed()) void syncNow();
    })();
  }, 60_000);
}

/** Queue a mutation and optionally trigger sync. */
export async function queueMutation(
  m: Omit<PendingMutation, 'attempts' | 'createdAt' | 'clientTime'> & { clientTime?: string }
) {
  await db.mutations.put({
    ...m,
    mutationId: m.mutationId || uuid(),
    clientTime: m.clientTime ?? nowIso(),
    attempts: 0,
    createdAt: nowIso(),
  });
  await refreshPending();
  if (await autoSyncAllowed()) void syncNow();
}

export { uuid };
