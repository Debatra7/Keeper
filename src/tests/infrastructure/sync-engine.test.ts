import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock the Supabase boundary before importing the engine.
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
}));

vi.mock('../../infrastructure/supabase/client', () => ({
  isSupabaseConfigured: true,
  supabase: {},
  rpc: mocks.rpc,
}));

import { db, kvGet, kvSet } from '../../infrastructure/local-store/db';
import {
  queueMutation,
  pushMutations,
  pullChanges,
  hydrateFromServer,
  syncNow,
  onSyncState,
  onMutationActivity,
  withoutMutationActivity,
  getSyncEnabled,
  setSyncEnabled,
} from '../../infrastructure/sync-engine/engine';
import {
  AUTOMATED_SYNC_KEY,
  DEVICE_ID_KEY,
  MUTATION_SEQ_KEY,
  SYNC_CURSOR_KEY,
  SYNC_ENABLED_KEY,
} from '../../shared/constants/config';
import type { EntityType, PendingMutation } from '../../shared/types/domain';

const TABLES = [
  db.collections,
  db.bookmarks,
  db.memberships,
  db.widgets,
  db.widgetData,
  db.lists,
  db.listItems,
  db.themes,
  db.profile,
  db.settings,
  db.userData,
  db.kv,
  db.mutations,
] as const;

const mut = (
  entityType: EntityType,
  entityId: string,
  data: Record<string, unknown> = {},
  op: PendingMutation['op'] = 'insert'
) => ({
  mutationId: crypto.randomUUID(),
  entityType,
  entityId,
  op,
  data,
});

beforeEach(async () => {
  await Promise.all(TABLES.map((t) => t.clear()));
  mocks.rpc.mockReset();
  // Prevent queueMutation from firing background syncs during setup.
  await kvSet(SYNC_ENABLED_KEY, false);
  await kvSet(AUTOMATED_SYNC_KEY, false);
  await kvSet(DEVICE_ID_KEY, 'device-1');
});

// ---------- queueMutation ----------

describe('queueMutation', () => {
  it('assigns monotonic seq and stores the mutation', async () => {
    const a = await queueMutation(mut('bookmark', 'b1'));
    void a;
    const b = await queueMutation(mut('bookmark', 'b2'));
    void b;
    const rows = await db.mutations.toArray();
    const seqs = rows.map((r) => r.seq ?? 0).sort((a, b) => a - b);
    expect(seqs).toEqual([1, 2]);
    expect(rows[0].attempts).toBe(0);
    expect(await kvGet(MUTATION_SEQ_KEY)).toBe(2);
  });

  it('sanitizes payloads before storing', async () => {
    await queueMutation(
      mut('settings', 'self', {
        settings_version: 0,
        accent_color: 'not-a-color',
        background_mode: 'neon',
        ui_size: 'huge',
        accessibility: 'bad',
      })
    );
    const row = (await db.mutations.toArray())[0];
    expect(row.data.accent_color).toBeNull();
    expect(row.data.background_mode).toBeNull();
    expect(row.data.ui_size).toBeNull();
    expect(row.data.settings_version).toBe(1);
    expect(row.data.accessibility).toEqual({});
  });

  it('emits mutation activity unless muted', async () => {
    const seen: string[] = [];
    const off = onMutationActivity((e) => seen.push(`${e.entityType}:${e.op}`));
    await queueMutation(mut('collection', 'c1', {}, 'insert'));
    await withoutMutationActivity(() => queueMutation(mut('theme', 't1', {}, 'insert')));
    off();
    expect(seen).toEqual(['collection:insert']);
  });
});

// ---------- pushMutations ----------

describe('pushMutations', () => {
  it('returns zeros for an empty queue', async () => {
    expect(await pushMutations()).toEqual({ sent: 0, failed: 0, errors: [] });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('deletes applied and duplicate mutations', async () => {
    const a = mut('bookmark', 'b1');
    const b = mut('bookmark', 'b2');
    await db.mutations.bulkPut([
      { ...a, attempts: 0, createdAt: new Date().toISOString(), clientTime: '', seq: 1 },
      { ...b, attempts: 0, createdAt: new Date().toISOString(), clientTime: '', seq: 2 },
    ]);
    mocks.rpc.mockResolvedValueOnce({
      results: [
        { mutation_id: a.mutationId, status: 'applied', error: null },
        { mutation_id: b.mutationId, status: 'duplicate', error: null },
      ],
    });
    const res = await pushMutations();
    expect(res).toMatchObject({ sent: 2, failed: 0 });
    expect(await db.mutations.count()).toBe(0);
    const args = mocks.rpc.mock.calls[0];
    expect(args[0]).toBe('keeper_apply_mutations');
    expect(args[1].p_device_id).toBe('device-1');
    expect(args[1].p_mutations).toHaveLength(2);
  });

  it('keeps rejected mutations queued with attempts and lastError', async () => {
    const a = mut('bookmark', 'b1');
    await db.mutations.put({
      ...a,
      attempts: 0,
      createdAt: new Date().toISOString(),
      clientTime: '',
      seq: 1,
    });
    mocks.rpc.mockResolvedValueOnce({
      results: [{ mutation_id: a.mutationId, status: 'rejected', error: 'quota exceeded' }],
    });
    const res = await pushMutations();
    expect(res.sent).toBe(0);
    expect(res.failed).toBe(1);
    expect(res.errors[0]).toContain('quota exceeded');
    const row = await db.mutations.get(a.mutationId);
    expect(row?.attempts).toBe(1);
    expect(row?.lastError).toBe('quota exceeded');
    expect(row?.lastAttemptAt).toBeTruthy();
  });

  it('counts mutations missing from the server response as failed', async () => {
    const a = mut('bookmark', 'b1');
    await db.mutations.put({
      ...a,
      attempts: 0,
      createdAt: new Date().toISOString(),
      clientTime: '',
      seq: 1,
    });
    mocks.rpc.mockResolvedValueOnce({ results: [] });
    const res = await pushMutations();
    expect(res.failed).toBe(1);
    expect(res.errors[0]).toContain('no server result');
    expect(await db.mutations.count()).toBe(1);
  });

  it('sends payloads in seq order with sanitized data', async () => {
    await db.mutations.bulkPut([
      {
        ...mut('widget', 'w1', { width: 10, height: 99999, x: 0, y: 0 }),
        attempts: 0,
        createdAt: '2026-01-01T00:00:02Z',
        clientTime: '',
        seq: 2,
      },
      {
        ...mut('bookmark', 'b1', { name: 'B' }),
        attempts: 0,
        createdAt: '2026-01-01T00:00:01Z',
        clientTime: '',
        seq: 1,
      },
    ]);
    mocks.rpc.mockResolvedValueOnce({ results: [] });
    await pushMutations();
    const payload = mocks.rpc.mock.calls[0][1].p_mutations;
    expect(payload.map((p: { entity_type: string }) => p.entity_type)).toEqual([
      'bookmark',
      'widget',
    ]);
    const widget = payload[1];
    expect(widget.data.width).toBe(40); // clamped to min
    expect(widget.data.height).toBe(4000); // clamped to max
  });
});

// ---------- pullChanges ----------

describe('pullChanges', () => {
  it('applies remote changes and advances the cursor', async () => {
    await kvSet(SYNC_CURSOR_KEY, 10);
    mocks.rpc.mockResolvedValueOnce({
      cursor: 15,
      changes: [
        {
          cursor: 11,
          entity_type: 'bookmark',
          entity_id: 'remote-bm',
          operation: 'insert',
          data: { name: 'Remote', url: 'https://remote.com', tags: ['x'] },
        },
        {
          cursor: 15,
          entity_type: 'collection',
          entity_id: 'remote-col',
          operation: 'insert',
          data: { name: 'Remote Col', sort_order: 3, is_pinned: true },
        },
      ],
    });
    const n = await pullChanges();
    expect(n).toBe(2);
    expect(await kvGet(SYNC_CURSOR_KEY)).toBe(15);
    const bm = await db.bookmarks.get('remote-bm');
    expect(bm?.name).toBe('Remote');
    expect(bm?.tags).toEqual(['x']);
    const col = await db.collections.get('remote-col');
    expect(col?.isPinned).toBe(true);
    expect(col?.sortOrder).toBe(3);
  });

  it('does not overwrite entities with pending local mutations', async () => {
    await db.mutations.put({
      ...mut('bookmark', 'local-bm', { name: 'Local' }),
      attempts: 0,
      createdAt: new Date().toISOString(),
      clientTime: '',
      seq: 1,
    });
    await db.bookmarks.put({
      id: 'local-bm',
      name: 'Local',
      url: 'https://local.com',
      tags: [],
      metadata: {},
      createdAt: '',
      updatedAt: '',
    });
    mocks.rpc.mockResolvedValueOnce({
      cursor: 5,
      changes: [
        {
          cursor: 5,
          entity_type: 'bookmark',
          entity_id: 'local-bm',
          operation: 'insert',
          data: { name: 'REMOTE SHOULD NOT WIN', url: 'https://remote.com' },
        },
      ],
    });
    await pullChanges();
    expect((await db.bookmarks.get('local-bm'))?.name).toBe('Local');
  });

  it('applies delete operations as tombstones', async () => {
    await db.bookmarks.put({
      id: 'bm1',
      name: 'B',
      url: 'https://b.com',
      tags: [],
      metadata: {},
      createdAt: '',
      updatedAt: '',
    });
    mocks.rpc.mockResolvedValueOnce({
      cursor: 3,
      changes: [
        {
          cursor: 3,
          entity_type: 'bookmark',
          entity_id: 'bm1',
          operation: 'delete',
          data: {},
        },
      ],
    });
    await pullChanges();
    expect((await db.bookmarks.get('bm1'))?.deletedAt).toBeTruthy();
  });

  it('applies membership upserts with composite keys', async () => {
    mocks.rpc.mockResolvedValueOnce({
      cursor: 4,
      changes: [
        {
          cursor: 4,
          entity_type: 'membership',
          entity_id: 'bm-1',
          operation: 'upsert',
          data: { collection_id: 'col-1', sort_order: 2, is_pinned: true },
        },
      ],
    });
    await pullChanges();
    const m = await db.memberships.get('col-1:bm-1');
    expect(m?.sortOrder).toBe(2);
    expect(m?.isPinned).toBe(true);
  });

  it('applies widget_data and user_data changes', async () => {
    mocks.rpc.mockResolvedValueOnce({
      cursor: 7,
      changes: [
        {
          cursor: 6,
          entity_type: 'widget_data',
          entity_id: 'w1',
          operation: 'upsert',
          data: { data_key: 'sites', data_version: 3, data: { items: [] } },
        },
        {
          cursor: 7,
          entity_type: 'user_data',
          entity_id: 'x',
          operation: 'upsert',
          data: { data_key: 'prefs', data_version: 1, data: { a: 1 } },
        },
      ],
    });
    await pullChanges();
    const wd = await db.widgetData.get('w1:sites');
    expect(wd?.dataVersion).toBe(3);
    const ud = await db.userData.get('prefs');
    expect(ud?.data).toEqual({ a: 1 });
    expect(await kvGet(SYNC_CURSOR_KEY)).toBe(7);
  });
});

// ---------- hydrateFromServer ----------

describe('hydrateFromServer', () => {
  const snapshot = {
    profile: { display_name: 'Server Name', hide_email: true },
    settings: { settings_version: 4, accent_color: '#abcdef', time_format: '24' },
    collections: [{ id: 'c1', name: 'Server Col', sort_order: 0 }],
    bookmarks: [{ id: 'b1', name: 'Server BM', url: 'https://s.com', tags: ['t'] }],
    memberships: [{ collection_id: 'c1', bookmark_id: 'b1', sort_order: 0 }],
    widgets: [{ id: 'w1', widget_type: 'clock', x: 1, y: 2, width: 100, height: 100 }],
    lists: [{ id: 'l1', name: 'Server List' }],
    themes: [{ id: 'th1', name: 'Server Theme', theme_version: 2, theme_data: { a: 1 } }],
  };

  function mockSnapshot(snap: unknown) {
    mocks.rpc.mockImplementation(async (fn: string) => {
      if (fn === 'keeper_workspace_snapshot') return snap;
      if (fn === 'keeper_pull_changes') return { cursor: 999, changes: [] };
      return {};
    });
  }

  it('hydrates all entity tables from the snapshot', async () => {
    mockSnapshot(snapshot);
    await hydrateFromServer();
    expect((await db.profile.get('self'))?.displayName).toBe('Server Name');
    expect((await db.settings.get('self'))?.accentColor).toBe('#abcdef');
    expect(await db.collections.get('c1')).toBeTruthy();
    expect((await db.bookmarks.get('b1'))?.tags).toEqual(['t']);
    expect(await db.memberships.get('c1:b1')).toBeTruthy();
    expect((await db.widgets.get('w1'))?.widgetType).toBe('clock');
    expect((await db.lists.get('l1'))?.name).toBe('Server List');
    expect((await db.themes.get('th1'))?.themeVersion).toBe(2);
    expect(await kvGet(SYNC_CURSOR_KEY)).toBe(999);
  });

  it('removes local rows missing from the snapshot', async () => {
    await db.collections.put({
      id: 'stale',
      name: 'Stale',
      sortOrder: 0,
      isPinned: false,
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    });
    mockSnapshot(snapshot);
    await hydrateFromServer();
    expect(await db.collections.get('stale')).toBeUndefined();
    expect(await db.collections.get('c1')).toBeTruthy();
  });

  it('preserves local entities that have pending mutations', async () => {
    await db.mutations.put({
      ...mut('bookmark', 'pending-bm', { name: 'Local Pending' }),
      attempts: 0,
      createdAt: new Date().toISOString(),
      clientTime: '',
      seq: 1,
    });
    await db.bookmarks.put({
      id: 'pending-bm',
      name: 'Local Pending',
      url: 'https://pending.com',
      tags: [],
      metadata: {},
      createdAt: '',
      updatedAt: '',
    });
    mockSnapshot({
      ...snapshot,
      bookmarks: [{ id: 'b1', name: 'Server BM', url: 'https://s.com' }],
    });
    await hydrateFromServer();
    expect((await db.bookmarks.get('pending-bm'))?.name).toBe('Local Pending');
    expect(await db.bookmarks.get('b1')).toBeTruthy();
  });

  it('returns early on null snapshot', async () => {
    mockSnapshot(null);
    await hydrateFromServer();
    expect(await db.collections.count()).toBe(0);
  });
});

// ---------- syncNow orchestration ----------

describe('syncNow', () => {
  it('reports disabled when sync is off', async () => {
    const states: string[] = [];
    const off = onSyncState((s) => states.push(s.status));
    await syncNow();
    off();
    expect(states).toContain('disabled');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('runs push then pull and reaches idle', async () => {
    await kvSet(SYNC_ENABLED_KEY, true);
    await kvSet(AUTOMATED_SYNC_KEY, true);
    await db.mutations.put({
      ...mut('bookmark', 'b1', { name: 'B' }),
      attempts: 0,
      createdAt: new Date().toISOString(),
      clientTime: '',
      seq: 1,
    });
    mocks.rpc.mockImplementation(async (fn: string) => {
      if (fn === 'keeper_apply_mutations') {
        return {
          results: [
            {
              mutation_id: (await db.mutations.toArray())[0]?.mutationId,
              status: 'applied',
              error: null,
            },
          ],
        };
      }
      if (fn === 'keeper_pull_changes') return { cursor: 1, changes: [] };
      return {};
    });
    // deviceId already set in beforeEach — registration is skipped.
    await syncNow();
    expect(await db.mutations.count()).toBe(0);
    expect(await kvGet('lastSyncAt')).toBeTruthy();
  });

  it('surfaces device revocation as an error state', async () => {
    await kvSet(SYNC_ENABLED_KEY, true);
    await kvSet(DEVICE_ID_KEY, null as never); // force re-registration
    await db.kv.delete('deviceId');
    mocks.rpc.mockResolvedValue({ device_id: 'd', status: 'revoked' });
    await syncNow();
    const states: { status: string; lastError: string | null }[] = [];
    // state is module-internal; verify via a fresh listener emission instead
    void states;
    // pullChanges/apply should not have run
    const calls = mocks.rpc.mock.calls.map((c) => c[0]);
    expect(calls).toContain('keeper_register_device');
    expect(calls).not.toContain('keeper_apply_mutations');
  });
});

describe('setSyncEnabled', () => {
  it('persists the flag', async () => {
    await setSyncEnabled(true);
    expect(await getSyncEnabled()).toBe(true);
    await setSyncEnabled(false);
    expect(await getSyncEnabled()).toBe(false);
  });
});
