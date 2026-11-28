import { describe, it, expect, beforeEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  supabaseRpc: vi.fn(),
}));

vi.mock('../../infrastructure/supabase/client', () => ({
  isSupabaseConfigured: true,
  supabase: {
    rpc: mocks.supabaseRpc,
    from: mocks.from,
    auth: { getUser: async () => ({ data: { user: null } }) },
  },
  rpc: mocks.rpc,
}));

import { db, kvGet, kvSet } from '../../infrastructure/local-store/db';
import {
  createCheckpoint,
  deleteCheckpoint,
  listCheckpoints,
  fetchCheckpointSnapshot,
  restoreCheckpoint,
  getCheckpointSchedule,
  saveCheckpointSchedule,
  computeNextRun,
  runDueCheckpoint,
  DEFAULT_SCHEDULE,
} from '../../features/checkpoints/service';
import { AUTOMATED_SYNC_KEY, DEVICE_ID_KEY, SYNC_ENABLED_KEY } from '../../shared/constants/config';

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
  db.checkpoints,
] as const;

beforeEach(async () => {
  await Promise.all(TABLES.map((t) => t.clear()));
  mocks.rpc.mockReset();
  mocks.from.mockReset();
  mocks.supabaseRpc.mockReset();
  await kvSet(SYNC_ENABLED_KEY, false);
  await kvSet(AUTOMATED_SYNC_KEY, false);
  await kvSet(DEVICE_ID_KEY, 'dev-1');
});

describe('createCheckpoint / listCheckpoints / deleteCheckpoint', () => {
  it('creates a checkpoint via RPC and caches metadata locally', async () => {
    mocks.rpc.mockResolvedValueOnce({ checkpoint_id: 'cp-1', retained: 3 });
    const meta = await createCheckpoint('manual');
    expect(meta.id).toBe('cp-1');
    expect(meta.type).toBe('manual');
    expect(await db.checkpoints.get('cp-1')).toBeTruthy();
    expect(mocks.rpc).toHaveBeenCalledWith('keeper_create_checkpoint', {
      p_type: 'manual',
    });
  });

  it('listCheckpoints prefers server rows and caches them', async () => {
    mocks.rpc.mockResolvedValueOnce({
      checkpoint_id: 'cp-x',
      retained: 1,
    });
    await createCheckpoint('automatic');
    mocks.rpc.mockResolvedValueOnce([
      { id: 'srv-1', type: 'manual', version: 1, created_at: '2026-01-01T00:00:00Z' },
    ]);
    const list = await listCheckpoints();
    expect(list.map((c) => c.id)).toEqual(['srv-1']);
    expect(await db.checkpoints.get('srv-1')).toBeTruthy();
  });

  it('deleteCheckpoint removes local meta when RPC succeeds', async () => {
    await db.checkpoints.put({ id: 'cp-1', type: 'manual', version: 1, createdAt: '' });
    mocks.rpc.mockResolvedValueOnce(true);
    expect(await deleteCheckpoint('cp-1')).toBe(true);
    expect(await db.checkpoints.get('cp-1')).toBeUndefined();
  });

  it('deleteCheckpoint falls back to RLS delete when RPC fails', async () => {
    await db.checkpoints.put({ id: 'cp-2', type: 'manual', version: 1, createdAt: '' });
    mocks.rpc.mockRejectedValueOnce(new Error('rpc missing'));
    const eqMock = vi.fn().mockResolvedValue({ error: null });
    const deleteMock = vi.fn(() => ({ eq: eqMock }));
    mocks.from.mockReturnValue({ delete: deleteMock });
    expect(await deleteCheckpoint('cp-2')).toBe(true);
    expect(mocks.from).toHaveBeenCalledWith('keeper_checkpoints');
    expect(await db.checkpoints.get('cp-2')).toBeUndefined();
  });

  it('fetchCheckpointSnapshot reads the snapshot column', async () => {
    const single = vi
      .fn()
      .mockResolvedValue({ data: { snapshot: { bookmarks: [] } }, error: null });
    const eq = vi.fn(() => ({ single }));
    const select = vi.fn(() => ({ eq }));
    mocks.from.mockReturnValue({ select });
    const snap = await fetchCheckpointSnapshot('cp-9');
    expect(snap).toEqual({ bookmarks: [] });
    expect(mocks.from).toHaveBeenCalledWith('keeper_checkpoints');
  });
});

describe('checkpoint schedule', () => {
  it('returns defaults when unset', async () => {
    expect(await getCheckpointSchedule()).toEqual(DEFAULT_SCHEDULE);
  });

  it('clamps intervalHours and computes nextRunAt', async () => {
    const s = await saveCheckpointSchedule({
      enabled: true,
      frequency: 'custom',
      intervalHours: 999,
    });
    expect(s.intervalHours).toBe(24 * 30);
    expect(s.nextRunAt).toBeTruthy();
  });

  it('computeNextRun: disabled -> null, daily -> next time-of-day', () => {
    expect(computeNextRun({ ...DEFAULT_SCHEDULE, enabled: false })).toBeNull();
    const from = new Date('2026-01-01T08:00:00');
    const daily = computeNextRun(
      { ...DEFAULT_SCHEDULE, enabled: true, frequency: 'daily', time: '09:00' },
      from
    );
    expect(daily?.getHours()).toBe(9);
    expect(daily?.getDate()).toBe(1); // later today
    const past = computeNextRun(
      { ...DEFAULT_SCHEDULE, enabled: true, frequency: 'daily', time: '07:00' },
      from
    );
    expect(past?.getDate()).toBe(2); // tomorrow
  });

  it('computeNextRun weekly anchors ~7 days out', () => {
    const from = new Date('2026-01-01T00:00:00');
    const next = computeNextRun(
      {
        ...DEFAULT_SCHEDULE,
        enabled: true,
        frequency: 'weekly',
        time: '09:00',
        lastRunAt: '2026-01-01T09:00:00',
      },
      from
    );
    expect(next).not.toBeNull();
    expect(next!.getTime() - new Date('2026-01-01T09:00:00').getTime()).toBeGreaterThanOrEqual(
      6 * 86400_000
    );
  });
});

describe('runDueCheckpoint', () => {
  it('does nothing when disabled or not due', async () => {
    expect(await runDueCheckpoint()).toBe(false);
    await saveCheckpointSchedule({ enabled: true, frequency: 'custom', intervalHours: 24 });
    // nextRunAt is ~24h out -> not due
    expect(await runDueCheckpoint()).toBe(false);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('creates an automatic checkpoint when due and reschedules', async () => {
    const past = new Date(Date.now() - 1000).toISOString();
    await kvSet('checkpointSchedule', {
      ...DEFAULT_SCHEDULE,
      enabled: true,
      frequency: 'custom',
      intervalHours: 1,
      lastRunAt: past,
      nextRunAt: past,
    });
    mocks.rpc.mockResolvedValue({ checkpoint_id: 'cp-auto', retained: 10 });
    expect(await runDueCheckpoint()).toBe(true);
    expect(mocks.rpc).toHaveBeenCalledWith('keeper_create_checkpoint', {
      p_type: 'automatic',
    });
    const s = await getCheckpointSchedule();
    expect(s.lastRunAt).toBeTruthy();
    expect(new Date(s.nextRunAt!).getTime()).toBeGreaterThan(Date.now());
  });
});

describe('restoreCheckpoint', () => {
  it('replays snapshot, tombstones post-checkpoint entities, sets recovery point', async () => {
    // pre_restore checkpoint creation
    mocks.rpc.mockImplementation(async (fn: string) => {
      if (fn === 'keeper_create_checkpoint') return { checkpoint_id: 'cp-pre', retained: 9 };
      return {};
    });
    // checkpoint snapshot fetch
    mocks.from.mockImplementation((table: string) => {
      if (table !== 'keeper_checkpoints') throw new Error('unexpected table ' + table);
      return {
        select: () => ({
          eq: () => ({
            single: async () => ({
              data: {
                snapshot: {
                  collections: [{ id: 'c1', name: 'Restored', sort_order: 0 }],
                  bookmarks: [{ id: 'b1', name: 'BM', url: 'https://bm.com' }],
                  memberships: [{ collection_id: 'c1', bookmark_id: 'b1' }],
                },
              },
              error: null,
            }),
          }),
        }),
      };
    });
    // current server snapshot (has an extra entity created after the checkpoint)
    mocks.supabaseRpc.mockResolvedValue({
      data: {
        collections: [
          { id: 'c1', name: 'Restored' },
          { id: 'c-new', name: 'Newer' },
        ],
        bookmarks: [{ id: 'b1', name: 'BM', url: 'https://bm.com' }],
      },
      error: null,
    });

    await db.collections.put({
      id: 'junk',
      name: 'Junk',
      sortOrder: 0,
      isPinned: false,
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    });

    await restoreCheckpoint('cp-old');

    // local tables rebuilt from snapshot
    expect((await db.collections.get('c1'))?.name).toBe('Restored');
    expect(await db.bookmarks.get('b1')).toBeTruthy();
    expect(await db.memberships.get('c1:b1')).toBeTruthy();
    expect(await db.collections.get('junk')).toBeUndefined();
    // pre_restore recovery point was created first
    expect(mocks.rpc).toHaveBeenCalledWith('keeper_create_checkpoint', {
      p_type: 'pre_restore',
    });
    // tombstone queued for the post-checkpoint collection
    const dels = (await db.mutations.toArray()).filter(
      (m) => m.entityType === 'collection' && m.op === 'delete'
    );
    expect(dels.some((m) => m.entityId === 'c-new')).toBe(true);
    expect(await kvGet('restoreCompletedAt')).toBeTruthy();
  });
});
