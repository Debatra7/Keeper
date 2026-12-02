import { db, kvDelete, kvGet, kvSet, membershipKey } from '../../../infrastructure/local-store/db';
import { ANON_DATA_MARKER, ANONYMOUS_LIMITS, WORKSPACE_OWNER_KEY } from '../../../shared/constants/config';
import { normalizeUrl, nowIso, uuid } from '../../../shared/utilities/core';
import type { SiteConfig } from '../../admin/types';
import {
  DEFAULT_STARTER_WORKSPACE,
  MAX_STARTER_CATEGORIES,
  sanitizeStarterWorkspace,
  type StarterCategory,
} from '../../admin/starterWorkspace';
import { addToCategory, saveBookmark, saveCategory } from '../../../infrastructure/local-store/writes';

// Starter workspace seeding. Registered accounts are seeded server-side by a
// database trigger when auth.users is created; this service covers the
// anonymous/local-first path and cleans those rows up before account merge.
// Rows are written straight to Dexie (never through the mutation queue) so a
// sign-in landing mid-seed can't leak starter content into the sync outbox.

const SEED_KEY = 'starterWorkspaceSeed';

interface StarterSeedRecord {
  owner: 'anonymous';
  categoryIds: string[];
  bookmarkIds: string[];
  membershipKeys: string[];
  seededAt: string;
}

async function deleteSeedRows(record: StarterSeedRecord): Promise<void> {
  const categoryIds = new Set(record.categoryIds);
  const bookmarkIds = new Set(record.bookmarkIds);
  const memberships = await db.memberships.toArray();
  await Promise.all(
    memberships
      .filter((m) => categoryIds.has(m.categoryId) || bookmarkIds.has(m.bookmarkId))
      .map((m) => (m.key ? db.memberships.delete(m.key) : Promise.resolve()))
  );
  await Promise.all([
    db.categories.bulkDelete(record.categoryIds),
    db.bookmarks.bulkDelete(record.bookmarkIds),
  ]);
}

async function workspaceHasContent(): Promise<boolean> {
  const [categories, bookmarks, memberships] = await Promise.all([
    db.categories.filter((c) => !c.deletedAt).count(),
    db.bookmarks.filter((b) => !b.deletedAt).count(),
    db.memberships.filter((m) => !m.deletedAt).count(),
  ]);
  return categories + bookmarks + memberships > 0;
}

function capAnonymousCategories(categories: StarterCategory[]): StarterCategory[] {
  const categoryBudget = Math.min(MAX_STARTER_CATEGORIES, ANONYMOUS_LIMITS.categories);
  return categories.slice(0, categoryBudget);
}

let anonymousSeedInFlight: Promise<boolean> | null = null;

/** Seed the admin-configured starter categories into an empty anonymous workspace. */
export function ensureAnonymousStarterWorkspace(
  config: Pick<SiteConfig, 'starterWorkspace'>
): Promise<boolean> {
  // StrictMode/re-renders can call this twice before the seed marker lands.
  if (!anonymousSeedInFlight) {
    anonymousSeedInFlight = ensureAnonymousStarterWorkspaceInner(config)
      .catch((err) => {
        console.error('Failed to seed starter workspace:', err);
        return false;
      })
      .finally(() => {
        anonymousSeedInFlight = null;
      });
  }
  return anonymousSeedInFlight;
}

async function ensureAnonymousStarterWorkspaceInner(
  config: Pick<SiteConfig, 'starterWorkspace'>
): Promise<boolean> {
  const [authUserId, owner, existingSeed] = await Promise.all([
    kvGet<string>('authUserId'),
    kvGet<string>(WORKSPACE_OWNER_KEY),
    kvGet<StarterSeedRecord>(SEED_KEY),
  ]);
  if (authUserId || (owner && owner !== 'anonymous') || existingSeed) return false;
  if (await workspaceHasContent()) return false;

  const categories = capAnonymousCategories(sanitizeStarterWorkspace(config.starterWorkspace));
  if (!categories.length) return false;
  return seedStarterRows(categories);
}

/** Write starter rows straight to Dexie (never through the mutation queue) so
 *  a sign-in landing mid-seed can't leak starter content into the sync outbox. */
async function seedStarterRows(categories: StarterCategory[]): Promise<boolean> {
  const record: StarterSeedRecord = {
    owner: 'anonymous',
    categoryIds: [],
    bookmarkIds: [],
    membershipKeys: [],
    seededAt: nowIso(),
  };
  const bookmarkBudget = ANONYMOUS_LIMITS.bookmarks;
  const bookmarksByUrl = new Map<string, string>();
  const now = nowIso();

  try {
    let bookmarkCount = 0;
    for (let categoryIndex = 0; categoryIndex < categories.length; categoryIndex++) {
      if (bookmarkCount >= bookmarkBudget) break;
      const category = categories[categoryIndex];
      const categoryId = uuid();
      await db.categories.put({
        id: categoryId,
        name: category.name,
        color: category.color,
        sortOrder: categoryIndex,
        isPinned: false,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      });
      record.categoryIds.push(categoryId);

      let siteIndex = 0;
      for (const site of category.sites) {
        if (bookmarkCount >= bookmarkBudget) break;
        const urlKey = normalizeUrl(site.url);
        let bookmarkId = bookmarksByUrl.get(urlKey);
        if (!bookmarkId) {
          bookmarkId = uuid();
          await db.bookmarks.put({
            id: bookmarkId,
            name: site.name,
            url: site.url,
            tags: [],
            metadata: {},
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          });
          bookmarksByUrl.set(urlKey, bookmarkId);
          record.bookmarkIds.push(bookmarkId);
          bookmarkCount++;
        }
        const key = membershipKey(categoryId, bookmarkId);
        await db.memberships.put({
          key,
          categoryId,
          bookmarkId,
          sortOrder: siteIndex,
          isPinned: false,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        });
        record.membershipKeys.push(key);
        siteIndex++;
      }
    }
    await kvSet(ANON_DATA_MARKER, true);
    await kvSet(SEED_KEY, record);
    return true;
  } catch (err) {
    await deleteSeedRows(record).catch(() => {});
    console.error('Failed to seed starter workspace:', err);
    return false;
  }
}

/** Onboarding "start with default workspace" action. Uses the admin-configured
 *  starter workspace, falling back to the built-in defaults when none is
 *  configured. Anonymous workspaces get the same direct-Dexie seed as
 *  auto-seeding (rows are removed again on sign-in); signed-in workspaces
 *  write through the normal helpers so the starter content queues mutations
 *  and syncs to the account. */
export async function startWithDefaultWorkspace(
  config: Pick<SiteConfig, 'starterWorkspace'>
): Promise<boolean> {
  const configured = sanitizeStarterWorkspace(config.starterWorkspace);
  const fallback = configured.length ? configured : DEFAULT_STARTER_WORKSPACE;

  if (await kvGet<string>('authUserId')) {
    if (await workspaceHasContent()) return false;
    const categories = fallback.slice(0, MAX_STARTER_CATEGORIES);
    if (!categories.length) return false;
    const bookmarksByUrl = new Map<string, string>();
    for (let categoryIndex = 0; categoryIndex < categories.length; categoryIndex++) {
      const starter = categories[categoryIndex];
      const category = await saveCategory({
        name: starter.name,
        color: starter.color,
        sortOrder: categoryIndex,
      });
      let siteIndex = 0;
      for (const site of starter.sites) {
        const urlKey = normalizeUrl(site.url);
        let bookmarkId = bookmarksByUrl.get(urlKey);
        if (!bookmarkId) {
          bookmarkId = (await saveBookmark({ name: site.name, url: site.url })).id;
          bookmarksByUrl.set(urlKey, bookmarkId);
        }
        await addToCategory(bookmarkId, category.id, siteIndex++);
      }
    }
    return true;
  }

  // Wait out any in-flight auto-seed, then re-check the guards — a completed
  // seed (or pre-existing content) means there is nothing left to do.
  if (anonymousSeedInFlight) await anonymousSeedInFlight;
  const [owner, existingSeed] = await Promise.all([
    kvGet<string>(WORKSPACE_OWNER_KEY),
    kvGet<StarterSeedRecord>(SEED_KEY),
  ]);
  if ((owner && owner !== 'anonymous') || existingSeed) return false;
  if (await workspaceHasContent()) return false;
  return seedStarterRows(capAnonymousCategories(fallback));
}

/** Remove anonymous starter rows before sign-in hydration/merge evaluation. */
export async function prepareAnonymousStarterWorkspaceForSignIn(): Promise<void> {
  // A seed may still be writing when the user signs in; let it finish so the
  // marker/rows exist before we decide whether local data needs a merge.
  if (anonymousSeedInFlight) await anonymousSeedInFlight;
  const record = await kvGet<StarterSeedRecord>(SEED_KEY);
  if (!record || record.owner !== 'anonymous') return;
  await deleteSeedRows(record);
  await kvDelete(SEED_KEY);
}
