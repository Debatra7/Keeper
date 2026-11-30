import type { Table } from 'dexie';
import { db, kvGet, kvSet, pendingCount, membershipKey, widgetDataKey } from '../local-store/db';
import { supabase, rpc, isSupabaseConfigured } from '../supabase/client';
import {
  APP_VERSION,
  AUTOMATED_SYNC_KEY,
  DEVICE_ID_KEY,
  DEVICE_INSTALL_ID_KEY,
  MUTATION_SEQ_KEY,
  SYNC_CURSOR_KEY,
  SYNC_ENABLED_KEY,
} from '../../shared/constants/config';
import type { EntityType, PendingMutation } from '../../shared/types/domain';
import { nowIso, uuid } from '../../shared/utilities/core';
import { track, trackTelemetry } from '../../features/analytics/service';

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
  lastErrors: string[];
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
  lastErrors: [],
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

// ---- activity feed hook (spec §15) ----
// Local mutations are surfaced to the activity-history feature, which turns
// them into user-visible events. Remote pulls never pass through
// queueMutation, and bulk operations (import/restore/reset) wrap themselves
// in withoutMutationActivity() so they log one summary event instead of N.
export interface MutationActivity {
  entityType: EntityType;
  entityId: string;
  op: string;
}
type MutationActivityListener = (e: MutationActivity) => void;
const mutationActivityListeners = new Set<MutationActivityListener>();
let mutationActivityMute = 0;

export function onMutationActivity(l: MutationActivityListener): () => void {
  mutationActivityListeners.add(l);
  return () => mutationActivityListeners.delete(l);
}
export function muteMutationActivity() {
  mutationActivityMute++;
}
export function unmuteMutationActivity() {
  mutationActivityMute = Math.max(0, mutationActivityMute - 1);
}
export async function withoutMutationActivity<T>(fn: () => Promise<T>): Promise<T> {
  mutationActivityMute++;
  try {
    return await fn();
  } finally {
    unmuteMutationActivity();
  }
}
function emitMutationActivity(e: MutationActivity) {
  if (mutationActivityMute > 0) return;
  for (const l of mutationActivityListeners) l(e);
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
  else set({ status: 'disabled' });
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

export interface DeviceRegistration {
  deviceId: string | null;
  revoked: boolean;
}

// Human-friendly device label derived from the user agent, e.g.
// "Chrome on Windows" — shown in Sync diagnostics and notifications.
export function describeDevice(ua: string = navigator.userAgent): string {
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'Browser';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad|iPod/.test(ua)
        ? 'iOS'
        : /Mac OS/.test(ua)
          ? 'macOS'
          : /CrOS/.test(ua)
            ? 'ChromeOS'
            : /Linux/.test(ua)
              ? 'Linux'
              : 'web';
  return `${browser} on ${os}`;
}

export async function ensureDeviceRegistered(): Promise<DeviceRegistration> {
  const empty: DeviceRegistration = { deviceId: null, revoked: false };
  if (!isSupabaseConfigured || !supabase) return empty;

  // The install id is generated once per browser profile and sent to the
  // server as the device id, so every signed-in install gets its own row and
  // revocation sticks instead of collapsing into a shared label+platform row.
  let installId = await kvGet<string>(DEVICE_INSTALL_ID_KEY);
  if (!installId) installId = (await getDeviceId()) ?? uuid();
  await kvSet(DEVICE_INSTALL_ID_KEY, installId);

  const register = (id: string) =>
    rpc<{ device_id?: string; status?: string }>('keeper_register_device', {
      p_label: describeDevice(),
      p_platform: 'web',
      p_version: APP_VERSION,
      p_device_id: id,
    }) as Promise<{ device_id?: string; status?: string }>;

  try {
    let res: { device_id?: string; status?: string };
    try {
      res = await register(installId);
    } catch (e) {
      // The install id is already bound to a different account's device row
      // (e.g. another user signed in on this browser). Re-key this install.
      if (!String((e as { message?: string })?.message ?? e).includes('device_id_conflict')) {
        throw e;
      }
      installId = uuid();
      await kvSet(DEVICE_INSTALL_ID_KEY, installId);
      res = await register(installId);
    }
    const deviceId = res?.device_id ?? installId;
    await kvSet(DEVICE_ID_KEY, deviceId);
    return { deviceId, revoked: res?.status === 'revoked' };
  } catch {
    return empty;
  }
}

// ---------------------------------------------------------------------------
// Push: drain the pending mutation queue through the idempotent RPC.
// ---------------------------------------------------------------------------
const PUSH_BATCH_SIZE = 500; // server rejects larger arrays

const seqOf = (m: PendingMutation) => m.seq ?? -1;
function compareMutations(a: PendingMutation, b: PendingMutation) {
  const seq = seqOf(a) - seqOf(b);
  if (seq !== 0) return seq;
  const created = Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (created !== 0) return created;
  return a.mutationId.localeCompare(b.mutationId);
}

const emptyToNull = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v);
const asObject = (v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const sanitizeImageRef = (v: unknown) => {
  if (v == null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (o.type === 'url' && typeof o.url === 'string') return { type: 'url', url: o.url };
  if (o.type === 'upload' && typeof o.asset_id === 'string') {
    return { type: 'upload', asset_id: String(o.asset_id) };
  }
  return null;
};
const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]) =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : null;
const clampNum = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : v;

/** Normalize payloads before they hit server-side check constraints. */
function sanitizeMutationData(entityType: EntityType, input: Record<string, unknown>) {
  const d = { ...input };
  const nullable = (...keys: string[]) => {
    for (const k of keys) if (k in d) d[k] = emptyToNull(d[k]);
  };
  switch (entityType) {
    case 'profile':
      nullable('display_name', 'avatar_asset_id');
      break;
    case 'settings':
      nullable(
        'accent_color',
        'background_color_1',
        'background_color_2',
        'font_family',
        'locale',
        'timezone',
        'time_format',
        'date_style'
      );
      if ('background_image' in d) {
        d.background_image = sanitizeImageRef(d.background_image);
        // A JSON null becomes jsonb 'null' via mdata->'background_image' (not
        // SQL NULL) and violates keeper_user_settings_background_image_check.
        // Omitting the key yields SQL NULL — same "cleared" semantics.
        if (d.background_image == null) delete d.background_image;
      }
      if (d.wallpaper_urls != null && !Array.isArray(d.wallpaper_urls)) d.wallpaper_urls = null;
      if (typeof d.accent_color === 'string' && !HEX_COLOR.test(d.accent_color))
        d.accent_color = null;
      if ('background_mode' in d)
        d.background_mode = oneOf(d.background_mode, ['solid', 'gradient', 'image', 'upload']);
      if ('ui_size' in d) d.ui_size = oneOf(d.ui_size, ['small', 'medium', 'large', 'xlarge']);
      if ('time_format' in d) d.time_format = oneOf(d.time_format, ['12', '24'] as const);
      if ('date_style' in d)
        d.date_style = oneOf(d.date_style, ['short', 'medium', 'long', 'full'] as const);
      if ('background_colors' in d) {
        const stops = Array.isArray(d.background_colors)
          ? d.background_colors.filter(
              (c): c is string => typeof c === 'string' && HEX_COLOR.test(c)
            )
          : [];
        d.background_colors = stops.length >= 2 ? stops.slice(0, 7) : null;
      }
      d.settings_version = Math.max(1, Number(d.settings_version) || 1);
      d.accessibility = asObject(d.accessibility);
      d.shortcuts = asObject(d.shortcuts);
      break;
    case 'category':
      nullable('description', 'color', 'font_family', 'name_font_family', 'card_font_family');
      if (typeof d.color === 'string' && !HEX_COLOR.test(d.color)) d.color = null;
      if ('background' in d) d.background = sanitizeImageRef(d.background);
      break;
    case 'bookmark':
      nullable('description', 'notes');
      if ('icon' in d) d.icon = sanitizeImageRef(d.icon);
      if ('thumbnail' in d) d.thumbnail = sanitizeImageRef(d.thumbnail);
      break;
    case 'membership':
      nullable('category_id');
      // Legacy queued mutations may still carry the pre-rename key.
      if (d.category_id == null && 'collection_id' in d) d.category_id = d.collection_id;
      break;
    case 'widget':
      d.layout = asObject(d.layout);
      d.config = asObject(d.config);
      d.x = clampNum(d.x, -100000, 100000);
      d.y = clampNum(d.y, -100000, 100000);
      d.width = clampNum(d.width, 40, 4000);
      d.height = clampNum(d.height, 40, 4000);
      if (typeof d.sort_order === 'number') d.sort_order = Math.trunc(d.sort_order);
      break;
    case 'widget_data':
    case 'user_data':
      nullable('data_key');
      d.data_version = Number(d.data_version ?? 1);
      break;
    case 'list':
      nullable('description');
      d.config = asObject(d.config);
      break;
    case 'list_item':
      nullable('bookmark_id', 'url', 'description');
      d.metadata = asObject(d.metadata);
      break;
    case 'theme':
      d.theme_data = asObject(d.theme_data);
      break;
    case 'asset':
      nullable('storage_path', 'mime_type', 'checksum', 'asset_type');
      d.metadata = asObject(d.metadata);
      break;
  }
  return d;
}

export interface PushResult {
  sent: number;
  failed: number;
  errors: string[];
}

export async function pushMutations(): Promise<PushResult> {
  if (!isSupabaseConfigured || !supabase) return { sent: 0, failed: 0, errors: [] };
  const queued = (await db.mutations.toArray()).sort(compareMutations);
  if (queued.length === 0) return { sent: 0, failed: 0, errors: [] };

  let deviceId = await getDeviceId();
  if (!deviceId) {
    const registration = await ensureDeviceRegistered();
    if (registration.revoked) throw new Error('This device was revoked');
    deviceId = registration.deviceId;
  }
  if (!deviceId) throw new Error('Device registration failed');
  const byId = new Map(queued.map((m) => [m.mutationId, m]));
  const errors: string[] = [];
  let sent = 0;
  let failed = 0;
  const pushStart = Date.now();

  // Send every queued mutation once, in enqueue order, in server-sized chunks.
  // Failed mutations stay queued and are retried on the next sync.
  for (let offset = 0; offset < queued.length; offset += PUSH_BATCH_SIZE) {
    const chunk = queued.slice(offset, offset + PUSH_BATCH_SIZE);
    const payload = chunk.map((m) => ({
      mutation_id: m.mutationId,
      entity_type: m.entityType,
      entity_id: m.entityId,
      op: m.op,
      data: sanitizeMutationData(m.entityType, m.data),
      client_time: m.clientTime,
    }));

    let res: { results: { mutation_id: string; status: string; error: string | null }[] };
    try {
      res = (await rpc('keeper_apply_mutations', {
        p_mutations: payload,
        p_device_id: deviceId,
      })) as typeof res;
    } catch (err) {
      void trackTelemetry('sync_apply_failed', {
        error_code: (err instanceof Error ? err.message : String(err)).slice(0, 100),
        dimensions: { batch_index: offset / PUSH_BATCH_SIZE, batch_size: chunk.length },
      });
      throw err;
    }

    const returned = new Set<string>();
    for (const r of res.results ?? []) {
      returned.add(r.mutation_id);
      const local = r.mutation_id !== 'null' ? byId.get(r.mutation_id) : undefined;
      if (r.status === 'applied' || r.status === 'duplicate') {
        if (local) await db.mutations.delete(local.mutationId);
        sent++;
      } else {
        const message = r.error ?? 'unknown error';
        if (local) {
          await db.mutations.update(local.mutationId, {
            attempts: local.attempts + 1,
            lastError: message,
            lastAttemptAt: nowIso(),
          });
        }
        failed++;
        if (local) {
          errors.push(`${local.entityType} ${local.entityId} (${local.op}): ${message}`);
        }
      }
    }
    // Defensive: if the RPC ever drops results, keep the remainder queued.
    for (const m of chunk) {
      if (!returned.has(m.mutationId) && byId.has(m.mutationId)) {
        failed++;
        errors.push(`${m.entityType} ${m.entityId} (${m.op}): no server result`);
      }
    }
  }

  await refreshPending();
  void trackTelemetry('sync_push', {
    duration_ms: Date.now() - pushStart,
    error_code: failed > 0 ? 'mutations_rejected' : undefined,
    dimensions: { sent, failed, batches: Math.ceil(queued.length / PUSH_BATCH_SIZE) },
  });
  return { sent, failed, errors };
}

// ---------------------------------------------------------------------------
// Pull: apply server change-log entries newer than our cursor.
// ---------------------------------------------------------------------------
function mutationMatchesRemote(
  m: PendingMutation,
  entityType: EntityType,
  entityId: string,
  data: Record<string, unknown>
): boolean {
  if (m.entityType !== entityType || m.entityId !== entityId) return false;
  const remoteKey = String(data.data_key ?? '');
  const localKey = String(m.data.data_key ?? '');
  if ((entityType === 'widget_data' || entityType === 'user_data') && remoteKey && localKey) {
    return remoteKey === localKey;
  }
  if (entityType === 'membership') {
    const remoteCategory = String(data.category_id ?? '');
    const localCategory = String(m.data.category_id ?? '');
    if (remoteCategory && localCategory) return remoteCategory === localCategory;
  }
  return true;
}

async function hasPendingLocal(
  entityType: EntityType,
  entityId: string,
  data: Record<string, unknown> = {}
): Promise<boolean> {
  const pending = await db.mutations.where('entityType').equals(entityType).toArray();
  return pending.some((m) => mutationMatchesRemote(m, entityType, entityId, data));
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
        backgroundColors: Array.isArray(d.background_colors)
          ? (d.background_colors as string[])
          : null,
        backgroundImage: (d.background_image as never) ?? null,
        fontFamily: (d.font_family as string) ?? null,
        uiSize: (d.ui_size as never) ?? null,
        searchPosition: (d.search_position as never) ?? null,
        wallpaperUrls: (d.wallpaper_urls as string[]) ?? null,
        locale: (d.locale as string) ?? null,
        timezone: (d.timezone as string) ?? null,
        timeFormat: oneOf(d.time_format, ['12', '24'] as const),
        dateStyle: oneOf(d.date_style, ['short', 'medium', 'long', 'full'] as const),
        accessibility: (d.accessibility as Record<string, unknown>) ?? {},
        shortcuts: (d.shortcuts as Record<string, unknown>) ?? {},
        updatedAt: ts,
      });
      return;
    }
    case 'category': {
      if (await hasPendingLocal('category', c.entity_id)) return;
      if (deleted) {
        await db.categories.update(c.entity_id, { deletedAt: ts });
      } else {
        await db.categories.put({
          id: c.entity_id,
          name: String(d.name ?? 'Category'),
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
      const categoryId = String(d.category_id ?? '');
      if (!categoryId) return;
      if (await hasPendingLocal('membership', bookmarkId, d)) return;
      const key = membershipKey(categoryId, bookmarkId);
      if (deleted) {
        await db.memberships.delete(key);
      } else {
        await db.memberships.put({
          key,
          categoryId,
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
      if (await hasPendingLocal('widget_data', c.entity_id, d)) return;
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
      if (await hasPendingLocal('user_data', c.entity_id, d)) return;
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
  // loop in case the change log exceeds the per-call batch cap; the cursor is
  // advanced to the last applied change so batches never skip entries.
  for (let i = 0; i < 25; i++) {
    const n = await pullChangesOnce();
    total += n;
    if (n < 5000) break;
  }
  return total;
}

async function pullChangesOnce(): Promise<number> {
  const since = Number((await kvGet<number>(SYNC_CURSOR_KEY)) ?? 0);
  const pullStart = Date.now();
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
  const changes = res.changes ?? [];
  let lastApplied = since;
  for (const c of changes) {
    await applyRemoteChange(c);
    lastApplied = Math.max(lastApplied, Number(c.cursor) || lastApplied);
  }
  // A full batch may be truncated server-side: resume from the last applied
  // cursor. A short batch means we reached the head, so storing the head is safe.
  const nextCursor = changes.length >= 5000 ? lastApplied : (res.cursor ?? lastApplied);
  await kvSet(SYNC_CURSOR_KEY, nextCursor);
  // Only report pulls that did work — idle polls would flood ops telemetry.
  if (changes.length > 0) {
    void trackTelemetry('sync_pull', {
      duration_ms: Date.now() - pullStart,
      dimensions: { changes: changes.length },
    });
  }
  return changes.length;
}

// ---------------------------------------------------------------------------
// Hydration: initial load of server workspace into the local store.
// ---------------------------------------------------------------------------
export async function hydrateFromServer(): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;
  const snap = (await rpc('keeper_workspace_snapshot')) as Record<string, unknown> | null;
  if (!snap) return;
  const ts = nowIso();

  // Never let a server snapshot overwrite entities that still have pending
  // local mutations; those local rows win until the queue drains.
  const pending = await db.mutations.toArray();
  const pendingIds = (t: EntityType) =>
    new Set(pending.filter((m) => m.entityType === t).map((m) => m.entityId));
  const hasPending = (t: EntityType) => pending.some((m) => m.entityType === t);
  const pendingMemberships = new Set(
    pending
      .filter((m) => m.entityType === 'membership')
      .map((m) => membershipKey(String(m.data.category_id ?? ''), m.entityId))
  );
  const pendingWidgetData = new Set(
    pending
      .filter((m) => m.entityType === 'widget_data')
      .map((m) => widgetDataKey(m.entityId, String(m.data.data_key ?? '')))
  );
  const pendingUserData = new Set(
    pending
      .filter((m) => m.entityType === 'user_data')
      .map((m) => String(m.data.data_key ?? m.entityId))
  );

  if (snap.profile && !hasPending('profile')) {
    const p = snap.profile as Record<string, unknown>;
    await db.profile.put({
      key: 'self',
      displayName: (p.display_name as string) ?? null,
      hideEmail: Boolean(p.hide_email),
      avatarAssetId: (p.avatar_asset_id as string) ?? null,
      updatedAt: ts,
    });
  }
  if (snap.settings && !hasPending('settings')) {
    const s = snap.settings as Record<string, unknown>;
    await db.settings.put({
      key: 'self',
      settingsVersion: Number(s.settings_version ?? 1),
      accentColor: (s.accent_color as string) ?? null,
      backgroundMode: (s.background_mode as never) ?? null,
      backgroundColor1: (s.background_color_1 as string) ?? null,
      backgroundColor2: (s.background_color_2 as string) ?? null,
      backgroundColors: Array.isArray(s.background_colors)
        ? (s.background_colors as string[])
        : null,
      backgroundImage: (s.background_image as never) ?? null,
      fontFamily: (s.font_family as string) ?? null,
      uiSize: (s.ui_size as never) ?? null,
      searchPosition: (s.search_position as never) ?? null,
      wallpaperUrls: (s.wallpaper_urls as string[]) ?? null,
      locale: (s.locale as string) ?? null,
      timezone: (s.timezone as string) ?? null,
      timeFormat: oneOf(s.time_format, ['12', '24'] as const),
      dateStyle: oneOf(s.date_style, ['short', 'medium', 'long', 'full'] as const),
      accessibility: (s.accessibility as Record<string, unknown>) ?? {},
      shortcuts: (s.shortcuts as Record<string, unknown>) ?? {},
      updatedAt: ts,
    });
  }

  // Reconcile each table with the snapshot: upsert server rows, drop local
  // rows the server no longer has, and keep anything with a pending mutation.
  const syncTable = async <T extends { id?: string; key?: string }>(
    table: Table<T, string>,
    rows: unknown[],
    map: (r: Record<string, unknown>) => T,
    serverKey: (r: Record<string, unknown>) => string,
    localKey: (row: T) => string,
    pendingKeys?: Set<string>
  ) => {
    const list = (rows ?? []) as Record<string, unknown>[];
    const serverKeys = new Set(list.map(serverKey));
    for (const row of await table.toArray()) {
      const key = localKey(row);
      if (!serverKeys.has(key) && !pendingKeys?.has(key)) await table.delete(key);
    }
    for (const raw of list) {
      if (pendingKeys?.has(serverKey(raw))) continue;
      await table.put(map(raw));
    }
  };

  const categoryRows = (snap.categories ?? []) as Record<string, unknown>[];
  await syncTable(
    db.categories,
    categoryRows,
    (c) => ({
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
    }),
    (c) => String(c.id),
    (row) => row.id!,
    pendingIds('category')
  );
  const bookmarkRows = (snap.bookmarks ?? []) as Record<string, unknown>[];
  await syncTable(
    db.bookmarks,
    bookmarkRows,
    (b) => ({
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
    }),
    (b) => String(b.id),
    (row) => row.id!,
    pendingIds('bookmark')
  );
  const membershipRows = (snap.memberships ?? []) as Record<string, unknown>[];
  await syncTable(
    db.memberships,
    membershipRows,
    (m) => ({
      key: membershipKey(String(m.category_id), String(m.bookmark_id)),
      categoryId: String(m.category_id),
      bookmarkId: String(m.bookmark_id),
      sortOrder: Number(m.sort_order ?? 0),
      isPinned: Boolean(m.is_pinned),
      createdAt: (m.created_at as string) ?? ts,
      updatedAt: ts,
      deletedAt: null,
    }),
    (m) => membershipKey(String(m.category_id), String(m.bookmark_id)),
    (row) => row.key!,
    pendingMemberships
  );
  const widgetRows = (snap.widgets ?? []) as Record<string, unknown>[];
  await syncTable(
    db.widgets,
    widgetRows,
    (w) => ({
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
    }),
    (w) => String(w.id),
    (row) => row.id!,
    pendingIds('widget')
  );
  const widgetDataRows = (snap.widget_data ?? []) as Record<string, unknown>[];
  await syncTable(
    db.widgetData,
    widgetDataRows,
    (d) => ({
      key: widgetDataKey(String(d.widget_id), String(d.data_key)),
      widgetId: String(d.widget_id),
      dataKey: String(d.data_key),
      dataVersion: Number(d.data_version ?? 1),
      data: (d.data as Record<string, unknown>) ?? {},
      updatedAt: ts,
    }),
    (d) => widgetDataKey(String(d.widget_id), String(d.data_key)),
    (row) => row.key!,
    pendingWidgetData
  );
  const listRows = (snap.lists ?? []) as Record<string, unknown>[];
  await syncTable(
    db.lists,
    listRows,
    (l) => ({
      id: String(l.id),
      name: String(l.name ?? ''),
      description: (l.description as string) ?? null,
      config: (l.config as Record<string, unknown>) ?? {},
      createdAt: (l.created_at as string) ?? ts,
      updatedAt: ts,
      deletedAt: null,
    }),
    (l) => String(l.id),
    (row) => row.id!,
    pendingIds('list')
  );
  const listItemRows = (snap.list_items ?? []) as Record<string, unknown>[];
  await syncTable(
    db.listItems,
    listItemRows,
    (i) => ({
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
    }),
    (i) => String(i.id),
    (row) => row.id!,
    pendingIds('list_item')
  );
  const themeRows = (snap.themes ?? []) as Record<string, unknown>[];
  await syncTable(
    db.themes,
    themeRows,
    (t) => ({
      id: String(t.id),
      name: String(t.name ?? ''),
      themeVersion: Number(t.theme_version ?? 1),
      themeData: (t.theme_data as Record<string, unknown>) ?? {},
      createdAt: (t.created_at as string) ?? ts,
      updatedAt: ts,
      deletedAt: null,
    }),
    (t) => String(t.id),
    (row) => row.id!,
    pendingIds('theme')
  );
  const userDataRows = (snap.user_data ?? []) as Record<string, unknown>[];
  await syncTable(
    db.userData,
    userDataRows,
    (d) => ({
      key: String(d.data_key),
      dataKey: String(d.data_key),
      dataVersion: Number(d.data_version ?? 1),
      data: d.data ?? {},
      updatedAt: ts,
    }),
    (d) => String(d.data_key),
    (row) => row.key,
    pendingUserData
  );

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
  set({ status: 'syncing', lastError: null, lastErrors: [] });
  try {
    const registration = await ensureDeviceRegistered();
    if (registration.revoked) {
      set({
        status: 'error',
        lastError:
          'This device was revoked. Restore it in Settings → Data → Sync diagnostics to resume syncing.',
      });
      return;
    }
    if (!registration.deviceId) {
      set({
        status: 'error',
        lastError: 'Device registration failed. Check your connection and try again.',
      });
      return;
    }
    const { sent, failed, errors } = await pushMutations();
    const pulled = await pullChanges();
    await kvSet('lastSyncAt', nowIso());
    // Only count cycles that moved data — idle 60s polls aren't product events.
    if (failed === 0 && sent + pulled > 0) {
      void track('sync_completed', { sent, pulled });
    }
    set({
      status: failed > 0 ? 'error' : 'idle',
      lastSyncAt: (await kvGet<string>('lastSyncAt')) ?? null,
      lastError: failed > 0 ? `${failed} mutation(s) rejected` : null,
      lastErrors: errors.slice(0, 20),
    });
  } catch (e) {
    set({
      status: 'error',
      lastError: e instanceof Error ? e.message : String(e),
      lastErrors: [],
    });
  } finally {
    syncing = false;
    await refreshPending();
  }
}

export async function initSyncEngine(): Promise<void> {
  await refreshPending();
  // Repair the enqueue-order counter if it was lost or predates `seq`.
  const maxSeq = Math.max(0, ...(await db.mutations.toArray()).map((m) => m.seq ?? 0));
  if (((await kvGet<number>(MUTATION_SEQ_KEY)) ?? 0) < maxSeq) {
    await kvSet(MUTATION_SEQ_KEY, maxSeq);
  }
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
  m: Omit<PendingMutation, 'attempts' | 'createdAt' | 'clientTime' | 'seq'> & {
    clientTime?: string;
    seq?: number;
  }
) {
  let seq = (await kvGet<number>(MUTATION_SEQ_KEY)) ?? 0;
  if (seq === 0) {
    seq = Math.max(0, ...(await db.mutations.toArray()).map((row) => row.seq ?? 0));
  }
  const nextSeq = seq + 1;
  await kvSet(MUTATION_SEQ_KEY, nextSeq);
  await db.mutations.put({
    ...m,
    mutationId: m.mutationId || uuid(),
    data: sanitizeMutationData(m.entityType, m.data),
    clientTime: m.clientTime ?? nowIso(),
    seq: nextSeq,
    attempts: 0,
    createdAt: nowIso(),
  });
  await refreshPending();
  emitMutationActivity({ entityType: m.entityType, entityId: m.entityId, op: m.op });
  if (await autoSyncAllowed()) void syncNow();
}

export { uuid };
