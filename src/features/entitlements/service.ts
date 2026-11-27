import { db, kvGet } from '../../infrastructure/local-store/db';
import { rpc, isSupabaseConfigured } from '../../infrastructure/supabase/client';
import { ANONYMOUS_LIMITS } from '../../shared/constants/config';

// Entitlement + anonymous limit enforcement (spec §2, §16, §25).
// Client checks are UX; the server re-enforces inside keeper_apply_mutations.

export interface Limits {
  collections: number; // -1 = unlimited
  bookmarks: number;
  widgets: number;
  lists: number;
  themes: number;
  localBytes: number;
  uploads: boolean;
  checkpoints: boolean;
  cloudSync: boolean;
  collaboration: boolean;
}

export type Resource = 'collections' | 'bookmarks' | 'widgets' | 'lists' | 'themes';

export interface Usage {
  collections: number;
  bookmarks: number;
  widgets: number;
  lists: number;
  themes: number;
  bytes: number;
}

const ENT_MAP: Partial<Record<string, 'collections' | 'bookmarks' | 'widgets'>> = {
  collections: 'collections',
  bookmarks: 'bookmarks',
  widgets: 'widgets',
};

export function anonymousLimits(): Limits {
  return { ...ANONYMOUS_LIMITS };
}

let cached: { at: number; limits: Limits } | null = null;

export async function getLimits(isAnonymous: boolean): Promise<Limits> {
  if (isAnonymous) return anonymousLimits();
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.limits;
  const base: Limits = {
    collections: -1,
    bookmarks: -1,
    widgets: -1,
    lists: -1,
    themes: -1,
    localBytes: 200 * 1024 * 1024,
    uploads: false,
    checkpoints: true,
    cloudSync: true,
    collaboration: false,
  };
  if (!isSupabaseConfigured) return base;
  try {
    const rows = (await rpc('keeper_effective_entitlements', {
      p_user: await currentUserId(),
    })) as { entitlement_key: string; value: Record<string, unknown> }[];
    const out = { ...base };
    for (const r of rows ?? []) {
      const lim = ENT_MAP[r.entitlement_key];
      if (!lim) continue;
      const v = r.value ?? {};
      if (typeof v.limit === 'number') (out as Record<string, unknown>)[lim] = v.limit;
      if (typeof v.enabled === 'boolean') {
        if (r.entitlement_key === 'uploads') out.uploads = v.enabled;
        if (r.entitlement_key === 'checkpoints') out.checkpoints = v.enabled;
      }
      if (r.entitlement_key === 'storage_bytes' && typeof v.limit === 'number') {
        out.localBytes = v.limit;
      }
    }
    cached = { at: Date.now(), limits: out };
    return out;
  } catch {
    return cached?.limits ?? base;
  }
}

async function currentUserId(): Promise<string> {
  return (await kvGet<string>('authUserId')) ?? '';
}

export async function usage(): Promise<Usage> {
  const [collections, bookmarks, widgets, lists, themes] = await Promise.all([
    db.collections.filter((c) => !c.deletedAt).count(),
    db.bookmarks.filter((b) => !b.deletedAt).count(),
    db.widgets.filter((w) => !w.deletedAt).count(),
    db.lists.filter((l) => !l.deletedAt).count(),
    db.themes.filter((t) => !t.deletedAt).count(),
  ]);
  return { collections, bookmarks, widgets, lists, themes, bytes: await estimateBytes() };
}

/** Rough local footprint estimate (spec §25 safeguards). */
export async function estimateBytes(): Promise<number> {
  let total = 0;
  for (const t of [
    db.collections,
    db.bookmarks,
    db.memberships,
    db.widgets,
    db.widgetData,
    db.lists,
    db.listItems,
    db.themes,
    db.userData,
    db.kv,
  ]) {
    const rows = await t.toArray();
    total += new Blob([JSON.stringify(rows)]).size;
  }
  return total;
}

export interface LimitCheck {
  ok: boolean;
  reason?: string;
  /** 0..1 proximity to limit for proactive prompts */
  ratio: number;
}

export async function canCreate(resource: Resource, isAnonymous: boolean): Promise<LimitCheck> {
  const [limits, u] = await Promise.all([getLimits(isAnonymous), usage()]);
  const limit = limits[resource];
  const current = u[resource];
  if (limit >= 0 && current >= limit) {
    return { ok: false, reason: `${resource} limit reached (${limit})`, ratio: 1 };
  }
  // byte quota check for anonymous
  if (isAnonymous && limits.localBytes > 0 && u.bytes >= limits.localBytes * 0.9) {
    return { ok: false, reason: 'Local storage almost full', ratio: 1 };
  }
  const ratio = limit > 0 ? current / limit : 0;
  return { ok: true, ratio };
}

/** Proactive login-prompt trigger: near limits or byte pressure (spec §2.1, §25). */
export async function shouldPromptLogin(
  isAnonymous: boolean
): Promise<{ show: boolean; reason: string }> {
  if (!isAnonymous) return { show: false, reason: '' };
  const [limits, u] = await Promise.all([getLimits(true), usage()]);
  for (const r of ['collections', 'bookmarks', 'widgets', 'lists', 'themes'] as Resource[]) {
    const limit = limits[r];
    if (limit > 0 && u[r] / limit >= 0.8) {
      return { show: true, reason: `You're near the anonymous ${r} limit (${u[r]}/${limit}).` };
    }
  }
  if (u.bytes >= limits.localBytes * 0.75) {
    return {
      show: true,
      reason: 'Local storage is filling up. Sign in to keep your workspace safe in the cloud.',
    };
  }
  return { show: false, reason: '' };
}
