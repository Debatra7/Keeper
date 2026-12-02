import { db, kvGet, kvSet } from '../../infrastructure/local-store/db';
import { rpc, isSupabaseConfigured, supabase } from '../../infrastructure/supabase/client';
import {
  saveCategory,
  saveBookmark,
  saveWidget,
  saveList,
  saveListItem,
  saveTheme,
  addToCategory,
} from '../../infrastructure/local-store/writes';
import { queueMutation, withoutMutationActivity } from '../../infrastructure/sync-engine/engine';
import { logActivity } from '../activity/service';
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
  if (type === 'manual') void logActivity('checkpoint_created', 'Manual checkpoint created');
  return meta;
}

export async function deleteCheckpoint(id: string): Promise<boolean> {
  if (!supabase) throw new Error('requires account');
  try {
    const ok = (await rpc('keeper_delete_checkpoint', { p_id: id })) as boolean;
    if (ok) await db.checkpoints.delete(id);
    return Boolean(ok);
  } catch {
    // Fall back to the owner RLS policy if the RPC migration is not applied yet.
    const { error } = await supabase.from('keeper_checkpoints').delete().eq('id', id);
    if (error) throw error;
    await db.checkpoints.delete(id);
    return true;
  }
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

export interface Snapshot {
  categories?: Record<string, any>[];
  bookmarks?: Record<string, any>[];
  memberships?: Record<string, any>[];
  widgets?: Record<string, any>[];
  lists?: Record<string, any>[];
  list_items?: Record<string, any>[];
  themes?: Record<string, any>[];
}

export async function fetchCheckpointSnapshot(id: string): Promise<Snapshot> {
  if (!supabase) throw new Error('requires account');
  const { data, error } = await supabase
    .from('keeper_checkpoints')
    .select('snapshot')
    .eq('id', id)
    .single();
  if (error || !data) throw new Error('checkpoint_not_found');
  const snap = {
    ...(data.snapshot as Snapshot & { collections?: Record<string, any>[] }),
  };
  // Pre-rename checkpoints stored categories under "collections" and memberships
  // under "collection_id"; normalize on read.
  if (snap.categories == null && snap.collections != null) snap.categories = snap.collections;
  delete snap.collections;
  if (snap.memberships) {
    snap.memberships = snap.memberships.map((m) =>
      m.category_id == null && m.collection_id != null
        ? { ...m, category_id: m.collection_id }
        : m
    );
  }
  return snap;
}

export async function restoreCheckpoint(id: string): Promise<void> {
  await withoutMutationActivity(() => restoreCheckpointInner(id));
  void logActivity('checkpoint_restored', 'Workspace restored from checkpoint');
}

async function restoreCheckpointInner(id: string): Promise<void> {
  if (!supabase) throw new Error('requires account');
  // 1. recovery point before restore (spec §13)
  await createCheckpoint('pre_restore');
  // 2. fetch snapshot (RLS: owner select)
  const snap = await fetchCheckpointSnapshot(id);

  // 3. capture current server ids so post-checkpoint data can be resolved
  //    (spec §13: don't silently destroy newer data — pre_restore point exists)
  const { data: curSnap, error: curErr } = await supabase.rpc('keeper_workspace_snapshot');
  if (curErr) throw new Error('restore_preflight_failed');
  const cur = (curSnap ?? {}) as {
    categories?: { id: string }[];
    bookmarks?: { id: string }[];
    widgets?: { id: string }[];
    lists?: { id: string }[];
    themes?: { id: string }[];
  };
  const snapColIds = new Set(((snap.categories ?? []) as { id: string }[]).map((c) => c.id));
  const snapBmIds = new Set(((snap.bookmarks ?? []) as { id: string }[]).map((b) => b.id));
  const snapWIds = new Set(((snap.widgets ?? []) as { id: string }[]).map((w) => w.id));
  const snapLIds = new Set(((snap.lists ?? []) as { id: string }[]).map((l) => l.id));
  const snapTIds = new Set(((snap.themes ?? []) as { id: string }[]).map((t) => t.id));

  // 4. wipe local entity tables (mutations below rebuild server state)
  await Promise.all([
    db.categories.clear(),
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
  for (const c of snap.categories ?? []) {
    const row = await saveCategory(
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
    if (colIds.has(m.category_id) && bmIds.has(m.bookmark_id)) {
      await addToCategory(m.bookmark_id, m.category_id, m.sort_order ?? 0);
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
  const del = (entityType: 'category' | 'bookmark' | 'widget' | 'list' | 'theme', id: string) =>
    queueMutation({ mutationId: uuid(), entityType, entityId: id, op: 'delete', data: {} });
  for (const c of cur.categories ?? []) if (!snapColIds.has(c.id)) await del('category', c.id);
  for (const b of cur.bookmarks ?? []) if (!snapBmIds.has(b.id)) await del('bookmark', b.id);
  for (const w of cur.widgets ?? []) if (!snapWIds.has(w.id)) await del('widget', w.id);
  for (const l of cur.lists ?? []) if (!snapLIds.has(l.id)) await del('list', l.id);
  for (const t of cur.themes ?? []) if (!snapTIds.has(t.id)) await del('theme', t.id);

  await kvSet('restoreCompletedAt', new Date().toISOString());
}

// ---- scheduled checkpoints (client-side scheduler; retention is server-side)
export type CheckpointFrequency = 'daily' | 'weekly' | 'custom';

export interface CheckpointSchedule {
  enabled: boolean;
  frequency: CheckpointFrequency;
  /** Local time "HH:MM" for daily/weekly schedules. */
  time: string;
  /** Repeat every N hours for frequency='custom'. */
  intervalHours: number;
  lastRunAt: string | null;
  nextRunAt: string | null;
}

const SCHEDULE_KEY = 'checkpointSchedule';

export const DEFAULT_SCHEDULE: CheckpointSchedule = {
  enabled: false,
  frequency: 'daily',
  time: '09:00',
  intervalHours: 24,
  lastRunAt: null,
  nextRunAt: null,
};

export async function getCheckpointSchedule(): Promise<CheckpointSchedule> {
  const s = await kvGet<CheckpointSchedule>(SCHEDULE_KEY);
  return { ...DEFAULT_SCHEDULE, ...(s ?? {}) };
}

function nextTimeOfDay(from: Date, time: string): Date {
  const [h, m] = time.split(':').map((n) => Number(n) || 0);
  const d = new Date(from);
  d.setHours(Math.min(23, Math.max(0, h)), Math.min(59, Math.max(0, m)), 0, 0);
  if (d.getTime() <= from.getTime()) d.setDate(d.getDate() + 1);
  return d;
}

export function computeNextRun(s: CheckpointSchedule, from = new Date()): Date | null {
  if (!s.enabled) return null;
  const base = s.lastRunAt ? new Date(s.lastRunAt) : from;
  if (s.frequency === 'custom') {
    const hours = Math.max(1, Math.min(24 * 30, Math.round(s.intervalHours || 24)));
    return new Date(base.getTime() + hours * 3600_000);
  }
  if (s.frequency === 'weekly') {
    // Every 7 days at the chosen local time, anchored to the last run.
    const anchor = s.lastRunAt ? new Date(s.lastRunAt) : from;
    const candidate = nextTimeOfDay(anchor, s.time);
    const next =
      candidate.getTime() - anchor.getTime() >= 6.5 * 86400_000
        ? candidate
        : new Date(candidate.getTime() + 7 * 86400_000);
    return next.getTime() > from.getTime() ? next : new Date(next.getTime() + 7 * 86400_000);
  }
  return nextTimeOfDay(from, s.time);
}

export async function saveCheckpointSchedule(
  input: Partial<Omit<CheckpointSchedule, 'lastRunAt' | 'nextRunAt'>>
): Promise<CheckpointSchedule> {
  const current = await getCheckpointSchedule();
  const next: CheckpointSchedule = {
    ...current,
    ...input,
    intervalHours: Math.max(
      1,
      Math.min(24 * 30, Math.round(input.intervalHours ?? current.intervalHours))
    ),
  };
  next.nextRunAt = computeNextRun(next)?.toISOString() ?? null;
  await kvSet(SCHEDULE_KEY, next);
  return next;
}

/** Create an 'automatic' checkpoint when the schedule is due. Server retention
 *  keeps the newest 10, so the oldest is pruned automatically. */
export async function runDueCheckpoint(): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  const s = await getCheckpointSchedule();
  if (!s.enabled || !s.nextRunAt) return false;
  if (Date.now() < new Date(s.nextRunAt).getTime()) return false;
  await createCheckpoint('automatic');
  const lastRunAt = nowIso();
  const updated: CheckpointSchedule = { ...s, lastRunAt };
  updated.nextRunAt = computeNextRun(updated)?.toISOString() ?? null;
  await kvSet(SCHEDULE_KEY, updated);
  return true;
}
