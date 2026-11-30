import Dexie, { type Table } from 'dexie';
import type {
  Bookmark,
  CheckpointMeta,
  Category,
  DeviceInfo,
  List,
  ListItem,
  Membership,
  PendingMutation,
  Profile,
  SyncConflict,
  SyncMeta,
  Theme,
  UserSettings,
  Widget,
  WidgetDatum,
} from '../../shared/types/domain';

// Local-first store (spec §12.1). Canonical for anonymous users; cache + pending
// mutation queue for authenticated users. Never evict pending mutations.

export class KeeperDB extends Dexie {
  categories!: Table<Category, string>;
  bookmarks!: Table<Bookmark, string>;
  memberships!: Table<Membership & { key: string }, string>;
  widgets!: Table<Widget, string>;
  widgetData!: Table<WidgetDatum & { key: string }, string>;
  lists!: Table<List, string>;
  listItems!: Table<ListItem, string>;
  themes!: Table<Theme, string>;
  profile!: Table<Profile & { key: string }, string>;
  settings!: Table<UserSettings & { key: string }, string>;
  userData!: Table<
    { key: string; dataKey: string; dataVersion: number; data: unknown; updatedAt: string },
    string
  >;
  kv!: Table<SyncMeta, string>;
  mutations!: Table<PendingMutation, string>;
  conflicts!: Table<SyncConflict, string>;
  devices!: Table<DeviceInfo, string>;
  checkpoints!: Table<CheckpointMeta, string>;

  constructor() {
    super('keeper-v2');
    this.version(1).stores({
      categories: 'id, sortOrder, deletedAt, updatedAt',
      bookmarks: 'id, url, deletedAt, updatedAt',
      memberships: 'key, categoryId, bookmarkId, deletedAt',
      widgets: 'id, widgetType, sortOrder, deletedAt',
      widgetData: 'key, widgetId, dataKey',
      lists: 'id, deletedAt, updatedAt',
      listItems: 'id, listId, bookmarkId, deletedAt',
      themes: 'id, deletedAt, updatedAt',
      profile: 'key',
      settings: 'key',
      userData: 'key, dataKey, updatedAt',
      kv: 'key',
      mutations: 'mutationId, entityType, status, createdAt',
      devices: 'id, lastSeenAt',
      checkpoints: 'id, createdAt',
    });
    this.version(2).stores({
      conflicts: 'id, entityType, entityId, status, createdAt',
    });
    this.version(3)
      .stores({
        categories: 'id, sortOrder, deletedAt, updatedAt',
        memberships: 'key, categoryId, bookmarkId, deletedAt',
      })
      .upgrade(async (tx) => {
        // collections -> categories rename: copy rows before Dexie drops the
        // old object store (upgrade runs before removed tables are deleted).
        try {
          const legacy = await tx.table('collections').toArray();
          if (legacy.length > 0) await tx.table('categories').bulkPut(legacy);
        } catch {
          // Fresh installs have no legacy store.
        }
        const memberships = (await tx.table('memberships').toArray()) as Array<
          Record<string, unknown>
        >;
        const fixed = memberships.map((m) => {
          if (m && typeof m === 'object' && 'collectionId' in m) {
            const { collectionId, ...rest } = m as { collectionId: string };
            return { ...rest, categoryId: collectionId };
          }
          return m;
        });
        if (fixed.some((m, i) => m !== memberships[i])) {
          await tx.table('memberships').bulkPut(fixed);
        }
        for (const t of ['mutations', 'conflicts'] as const) {
          const rows = (await tx.table(t).toArray()) as Array<Record<string, unknown>>;
          const stale = rows.filter((r) => r?.entityType === 'collection');
          if (stale.length > 0) {
            await tx.table(t).bulkPut(
              stale.map((r) => {
                const data = { ...(r.data as Record<string, unknown>) };
                if (data.category_id == null && data.collection_id != null) {
                  data.category_id = data.collection_id;
                  delete data.collection_id;
                }
                if (data.categoryId == null && data.collectionId != null) {
                  data.categoryId = data.collectionId;
                  delete data.collectionId;
                }
                return { ...r, entityType: 'category', data };
              })
            );
          }
        }
      });
  }
}

export const db = new KeeperDB();

export const membershipKey = (categoryId: string, bookmarkId: string) =>
  `${categoryId}:${bookmarkId}`;
export const widgetDataKey = (widgetId: string, dataKey: string) => `${widgetId}:${dataKey}`;

// ---- kv helpers ----
export async function kvGet<T>(key: string): Promise<T | undefined> {
  return (await db.kv.get(key))?.value as T | undefined;
}
export async function kvSet(key: string, value: unknown) {
  await db.kv.put({ key, value });
}
export async function kvDelete(key: string) {
  await db.kv.delete(key);
}

// ---- pending mutation queue ----
export async function enqueueMutation(
  m: Omit<PendingMutation, 'attempts' | 'createdAt' | 'clientTime' | 'seq'> & {
    clientTime?: string;
    seq?: number;
  }
) {
  const now = new Date().toISOString();
  const row: PendingMutation = {
    ...m,
    clientTime: m.clientTime ?? now,
    seq: m.seq,
    attempts: 0,
    createdAt: now,
  };
  await db.mutations.put(row);
}

export async function pendingCount(): Promise<number> {
  return db.mutations.count();
}

export async function pendingBytes(): Promise<number> {
  const all = await db.mutations.toArray();
  return new Blob([JSON.stringify(all)]).size;
}

export async function clearPendingForEntities(entityType: string, entityIds: string[]) {
  await db.mutations
    .where('entityType')
    .equals(entityType)
    .filter((m) => entityIds.includes(m.entityId))
    .delete();
}
