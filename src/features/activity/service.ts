import { supabase } from '../../infrastructure/supabase/client';
import { db } from '../../infrastructure/local-store/db';
import {
  onMutationActivity,
  onSyncState,
  type MutationActivity,
} from '../../infrastructure/sync-engine/engine';
import { track } from '../analytics/service';

// Activity history (spec §15): user-visible events, distinct from the sync
// change log. Minimized payloads; never stores bookmark contents/URLs.
// Retention: entries older than ACTIVITY_RETENTION_DAYS are purged server-side
// on every insert (keeper_activity_log_retention trigger) and opportunistically
// here; users can also clear history manually.

export const ACTIVITY_RETENTION_DAYS = 7;

const retentionCutoff = () =>
  new Date(Date.now() - ACTIVITY_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();

export interface ActivityEvent {
  id: string;
  type: string;
  entityType: string | null;
  summary: string;
  createdAt: string;
}

export async function logActivity(
  type: string,
  summary: string,
  entityType?: string,
  entityId?: string
) {
  if (!supabase) return;
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return;
  await supabase.from('keeper_activity_log').insert({
    user_id: u.user.id,
    event_type: type,
    entity_type: entityType ?? null,
    entity_id: entityId ?? null,
    summary: summary.slice(0, 500),
  });
}

export async function listActivity(limit = 100): Promise<ActivityEvent[]> {
  if (!supabase) return [];
  // Opportunistic retention prune so the UI never shows entries past the window.
  void supabase.from('keeper_activity_log').delete().lt('created_at', retentionCutoff());
  const { data, error } = await supabase
    .from('keeper_activity_log')
    .select('id, event_type, entity_type, summary, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) return [];
  return (data ?? []).map((r: any) => ({
    id: r.id,
    type: r.event_type,
    entityType: r.entity_type,
    summary: r.summary,
    createdAt: r.created_at,
  }));
}

export async function deleteActivityEvent(id: string): Promise<boolean> {
  if (!supabase) return false;
  const { error } = await supabase.from('keeper_activity_log').delete().eq('id', id);
  if (error) throw error;
  return true;
}

export async function clearActivity(): Promise<number> {
  if (!supabase) return 0;
  // PostgREST rejects unfiltered DELETEs ("DELETE requires a WHERE clause"),
  // so bound the wipe to the retention epoch — RLS still scopes it to the
  // caller's own rows.
  const { data, error } = await supabase
    .from('keeper_activity_log')
    .delete()
    .gte('created_at', '1970-01-01T00:00:00Z')
    .select('id');
  if (error) throw error;
  return (data ?? []).length;
}

// ---- local mutation -> activity events ----
// queueMutation emits every local write; we translate the meaningful entity
// operations into history entries and skip noisy/internal ones.

const SKIP_ENTITY_TYPES = new Set(['membership', 'widget_data', 'user_data', 'asset']);
const VERB: Record<string, string> = {
  insert: 'added',
  update: 'updated',
  delete: 'deleted',
  upsert: 'updated',
};

async function entityLabel(e: MutationActivity): Promise<{ noun: string; name: string }> {
  const clip = (s: string | null | undefined) => (s ? `"${s.slice(0, 80)}"` : '');
  try {
    switch (e.entityType) {
      case 'collection': {
        const r = await db.collections.get(e.entityId);
        return { noun: 'Collection', name: clip(r?.name) };
      }
      case 'bookmark': {
        const r = await db.bookmarks.get(e.entityId);
        return { noun: 'Bookmark', name: clip(r?.name) };
      }
      case 'widget': {
        const r = await db.widgets.get(e.entityId);
        return { noun: 'Widget', name: clip(r?.widgetType) };
      }
      case 'list': {
        const r = await db.lists.get(e.entityId);
        return { noun: 'List', name: clip(r?.name) };
      }
      case 'list_item':
        return { noun: 'List item', name: '' };
      case 'theme': {
        const r = await db.themes.get(e.entityId);
        return { noun: 'Theme', name: clip(r?.name) };
      }
      case 'settings':
        return { noun: 'Settings', name: '' };
      case 'profile':
        return { noun: 'Profile', name: '' };
      default:
        return { noun: e.entityType, name: '' };
    }
  } catch {
    return { noun: e.entityType, name: '' };
  }
}

async function recordMutationActivity(e: MutationActivity) {
  if (SKIP_ENTITY_TYPES.has(e.entityType)) return;
  // List-item text edits fire on every keystroke-save; only structural ops matter.
  if (e.entityType === 'list_item' && e.op === 'update') return;
  const { noun, name } = await entityLabel(e);
  const verb = VERB[e.op] ?? e.op;
  await logActivity(`${e.entityType}_${e.op}`, `${noun} ${name} ${verb}`.replace(/\s+/g, ' '));
}

let lastSyncFailureAt = 0;
async function logSyncFailureThrottled(message: string) {
  const now = Date.now();
  if (now - lastSyncFailureAt < 10 * 60_000) return;
  lastSyncFailureAt = now;
  void track('sync_error', { source: 'sync', message: message.slice(0, 200) });
  await logActivity('sync_failed', `Sync failed: ${message.slice(0, 300)}`);
}

let activityLoggingStarted = false;
/** Wire local mutations + sync state into the activity log. Call once at app start. */
export function initActivityLogging() {
  if (activityLoggingStarted) return;
  activityLoggingStarted = true;
  onMutationActivity((e) => void recordMutationActivity(e));
  onSyncState((s) => {
    if (s.status === 'error' && s.lastError) void logSyncFailureThrottled(s.lastError);
  });
}
