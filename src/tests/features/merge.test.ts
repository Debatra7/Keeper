import { describe, it, expect, beforeEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock('../../infrastructure/supabase/client', () => ({
  isSupabaseConfigured: true,
  supabase: {},
  rpc: mocks.rpc,
}));

import { db, kvGet, kvSet } from '../../infrastructure/local-store/db';
import {
  buildMergePreview,
  applyMerge,
  discardLocalWorkspace,
  hasLocalWorkspaceData,
} from '../../features/merge/service';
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
] as const;

// Stateful fake server: mutations actually mutate the snapshot so that the
// post-merge hydrate sees a consistent world.
const serverDb: Record<string, Record<string, unknown>[]> = {
  collections: [{ id: 'srv-col', name: 'Work' }],
  bookmarks: [{ id: 'srv-bm', name: 'Server', url: 'https://server.com' }],
  memberships: [{ collection_id: 'srv-col', bookmark_id: 'srv-bm' }],
  widgets: [],
  lists: [],
  list_items: [],
  themes: [],
};

const ENTITY_TO_SNAPSHOT: Record<string, string> = {
  collection: 'collections',
  bookmark: 'bookmarks',
  membership: 'memberships',
  widget: 'widgets',
  list: 'lists',
  list_item: 'list_items',
  theme: 'themes',
};

function snapshot() {
  return JSON.parse(JSON.stringify(serverDb));
}

function mockServer() {
  mocks.rpc.mockImplementation(async (fn: string, args?: Record<string, unknown>) => {
    if (fn === 'keeper_workspace_snapshot') return snapshot();
    if (fn === 'keeper_pull_changes') return { cursor: 50, changes: [] };
    if (fn === 'keeper_apply_mutations') {
      const muts = (args?.p_mutations ?? []) as {
        entity_type: string;
        entity_id: string;
        op: string;
        data: Record<string, unknown>;
      }[];
      const results = muts.map((m) => {
        const table = ENTITY_TO_SNAPSHOT[m.entity_type];
        if (table && (m.op === 'insert' || m.op === 'upsert' || m.op === 'update')) {
          const rows = serverDb[table];
          const idx = rows.findIndex((r) =>
            m.entity_type === 'membership'
              ? r.collection_id === m.data.collection_id && r.bookmark_id === m.entity_id
              : r.id === m.entity_id
          );
          const row =
            m.entity_type === 'membership'
              ? { collection_id: m.data.collection_id, bookmark_id: m.entity_id, ...m.data }
              : { id: m.entity_id, ...m.data };
          if (idx >= 0) rows[idx] = { ...rows[idx], ...row };
          else rows.push(row);
        } else if (table && m.op === 'delete') {
          const rows = serverDb[table];
          const idx = rows.findIndex((r) =>
            m.entity_type === 'membership'
              ? r.collection_id === m.data.collection_id && r.bookmark_id === m.entity_id
              : r.id === m.entity_id
          );
          if (idx >= 0) rows.splice(idx, 1);
        }
        return {
          mutation_id: (m as { mutation_id?: string }).mutation_id,
          status: 'applied',
          error: null,
        };
      });
      return { results };
    }
    return {};
  });
}

async function putBookmark(id: string, name: string, url: string) {
  await db.bookmarks.put({
    id,
    name,
    url,
    tags: [],
    metadata: {},
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  });
}

async function putCollection(id: string, name: string) {
  await db.collections.put({
    id,
    name,
    sortOrder: 0,
    isPinned: false,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  });
}

beforeEach(async () => {
  await Promise.all(TABLES.map((t) => t.clear()));
  for (const k of Object.keys(serverDb)) serverDb[k] = [];
  serverDb.collections.push({ id: 'srv-col', name: 'Work' });
  serverDb.bookmarks.push({ id: 'srv-bm', name: 'Server', url: 'https://server.com' });
  serverDb.memberships.push({ collection_id: 'srv-col', bookmark_id: 'srv-bm' });
  mocks.rpc.mockReset();
  mockServer();
  await kvSet(SYNC_ENABLED_KEY, false);
  await kvSet(AUTOMATED_SYNC_KEY, false);
  await kvSet(DEVICE_ID_KEY, 'dev-1');
});

describe('hasLocalWorkspaceData', () => {
  it('is false when empty, true when any entity exists', async () => {
    expect(await hasLocalWorkspaceData()).toBe(false);
    await putBookmark('b1', 'B', 'https://b.com');
    expect(await hasLocalWorkspaceData()).toBe(true);
  });
});

describe('buildMergePreview', () => {
  it('counts duplicates by normalized url and case-insensitive name', async () => {
    await putBookmark('lb1', 'Dup', 'HTTPS://SERVER.com'); // dup of server bookmark
    await putBookmark('lb2', 'Unique', 'https://unique.com');
    await putCollection('lc1', 'work'); // dup of 'Work'
    await putCollection('lc2', 'Personal');
    const p = await buildMergePreview();
    expect(p.bookmarks).toEqual({ import: 1, duplicates: 1 });
    expect(p.collections).toEqual({ import: 1, duplicates: 1 });
    expect(p.mode).toBe('merge');
  });
});

describe('applyMerge (merge mode)', () => {
  it('dedupes local rows against server and keeps unique local data', async () => {
    await putBookmark('lb-dup', 'Dup', 'https://server.com');
    await putBookmark('lb-new', 'New', 'https://new.com');
    await putCollection('lc', 'Local Col');
    await db.memberships.put({
      key: 'lc:lb-dup',
      collectionId: 'lc',
      bookmarkId: 'lb-dup',
      sortOrder: 0,
      isPinned: false,
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    });

    await applyMerge('merge');

    // duplicate local bookmark removed; unique local bookmark survived push+hydrate
    expect(await db.bookmarks.get('lb-dup')).toBeUndefined();
    expect(await db.bookmarks.get('lb-new')).toBeTruthy();
    expect(await db.bookmarks.get('srv-bm')).toBeTruthy();
    // membership was remapped to the canonical server bookmark id
    const remapped = await db.memberships.toArray();
    expect(remapped.some((m) => m.bookmarkId === 'srv-bm')).toBe(true);
    expect(remapped.some((m) => m.bookmarkId === 'lb-dup')).toBe(false);
  });
});

describe('applyMerge (replace mode)', () => {
  it('tombstones server entities absent locally', async () => {
    await putBookmark('lb-new', 'New', 'https://new.com');
    await applyMerge('replace');
    // server bookmark 'srv-bm' is not represented locally -> delete pushed
    const pushed = mocks.rpc.mock.calls
      .filter((c) => c[0] === 'keeper_apply_mutations')
      .flatMap((c) => c[1].p_mutations as { entity_type: string; entity_id: string; op: string }[]);
    expect(
      pushed.some(
        (m) => m.entity_type === 'bookmark' && m.entity_id === 'srv-bm' && m.op === 'delete'
      )
    ).toBe(true);
    // and the fake server actually dropped it, so hydrate keeps it gone
    expect(serverDb.bookmarks.some((b) => b.id === 'srv-bm')).toBe(false);
    expect(await db.bookmarks.get('lb-new')).toBeTruthy();
  });
});

describe('discardLocalWorkspace', () => {
  it('clears entity data but preserves identity/sync kv keys', async () => {
    await putBookmark('b1', 'B', 'https://b.com');
    await kvSet('authUserId', 'user-1');
    await kvSet('deviceId', 'dev-9');
    await kvSet('anonymousWorkspace', true);
    await kvSet('someOtherKey', 'x');

    await discardLocalWorkspace();

    expect(await hasLocalWorkspaceData()).toBe(false);
    expect(await kvGet('authUserId')).toBe('user-1');
    expect(await kvGet('deviceId')).toBe('dev-9');
    expect(await kvGet('anonymousWorkspace')).toBeUndefined();
    expect(await kvGet('someOtherKey')).toBeUndefined();
  });
});
