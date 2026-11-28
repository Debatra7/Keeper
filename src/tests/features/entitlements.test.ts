import { describe, it, expect, beforeEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock('../../infrastructure/supabase/client', () => ({
  isSupabaseConfigured: true,
  supabase: {},
  rpc: mocks.rpc,
}));

import { db, kvSet } from '../../infrastructure/local-store/db';
import {
  anonymousLimits,
  getLimits,
  usage,
  estimateBytes,
  canCreate,
  shouldPromptLogin,
} from '../../features/entitlements/service';
import { ANONYMOUS_LIMITS } from '../../shared/constants/config';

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

async function putCollection(id: string) {
  await db.collections.put({
    id,
    name: id,
    sortOrder: 0,
    isPinned: false,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  });
}

async function putBookmark(id: string) {
  await db.bookmarks.put({
    id,
    name: id,
    url: `https://${id}.com`,
    tags: [],
    metadata: {},
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  });
}

beforeEach(async () => {
  await Promise.all(TABLES.map((t) => t.clear()));
  mocks.rpc.mockReset();
  mocks.rpc.mockResolvedValue([]);
});

describe('anonymousLimits', () => {
  it('mirrors the centralized anonymous caps', () => {
    expect(anonymousLimits()).toEqual({ ...ANONYMOUS_LIMITS });
    expect(anonymousLimits().uploads).toBe(false);
    expect(anonymousLimits().cloudSync).toBe(false);
  });
});

describe('usage / estimateBytes', () => {
  it('counts only live (non-tombstoned) entities', async () => {
    await putCollection('c1');
    await putCollection('c2');
    await db.collections.update('c2', { deletedAt: '2026-01-01' });
    await putBookmark('b1');
    const u = await usage();
    expect(u.collections).toBe(1);
    expect(u.bookmarks).toBe(1);
    expect(u.bytes).toBeGreaterThan(0);
    expect(await estimateBytes()).toBe(u.bytes);
  });
});

describe('canCreate', () => {
  it('allows creation under the limit', async () => {
    const r = await canCreate('collections', true);
    expect(r.ok).toBe(true);
    expect(r.ratio).toBe(0);
  });

  it('blocks at the anonymous collection cap', async () => {
    for (let i = 0; i < ANONYMOUS_LIMITS.collections; i++) await putCollection(`c${i}`);
    const r = await canCreate('collections', true);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('limit reached');
    expect(r.ratio).toBe(1);
  });

  it('tombstoned entities do not count against the limit', async () => {
    for (let i = 0; i < ANONYMOUS_LIMITS.collections; i++) await putCollection(`c${i}`);
    await db.collections.update('c0', { deletedAt: '2026-01-01' });
    expect((await canCreate('collections', true)).ok).toBe(true);
  });
});

describe('shouldPromptLogin', () => {
  it('never prompts signed-in users', async () => {
    expect(await shouldPromptLogin(false)).toEqual({ show: false, reason: '' });
  });

  it('prompts when a resource nears 80% of its anonymous cap', async () => {
    // collections cap is 3 -> 3/3 = 100% >= 80%
    for (let i = 0; i < 3; i++) await putCollection(`c${i}`);
    const r = await shouldPromptLogin(true);
    expect(r.show).toBe(true);
    expect(r.reason).toContain('collections');
  });

  it('does not prompt below thresholds', async () => {
    await putBookmark('b1');
    expect((await shouldPromptLogin(true)).show).toBe(false);
  });
});

describe('getLimits (authenticated)', () => {
  // NOTE: getLimits caches successful lookups for 5 minutes — the failure case
  // must run first so it doesn't observe the cached success.
  it('falls back to base limits when the RPC fails', async () => {
    await kvSet('authUserId', 'user-2');
    mocks.rpc.mockRejectedValue(new Error('network'));
    const l = await getLimits(false);
    expect(l.cloudSync).toBe(true);
    expect(l.bookmarks).toBe(-1);
  });

  it('returns server entitlements when configured', async () => {
    await kvSet('authUserId', 'user-1');
    mocks.rpc.mockResolvedValue([
      { entitlement_key: 'bookmarks', value: { limit: 500 } },
      { entitlement_key: 'uploads', value: { enabled: true } },
      { entitlement_key: 'storage_bytes', value: { limit: 1024 } },
    ]);
    const l = await getLimits(false);
    expect(l.bookmarks).toBe(500);
    expect(l.uploads).toBe(true);
    expect(l.localBytes).toBe(1024);
    expect(l.collections).toBe(-1); // unmapped keys keep base
    expect(mocks.rpc).toHaveBeenCalledWith('keeper_effective_entitlements', {
      p_user: 'user-1',
    });
  });
});
