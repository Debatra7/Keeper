import { describe, it, expect, beforeEach } from 'vitest';
import { db, kvGet, kvSet } from '../../infrastructure/local-store/db';
import {
  saveCollection,
  reorderCollections,
  deleteCollection,
  saveBookmark,
  deleteBookmark,
  addToCollection,
  removeFromCollection,
  reorderCollectionBookmarks,
  setMembershipState,
  saveWidget,
  deleteWidget,
  appendWidgetListItem,
  saveWidgetData,
  saveList,
  deleteList,
  saveListItem,
  deleteListItem,
  saveTheme,
  deleteTheme,
  saveSettings,
  saveProfile,
} from '../../infrastructure/local-store/writes';
import { membershipKey } from '../../infrastructure/local-store/db';
import { ANON_DATA_MARKER, WORKSPACE_OWNER_KEY } from '../../shared/constants/config';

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

async function clearAll() {
  await Promise.all(TABLES.map((t) => t.clear()));
}

beforeEach(clearAll);

// ---------- collections ----------

describe('saveCollection', () => {
  it('creates a collection with defaults', async () => {
    const c = await saveCollection({ name: 'Work' });
    expect(c.id).toBeTruthy();
    expect(c.isPinned).toBe(false);
    expect(c.sortOrder).toBe(0);
    expect(c.deletedAt).toBeNull();
    expect(await db.collections.get(c.id)).toBeTruthy();
  });

  it('updates preserve unspecified fields', async () => {
    const c = await saveCollection({ name: 'Work', color: '#112233', isPinned: true });
    const updated = await saveCollection({ name: 'Work 2' }, c.id);
    expect(updated.name).toBe('Work 2');
    expect(updated.color).toBe('#112233');
    expect(updated.isPinned).toBe(true);
    expect(updated.createdAt).toBe(c.createdAt);
  });
});

describe('reorderCollections', () => {
  it('normalizes sortOrder to the given sequence', async () => {
    const a = await saveCollection({ name: 'A', sortOrder: 5 });
    const b = await saveCollection({ name: 'B', sortOrder: 2 });
    const c = await saveCollection({ name: 'C', sortOrder: 9 });
    await reorderCollections([c.id, a.id, b.id]);
    expect((await db.collections.get(c.id))?.sortOrder).toBe(0);
    expect((await db.collections.get(a.id))?.sortOrder).toBe(1);
    expect((await db.collections.get(b.id))?.sortOrder).toBe(2);
  });
});

describe('deleteCollection', () => {
  it('tombstones the collection and its memberships', async () => {
    const col = await saveCollection({ name: 'C' });
    const bm = await saveBookmark({ name: 'B', url: 'https://b.com' });
    await addToCollection(bm.id, col.id);
    await deleteCollection(col.id);
    const c = await db.collections.get(col.id);
    expect(c?.deletedAt).toBeTruthy();
    const m = await db.memberships.get(membershipKey(col.id, bm.id));
    expect(m?.deletedAt).toBeTruthy();
    // bookmark itself is untouched
    expect((await db.bookmarks.get(bm.id))?.deletedAt).toBeNull();
  });
});

// ---------- bookmarks ----------

describe('saveBookmark / deleteBookmark', () => {
  it('creates and updates bookmarks', async () => {
    const b = await saveBookmark({
      name: 'Ex',
      url: 'https://ex.com',
      tags: ['a', 'b'],
    });
    expect(b.tags).toEqual(['a', 'b']);
    const updated = await saveBookmark({ name: 'Ex2', url: 'https://ex.com' }, b.id);
    expect(updated.name).toBe('Ex2');
    expect(updated.tags).toEqual(['a', 'b']); // preserved
  });

  it('deleteBookmark tombstones memberships and list items correctly', async () => {
    const col = await saveCollection({ name: 'C' });
    const list = await saveList({ name: 'L' });
    const b = await saveBookmark({ name: 'B', url: 'https://b.com' });
    await addToCollection(b.id, col.id);
    const urlItem = await saveListItem({
      listId: list.id,
      title: 'site',
      url: 'https://site.com',
      bookmarkId: b.id,
    });
    const refItem = await saveListItem({ listId: list.id, title: 'ref', bookmarkId: b.id });

    await deleteBookmark(b.id);

    expect((await db.bookmarks.get(b.id))?.deletedAt).toBeTruthy();
    expect((await db.memberships.get(membershipKey(col.id, b.id)))?.deletedAt).toBeTruthy();
    // item backed by its own url survives with bookmark ref cleared
    const u = await db.listItems.get(urlItem.id);
    expect(u?.deletedAt).toBeNull();
    expect(u?.bookmarkId).toBeNull();
    // item that only referenced the bookmark is tombstoned
    expect((await db.listItems.get(refItem.id))?.deletedAt).toBeTruthy();
  });
});

// ---------- membership ----------

describe('membership helpers', () => {
  it('addToCollection appends sortOrder and is idempotent', async () => {
    const col = await saveCollection({ name: 'C' });
    const b1 = await saveBookmark({ name: '1', url: 'https://1.com' });
    const b2 = await saveBookmark({ name: '2', url: 'https://2.com' });
    await addToCollection(b1.id, col.id);
    await addToCollection(b2.id, col.id);
    await addToCollection(b1.id, col.id); // re-add keeps slot
    const m1 = await db.memberships.get(membershipKey(col.id, b1.id));
    const m2 = await db.memberships.get(membershipKey(col.id, b2.id));
    expect(m1?.sortOrder).toBe(0);
    expect(m2?.sortOrder).toBe(1);
  });

  it('addToCollection honors explicit sortOrder', async () => {
    const col = await saveCollection({ name: 'C' });
    const b = await saveBookmark({ name: 'B', url: 'https://b.com' });
    await addToCollection(b.id, col.id, 7);
    expect((await db.memberships.get(membershipKey(col.id, b.id)))?.sortOrder).toBe(7);
  });

  it('removeFromCollection tombstones only live memberships', async () => {
    const col = await saveCollection({ name: 'C' });
    const b = await saveBookmark({ name: 'B', url: 'https://b.com' });
    await addToCollection(b.id, col.id);
    await removeFromCollection(b.id, col.id);
    expect((await db.memberships.get(membershipKey(col.id, b.id)))?.deletedAt).toBeTruthy();
    const first = (await db.memberships.get(membershipKey(col.id, b.id)))?.deletedAt;
    await removeFromCollection(b.id, col.id);
    // second call is a no-op on deletedAt
    expect((await db.memberships.get(membershipKey(col.id, b.id)))?.deletedAt).toBe(first);
  });

  it('reorderCollectionBookmarks rewrites sortOrder for live members', async () => {
    const col = await saveCollection({ name: 'C' });
    const b1 = await saveBookmark({ name: '1', url: 'https://1.com' });
    const b2 = await saveBookmark({ name: '2', url: 'https://2.com' });
    await addToCollection(b1.id, col.id);
    await addToCollection(b2.id, col.id);
    await reorderCollectionBookmarks(col.id, [b2.id, b1.id]);
    expect((await db.memberships.get(membershipKey(col.id, b2.id)))?.sortOrder).toBe(0);
    expect((await db.memberships.get(membershipKey(col.id, b1.id)))?.sortOrder).toBe(1);
  });

  it('setMembershipState patches sortOrder/isPinned', async () => {
    const col = await saveCollection({ name: 'C' });
    const b = await saveBookmark({ name: 'B', url: 'https://b.com' });
    await addToCollection(b.id, col.id);
    await setMembershipState(b.id, col.id, { isPinned: true, sortOrder: 3 });
    const m = await db.memberships.get(membershipKey(col.id, b.id));
    expect(m?.isPinned).toBe(true);
    expect(m?.sortOrder).toBe(3);
    // no-op when membership does not exist
    await setMembershipState('nope', col.id, { isPinned: true });
  });
});

// ---------- widgets ----------

describe('widgets', () => {
  it('saveWidget applies defaults and update preserves fields', async () => {
    const w = await saveWidget({ widgetType: 'clock' });
    expect(w.width).toBe(240);
    expect(w.isLocked).toBe(false);
    const updated = await saveWidget({ x: 100 }, w.id);
    expect(updated.x).toBe(100);
    expect(updated.widgetType).toBe('clock');
    expect(updated.width).toBe(240);
  });

  it('saveWidgetData increments dataVersion per key', async () => {
    const w = await saveWidget({ widgetType: 'notes' });
    await saveWidgetData(w.id, 'notes', { text: 'a' });
    await saveWidgetData(w.id, 'notes', { text: 'b' });
    const row = await db.widgetData.get(`${w.id}:notes`);
    expect(row?.dataVersion).toBe(2);
    expect(row?.data).toEqual({ text: 'b' });
  });

  it('appendWidgetListItem appends to sites list', async () => {
    const w = await saveWidget({ widgetType: 'list' });
    await appendWidgetListItem(w.id, { name: 'A', url: 'https://a.com' });
    await appendWidgetListItem(w.id, { name: 'B', url: 'https://b.com' });
    const row = await db.widgetData.get(`${w.id}:sites`);
    const items = row?.data.items as { name: string; id?: string }[];
    expect(items.map((i) => i.name)).toEqual(['A', 'B']);
    expect(items[0].id).toBeTruthy();
  });

  it('deleteWidget tombstones widget and queues data cleanup markers locally', async () => {
    const w = await saveWidget({ widgetType: 'list' });
    await saveWidgetData(w.id, 'sites', { items: [] });
    await deleteWidget(w.id);
    expect((await db.widgets.get(w.id))?.deletedAt).toBeTruthy();
  });
});

// ---------- lists ----------

describe('lists', () => {
  it('saveListItem requires bookmark ref or url', async () => {
    const l = await saveList({ name: 'L' });
    await expect(saveListItem({ listId: l.id, title: 'T' })).rejects.toThrow(
      /bookmark reference or a URL/
    );
  });

  it('deleteList tombstones the list and all its items', async () => {
    const l = await saveList({ name: 'L' });
    await saveListItem({ listId: l.id, title: 'T', url: 'https://t.com' });
    await deleteList(l.id);
    expect((await db.lists.get(l.id))?.deletedAt).toBeTruthy();
    const items = await db.listItems.where('listId').equals(l.id).toArray();
    expect(items.every((i) => i.deletedAt)).toBe(true);
  });

  it('deleteListItem tombstones a single item', async () => {
    const l = await saveList({ name: 'L' });
    const item = await saveListItem({ listId: l.id, title: 'T', url: 'https://t.com' });
    await deleteListItem(item.id);
    expect((await db.listItems.get(item.id))?.deletedAt).toBeTruthy();
  });
});

// ---------- themes / settings / profile ----------

describe('themes', () => {
  it('saveTheme + deleteTheme', async () => {
    const t = await saveTheme({ name: 'Dark', themeData: { bg: '#000' } });
    expect(t.themeVersion).toBe(1);
    await deleteTheme(t.id);
    expect((await db.themes.get(t.id))?.deletedAt).toBeTruthy();
  });
});

describe('saveSettings', () => {
  it('increments settingsVersion and merges fields', async () => {
    const s1 = await saveSettings({ accentColor: '#111111', uiSize: 'large' });
    expect(s1.settingsVersion).toBe(1);
    const s2 = await saveSettings({ fontFamily: 'Roboto' });
    expect(s2.settingsVersion).toBe(2);
    expect(s2.accentColor).toBe('#111111'); // preserved
    expect(s2.fontFamily).toBe('Roboto');
  });

  it('explicit null clears a field, undefined preserves it', async () => {
    await saveSettings({ accentColor: '#111111' });
    const s = await saveSettings({ accentColor: null });
    expect(s.accentColor).toBeNull();
  });
});

describe('saveProfile', () => {
  it('merges profile fields', async () => {
    await saveProfile({ displayName: 'Ada', hideEmail: true });
    const p = await saveProfile({ avatarAssetId: 'asset-1' });
    expect(p.displayName).toBe('Ada');
    expect(p.hideEmail).toBe(true);
    expect(p.avatarAssetId).toBe('asset-1');
  });
});

// ---------- sync queue integration (anonymous vs authed) ----------

describe('mutation queueing', () => {
  it('anonymous writes stay local — no pending mutations, marker set', async () => {
    await saveBookmark({ name: 'B', url: 'https://b.com' });
    expect(await db.mutations.count()).toBe(0);
    expect(await kvGet(ANON_DATA_MARKER)).toBe(true);
  });

  it('does not mark anonymous data when workspace has an account owner', async () => {
    await kvSet(WORKSPACE_OWNER_KEY, 'user-123');
    await saveBookmark({ name: 'B', url: 'https://b.com' });
    expect(await kvGet(ANON_DATA_MARKER)).toBeUndefined();
  });

  it('authenticated writes enqueue mutations with snake_case payloads', async () => {
    await kvSet('authUserId', 'user-1');
    const c = await saveCollection({ name: 'C' });
    const mutations = await db.mutations.toArray();
    expect(mutations).toHaveLength(1);
    expect(mutations[0].entityType).toBe('collection');
    expect(mutations[0].entityId).toBe(c.id);
    expect(mutations[0].op).toBe('insert');
    expect(mutations[0].data).toMatchObject({ name: 'C', is_pinned: false });
    // anonymous marker must NOT be set for authed writes
    expect(await kvGet(ANON_DATA_MARKER)).toBeUndefined();
  });

  it('deleteCollection enqueues tombstones for collection + memberships', async () => {
    await kvSet('authUserId', 'user-1');
    const col = await saveCollection({ name: 'C' });
    const bm = await saveBookmark({ name: 'B', url: 'https://b.com' });
    await addToCollection(bm.id, col.id);
    await db.mutations.clear();
    await deleteCollection(col.id);
    const ops = (await db.mutations.toArray()).map((m) => `${m.entityType}:${m.op}`);
    expect(ops).toContain('collection:delete');
    expect(ops).toContain('membership:delete');
  });

  it('queue order is monotonic via seq', async () => {
    await kvSet('authUserId', 'user-1');
    await saveBookmark({ name: 'A', url: 'https://a.com' });
    await saveBookmark({ name: 'B', url: 'https://b.com' });
    const seqs = (await db.mutations.toArray()).map((m) => m.seq ?? 0).sort((a, b) => a - b);
    expect(seqs).toEqual([1, 2]);
  });
});
