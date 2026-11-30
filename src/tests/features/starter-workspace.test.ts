import { describe, it, expect, beforeEach } from 'vitest';
import { db, kvGet, kvSet } from '../../infrastructure/local-store/db';
import { sanitizeStarterWorkspace } from '../../features/admin/starterWorkspace';
import {
  ensureAnonymousStarterWorkspace,
  prepareAnonymousStarterWorkspaceForSignIn,
  startWithDefaultWorkspace,
} from '../../features/workspace/services/starterWorkspace';
import { ANON_DATA_MARKER, WORKSPACE_OWNER_KEY } from '../../shared/constants/config';
import type { SiteConfig } from '../../features/admin/types';

const TABLES = [
  db.categories,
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

const starterConfig = {
  starterWorkspace: [
    {
      name: 'Start here',
      color: '#123456',
      sites: [
        { name: 'Example', url: 'example.com' },
        { name: 'Docs', url: 'https://developer.mozilla.org' },
        { name: 'Example again', url: 'https://example.com/' },
      ],
    },
    {
      name: 'Second',
      color: null,
      sites: [{ name: 'Wiki', url: 'wikipedia.org' }],
    },
  ],
} satisfies Pick<SiteConfig, 'starterWorkspace'>;

beforeEach(async () => {
  await Promise.all(TABLES.map((t) => t.clear()));
});

describe('sanitizeStarterWorkspace', () => {
  it('normalizes URLs, rejects non-http schemes, and dedupes within a category', () => {
    const result = sanitizeStarterWorkspace([
      {
        name: 'Category',
        sites: [
          { name: 'A', url: 'example.com' },
          { name: 'B', url: 'ftp://example.com/file' },
          { name: 'C', url: 'https://example.com/docs' },
        ],
      },
    ]);
    expect(result).toHaveLength(1);
    expect(result[0].sites.map((s) => s.url)).toEqual([
      'https://example.com',
      'https://example.com/docs',
    ]);
  });

  it('returns an empty list for disabled or malformed config', () => {
    expect(sanitizeStarterWorkspace(undefined)).toEqual([]);
    expect(sanitizeStarterWorkspace([{ sites: [] }])).toEqual([]);
  });
});

describe('anonymous starter workspace', () => {
  it('seeds categories, bookmarks, and memberships once', async () => {
    expect(await ensureAnonymousStarterWorkspace(starterConfig)).toBe(true);

    const categories = (await db.categories.toArray()).sort(
      (a, b) => a.sortOrder - b.sortOrder
    );
    const bookmarks = await db.bookmarks.toArray();
    const memberships = await db.memberships.toArray();
    expect(categories.map((c) => c.name)).toEqual(['Start here', 'Second']);
    expect(bookmarks).toHaveLength(3); // example.com deduped within the category
    expect(memberships).toHaveLength(3);
    expect(memberships.map((m) => m.sortOrder).sort()).toEqual([0, 0, 1]);
    expect(await db.mutations.count()).toBe(0);
    expect(await kvGet('starterWorkspaceSeed')).toBeTruthy();
    expect(await kvGet(ANON_DATA_MARKER)).toBe(true);

    expect(await ensureAnonymousStarterWorkspace(starterConfig)).toBe(false);
    expect(await db.categories.count()).toBe(2);
  });

  it('does not seed over existing content or an account-owned workspace', async () => {
    await db.categories.put({
      id: 'existing',
      name: 'Mine',
      sortOrder: 0,
      isPinned: false,
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    });
    expect(await ensureAnonymousStarterWorkspace(starterConfig)).toBe(false);
    await db.categories.clear();

    await kvSet(WORKSPACE_OWNER_KEY, 'user-1');
    expect(await ensureAnonymousStarterWorkspace(starterConfig)).toBe(false);
    await db.kv.delete(WORKSPACE_OWNER_KEY);

    await kvSet('authUserId', 'user-1');
    expect(await ensureAnonymousStarterWorkspace(starterConfig)).toBe(false);
  });

  it('startWithDefaultWorkspace seeds built-in defaults when admin config is empty', async () => {
    expect(await startWithDefaultWorkspace({ starterWorkspace: [] })).toBe(true);

    const categories = (await db.categories.toArray()).sort(
      (a, b) => a.sortOrder - b.sortOrder
    );
    expect(categories.map((c) => c.name)).toEqual(['Essentials', 'Reading']);
    expect(await db.bookmarks.count()).toBe(6);
    expect(await db.memberships.count()).toBe(6);
    expect(await kvGet('starterWorkspaceSeed')).toBeTruthy();

    // Second invocation is a no-op — the workspace already has content.
    expect(await startWithDefaultWorkspace({ starterWorkspace: [] })).toBe(false);
    expect(await db.categories.count()).toBe(2);
  });

  it('removes anonymous starter rows before account sign-in', async () => {
    await ensureAnonymousStarterWorkspace(starterConfig);
    const seededCategories = await db.categories.toArray();
    expect(seededCategories).toHaveLength(2);

    await prepareAnonymousStarterWorkspaceForSignIn();

    expect(await db.categories.count()).toBe(0);
    expect(await db.bookmarks.count()).toBe(0);
    expect(await db.memberships.count()).toBe(0);
    expect(await kvGet('starterWorkspaceSeed')).toBeUndefined();
  });
});
