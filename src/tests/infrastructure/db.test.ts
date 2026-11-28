import { describe, it, expect, beforeEach } from 'vitest';
import {
  db,
  kvGet,
  kvSet,
  kvDelete,
  enqueueMutation,
  pendingCount,
  clearPendingForEntities,
  membershipKey,
  widgetDataKey,
} from '../../infrastructure/local-store/db';
import type { EntityType } from '../../shared/types/domain';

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
  db.conflicts,
  db.devices,
  db.checkpoints,
] as const;

beforeEach(async () => {
  await Promise.all(TABLES.map((t) => t.clear()));
});

describe('kv helpers', () => {
  it('set/get/delete round-trips values', async () => {
    expect(await kvGet('missing')).toBeUndefined();
    await kvSet('k', { nested: [1, 2] });
    expect(await kvGet('k')).toEqual({ nested: [1, 2] });
    await kvSet('k', 'overwrite');
    expect(await kvGet('k')).toBe('overwrite');
    await kvDelete('k');
    expect(await kvGet('k')).toBeUndefined();
  });
});

describe('mutation queue', () => {
  const mutation = (
    entityType: EntityType,
    entityId: string,
    op: 'insert' | 'delete' = 'insert'
  ) => ({
    mutationId: crypto.randomUUID(),
    entityType,
    entityId,
    op,
    data: {},
  });

  it('enqueueMutation applies defaults', async () => {
    const m = mutation('bookmark', 'b1');
    await enqueueMutation(m);
    const row = await db.mutations.get(m.mutationId);
    expect(row?.attempts).toBe(0);
    expect(row?.createdAt).toBeTruthy();
    expect(row?.clientTime).toBeTruthy();
    expect(await pendingCount()).toBe(1);
  });

  it('preserves explicit seq and clientTime', async () => {
    const m = { ...mutation('bookmark', 'b2'), seq: 42, clientTime: '2020-01-01T00:00:00Z' };
    await enqueueMutation(m);
    const row = await db.mutations.get(m.mutationId);
    expect(row?.seq).toBe(42);
    expect(row?.clientTime).toBe('2020-01-01T00:00:00Z');
  });

  it('clearPendingForEntities removes only matching rows', async () => {
    const a = mutation('bookmark', 'x1');
    const b = mutation('bookmark', 'x2');
    const c = mutation('collection', 'x1');
    await enqueueMutation(a);
    await enqueueMutation(b);
    await enqueueMutation(c);
    await clearPendingForEntities('bookmark', ['x1']);
    expect(await db.mutations.get(a.mutationId)).toBeUndefined();
    expect(await db.mutations.get(b.mutationId)).toBeTruthy();
    expect(await db.mutations.get(c.mutationId)).toBeTruthy();
    expect(await pendingCount()).toBe(2);
  });
});

describe('composite keys', () => {
  it('membershipKey and widgetDataKey are deterministic', () => {
    expect(membershipKey('c1', 'b1')).toBe('c1:b1');
    expect(widgetDataKey('w1', 'sites')).toBe('w1:sites');
  });
});
