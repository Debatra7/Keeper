import { db } from '../../../infrastructure/local-store/db';
import { isSupabaseConfigured, rpc, supabase } from '../../../infrastructure/supabase/client';
import {
  queueMutation,
  pushMutations,
  withoutMutationActivity,
} from '../../../infrastructure/sync-engine/engine';
import { logActivity } from '../../activity/service';
import { uuid } from '../../../shared/utilities/core';
import type { EntityType } from '../../../shared/types/domain';

// Delete data (Data → Account). Three scopes:
//  - 'local': wipe this device's IndexedDB + web storage and sign out, so a
//    signed-in workspace doesn't immediately re-hydrate. Cloud data is kept.
//  - 'cloud': delete everything server-side — checkpoints, uploaded assets,
//    and the synced workspace (tombstoned via the mutation pipeline). The
//    local device mirrors the emptied cloud after reload.
//  - 'both':  cloud scope + local wipe = full factory reset.
// The account login and profile/settings are always kept.

const ASSET_BUCKET = 'keeper-assets';

export type ResetScope = 'local' | 'cloud' | 'both';

async function authedUid(): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

async function deleteCloudBackups(uid: string): Promise<void> {
  // Checkpoints are the cloud backups (spec §13); asset rows track the files.
  await supabase!.from('keeper_checkpoints').delete().eq('user_id', uid);
  await supabase!.from('keeper_assets').delete().eq('user_id', uid);

  // Uploaded assets live under `<uid>/<assetId>/` in the private bucket.
  const { data: top } = await supabase!.storage.from(ASSET_BUCKET).list(uid, { limit: 1000 });
  for (const folder of top ?? []) {
    if (!folder.name || folder.id) continue; // only recurse into "folders"
    const { data: files } = await supabase!.storage
      .from(ASSET_BUCKET)
      .list(`${uid}/${folder.name}`, { limit: 1000 });
    const paths = (files ?? []).map((f) => `${uid}/${folder.name}/${f.name}`);
    if (paths.length) await supabase!.storage.from(ASSET_BUCKET).remove(paths);
  }
}

const del = (entityType: EntityType, entityId: string, data: Record<string, unknown> = {}) =>
  queueMutation({ mutationId: uuid(), entityType, entityId, op: 'delete', data });

// keeper_apply_mutations requires entity_id to be a uuid (keeper_change_log
// stores it as uuid), but user_data is keyed by a text data_key. The server
// ignores entity_id for user_data deletes (it uses data.data_key), so derive
// a stable uuid from the key — deterministic across retries and devices.
function uuidFromKey(key: string): string {
  const parts: string[] = [];
  for (let round = 0; round < 4; round++) {
    let h = (0x811c9dc5 ^ round) >>> 0;
    for (let i = 0; i < key.length; i++) {
      h = Math.imul(h ^ key.charCodeAt(i), 0x01000193) >>> 0;
    }
    parts.push(h.toString(16).padStart(8, '0'));
  }
  const hex = parts.join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Repair user_data tombstones queued before entityId became a uuid. */
async function repairQueuedUserDataMutations(): Promise<void> {
  const stale = await db.mutations.where('entityType').equals('user_data').toArray();
  for (const m of stale) {
    const key = String(m.data.data_key ?? m.entityId);
    await db.mutations.update(m.mutationId, {
      entityId: uuidFromKey(key),
      data: { ...m.data, data_key: key },
    });
  }
}

/** Tombstone every entity in the server snapshot, then flush the queue. */
async function wipeCloudWorkspace(uid: string): Promise<void> {
  const snap = (await rpc('keeper_workspace_snapshot')) as Record<string, any> | null;
  if (!snap) return;
  const rows = (k: string) => (Array.isArray(snap[k]) ? snap[k] : []) as Record<string, any>[];

  for (const c of rows('collections')) await del('collection', String(c.id));
  for (const b of rows('bookmarks')) await del('bookmark', String(b.id));
  for (const m of rows('memberships')) {
    await del('membership', String(m.bookmark_id), { collection_id: m.collection_id });
  }
  for (const w of rows('widgets')) await del('widget', String(w.id));
  for (const d of rows('widget_data')) {
    await del('widget_data', String(d.widget_id), { data_key: d.data_key });
  }
  for (const l of rows('lists')) await del('list', String(l.id));
  for (const i of rows('list_items')) await del('list_item', String(i.id));
  for (const t of rows('themes')) await del('theme', String(t.id));
  for (const d of rows('user_data')) {
    const key = String(d.data_key);
    await del('user_data', uuidFromKey(key), { data_key: key });
  }

  // Settings aren't tombstoned — the server upserts the whole row — so reset
  // them with an empty upsert. That nulls every field (font size, accent,
  // background, …) and the change-log entry propagates the reset to other
  // devices on their next pull.
  await queueMutation({
    mutationId: uuid(),
    entityType: 'settings',
    entityId: uid,
    op: 'upsert',
    data: {},
  });

  // Older queued user_data tombstones carry the raw data_key as entityId and
  // would keep failing — rewrite them before flushing.
  await repairQueuedUserDataMutations();

  // Flush before touching local state — otherwise queued tombstones are lost
  // and the cloud workspace silently survives the reset.
  const pushed = await pushMutations();
  if (pushed.failed > 0) {
    throw new Error(
      `Could not delete ${pushed.failed} cloud item(s) — check your connection and try again.`
    );
  }
}

export async function factoryReset(scope: ResetScope): Promise<void> {
  const uid = await authedUid();
  await logActivity('factory_reset', `Factory reset — ${scope} data deleted`).catch(() => {});

  if (scope !== 'local' && uid) {
    // Throws if the server can't confirm the deletes; aborts before any
    // local wipe so cloud data is never silently kept.
    await withoutMutationActivity(() => wipeCloudWorkspace(uid));
    await deleteCloudBackups(uid);
    // Pending local mutations would resurrect the just-deleted cloud rows on
    // the next sync — drop them so the cloud stays empty.
    await db.mutations.clear();
  }

  if (scope === 'cloud' && uid) {
    // Settings aren't part of the tombstone wipe; drop the local row too so
    // this device mirrors the reset instead of keeping the old font size/theme.
    await db.settings.delete('self');
  }

  if (scope === 'local' && uid && supabase) {
    // Sign out so the next launch doesn't rehydrate the kept cloud workspace
    // into what should be an empty local store.
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
  }

  if (scope !== 'cloud') {
    await db.delete();
    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch {
      // storage may be unavailable (private mode) — IndexedDB wipe still applies
    }
  }
  window.location.reload();
}
