import { db, kvSet } from '../../infrastructure/local-store/db';
import { rpc, isSupabaseConfigured, supabase } from '../../infrastructure/supabase/client';
import {
  saveCollection,
  saveBookmark,
  saveWidget,
  saveList,
  saveListItem,
  saveTheme,
  addToCollection,
} from '../../infrastructure/local-store/writes';
import { queueMutation } from '../../infrastructure/sync-engine/engine';
import { nowIso, uuid } from '../../shared/utilities/core';
import type { CheckpointMeta } from '../../shared/types/domain';

// Checkpoints (spec §13): immutable server snapshots, retention enforced by
// keeper_create_checkpoint. Restore creates a pre_restore recovery point,
// then replays the snapshot through the normal mutation pipeline.

export async function createCheckpoint(type: 'manual' | 'automatic' | 'pre_restore' = 'manual') {
  if (!isSupabaseConfigured) throw new Error('requires account');
  const res = (await rpc('keeper_create_checkpoint', { p_type: type })) as {
    checkpoint_id: string;
    retained: number;
  };
  const meta: CheckpointMeta = {
    id: res.checkpoint_id,
    type,
    version: 1,
    createdAt: nowIso(),
  };
  await db.checkpoints.put(meta);
  return meta;
}

export async function listCheckpoints(): Promise<CheckpointMeta[]> {
  if (!isSupabaseConfigured || !supabase) return db.checkpoints.toArray();
  try {
    const rows = (await rpc('keeper_list_checkpoints')) as {
      id: string;
      type: string;
      version: number;
      created_at: string;
    }[];
    const out = rows.map((r) => ({
      id: r.id,
      type: r.type as CheckpointMeta['type'],
      version: r.version,
      createdAt: r.created_at,
    }));
    await db.checkpoints.clear();
    for (const c of out) await db.checkpoints.put(c);
    return out;
  } catch {
    return db.checkpoints.toArray();
  }
}

interface Snapshot {
  collections?: Record<string, any>[];
  bookmarks?: Record<string, any>[];
  memberships?: Record<string, any>[];
  widgets?: Record<string, any>[];
  lists?: Record<string, any>[];
  list_items?: Record<string, any>[];
  themes?: Record<string, any>[];
}

export async function restoreCheckpoint(id: string): Promise<void> {
  if (!supabase) throw new Error('requires account');
  // 1. recovery point before restore (spec §13)
  await createCheckpoint('pre_restore');
  // 2. fetch snapshot (RLS: owner select)
  const { data, error } = await supabase
    .from('keeper_checkpoints')
    .select('snapshot')
    .eq('id', id)
    .single();
  if (error || !data) throw new Error('checkpoint_not_found');
  const snap = data.snapshot as Snapshot;

  // 3. capture current server ids so post-checkpoint data can be resolved
  //    (spec §13: don't silently destroy newer data — pre_restore point exists)
  const { data: curSnap, error: curErr } = await supabase.rpc('keeper_workspace_snapshot');
  if (curErr) throw new Error('restore_preflight_failed');
  const cur = (curSnap ?? {}) as {
    collections?: { id: string }[];
    bookmarks?: { id: string }[];
    widgets?: { id: string }[];
    lists?: { id: string }[];
    themes?: { id: string }[];
  };
  const snapColIds = new Set(((snap.collections ?? []) as { id: string }[]).map((c) => c.id));
  const snapBmIds = new Set(((snap.bookmarks ?? []) as { id: string }[]).map((b) => b.id));
  const snapWIds = new Set(((snap.widgets ?? []) as { id: string }[]).map((w) => w.id));
  const snapLIds = new Set(((snap.lists ?? []) as { id: string }[]).map((l) => l.id));
  const snapTIds = new Set(((snap.themes ?? []) as { id: string }[]).map((t) => t.id));

  // 4. wipe local entity tables (mutations below rebuild server state)
  await Promise.all([
    db.collections.clear(),
    db.bookmarks.clear(),
    db.memberships.clear(),
    db.widgets.clear(),
    db.widgetData.clear(),
    db.lists.clear(),
    db.listItems.clear(),
    db.themes.clear(),
    db.mutations.clear(),
  ]);

  // 4. replay snapshot through normal write helpers (enqueues mutations)
  const colIds = new Set<string>();
  for (const c of snap.collections ?? []) {
    const row = await saveCollection(
      {
        name: c.name,
        description: c.description,
        color: c.color,
        sortOrder: c.sort_order ?? 0,
        isPinned: Boolean(c.is_pinned),
      },
      c.id
    );
    colIds.add(row.id);
  }
  const bmIds = new Set<string>();
  for (const b of snap.bookmarks ?? []) {
    await saveBookmark(
      {
        name: b.name,
        url: b.url,
        description: b.description,
        notes: b.notes,
        tags: Array.isArray(b.tags) ? b.tags : [],
        metadata: b.metadata ?? {},
      },
      b.id
    );
    bmIds.add(b.id);
  }
  for (const m of snap.memberships ?? []) {
    if (colIds.has(m.collection_id) && bmIds.has(m.bookmark_id)) {
      await addToCollection(m.bookmark_id, m.collection_id, m.sort_order ?? 0);
    }
  }
  for (const w of snap.widgets ?? []) {
    const { widgetType, x, y, width, height, sortOrder, isLocked, layout, config } = w;
    await saveWidget(
      {
        widgetType,
        x,
        y,
        width,
        height,
        sortOrder,
        isLocked,
        layout: layout ?? {},
        config: config ?? {},
      },
      w.id
    );
  }
  for (const l of snap.lists ?? []) {
    await saveList({ name: l.name, description: l.description, config: l.config ?? {} }, l.id);
  }
  for (const i of snap.list_items ?? []) {
    await saveListItem(
      {
        listId: i.list_id,
        bookmarkId: i.bookmark_id ?? null,
        url: i.url ?? null,
        title: i.title,
        description: i.description,
        sortOrder: i.sort_order ?? 0,
      },
      i.id
    );
  }
  for (const t of snap.themes ?? []) {
    await saveTheme({ name: t.name, themeData: t.theme_data ?? {} }, t.id);
  }

  // 5. tombstone server entities that did not exist at checkpoint time
  const del = (entityType: 'collection' | 'bookmark' | 'widget' | 'list' | 'theme', id: string) =>
    queueMutation({ mutationId: uuid(), entityType, entityId: id, op: 'delete', data: {} });
  for (const c of cur.collections ?? []) if (!snapColIds.has(c.id)) await del('collection', c.id);
  for (const b of cur.bookmarks ?? []) if (!snapBmIds.has(b.id)) await del('bookmark', b.id);
  for (const w of cur.widgets ?? []) if (!snapWIds.has(w.id)) await del('widget', w.id);
  for (const l of cur.lists ?? []) if (!snapLIds.has(l.id)) await del('list', l.id);
  for (const t of cur.themes ?? []) if (!snapTIds.has(t.id)) await del('theme', t.id);

  await kvSet('restoreCompletedAt', new Date().toISOString());
}
