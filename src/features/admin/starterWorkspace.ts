import { ensureHttpUrl, isHttpUrl, normalizeUrl } from '../../shared/utilities/core';

// Admin-managed starter workspace (categories + bookmarks) copied into new
// anonymous workspaces locally and into new registered accounts server-side.

export interface StarterSite {
  name: string;
  url: string;
}

export interface StarterCategory {
  name: string;
  color: string | null;
  sites: StarterSite[];
}

export const MAX_STARTER_CATEGORIES = 20;
export const MAX_STARTER_SITES_PER_CATEGORY = 50;
export const MAX_STARTER_SITES_TOTAL = 200;

/** Built-in fallback used by the onboarding "start with default workspace"
 *  action when the admin-managed starter workspace is empty. */
export const DEFAULT_STARTER_WORKSPACE: StarterCategory[] = [
  {
    name: 'Essentials',
    color: '#a8b5ff',
    sites: [
      { name: 'YouTube', url: 'https://www.youtube.com' },
      { name: 'Gmail', url: 'https://mail.google.com' },
      { name: 'GitHub', url: 'https://github.com' },
      { name: 'Wikipedia', url: 'https://www.wikipedia.org' },
    ],
  },
  {
    name: 'Reading',
    color: '#10b981',
    sites: [
      { name: 'MDN Web Docs', url: 'https://developer.mozilla.org' },
      { name: 'Hacker News', url: 'https://news.ycombinator.com' },
    ],
  },
];

const cleanText = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, max);
};

const cleanColor = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(trimmed) ? trimmed : null;
};

const cleanUrl = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) return null;
  const normalized = ensureHttpUrl(trimmed);
  if (!isHttpUrl(normalized) || normalized.length > 4096) return null;
  return normalizeUrl(normalized);
};

/** Validate and normalize admin input before it is cached or sent remotely. */
export function sanitizeStarterWorkspace(input: unknown): StarterCategory[] {
  if (!Array.isArray(input)) return [];
  const out: StarterCategory[] = [];
  let totalSites = 0;

  for (const rawCategory of input.slice(0, MAX_STARTER_CATEGORIES)) {
    if (!rawCategory || typeof rawCategory !== 'object' || Array.isArray(rawCategory)) continue;
    const category = rawCategory as Record<string, unknown>;
    const name = cleanText(category.name, 200);
    if (!name) continue;

    const sites: StarterSite[] = [];
    const seenUrls = new Set<string>();
    const rawSites = Array.isArray(category.sites) ? category.sites : [];
    for (const rawSite of rawSites.slice(0, MAX_STARTER_SITES_PER_CATEGORY)) {
      if (totalSites >= MAX_STARTER_SITES_TOTAL) break;
      if (!rawSite || typeof rawSite !== 'object' || Array.isArray(rawSite)) continue;
      const site = rawSite as Record<string, unknown>;
      const siteName = cleanText(site.name, 300);
      const url = cleanUrl(site.url);
      if (!siteName || !url) continue;
      const dedupeKey = normalizeUrl(url);
      if (seenUrls.has(dedupeKey)) continue;
      seenUrls.add(dedupeKey);
      sites.push({
        name: siteName,
        url,
      });
      totalSites++;
    }

    out.push({
      name,
      color: cleanColor(category.color),
      sites,
    });
  }

  return out;
}
