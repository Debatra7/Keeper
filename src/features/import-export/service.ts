import { db } from '../../infrastructure/local-store/db';
import {
  saveCategory,
  saveBookmark,
  addToCategory,
  saveList,
  saveListItem,
  saveTheme,
  saveSettings,
  saveWidget,
  saveWidgetData,
  setMembershipState,
} from '../../infrastructure/local-store/writes';
import { parseNetscape, type ParseResult } from './netscape';
import { nowIso, normalizeUrl } from '../../shared/utilities/core';
import { withoutMutationActivity } from '../../infrastructure/sync-engine/engine';
import { logActivity } from '../activity/service';

// Import/export service (spec §11). Portable JSON manifests are versioned,
// size-limited and validated; browser import supports Netscape HTML.

export const TRANSFER_VERSION = 1;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

export interface TransferManifest {
  keeper_transfer_version: number;
  kind: 'workspace' | 'category' | 'theme';
  exported_at: string;
  app_version?: string;
  categories?: unknown[];
  /** Legacy key from pre-rename exports; accepted on import only. */
  collections?: unknown[];
  bookmarks?: unknown[];
  memberships?: unknown[];
  widgets?: unknown[];
  widget_data?: unknown[];
  lists?: unknown[];
  list_items?: unknown[];
  themes?: unknown[];
  settings?: unknown;
  theme?: unknown;
}

function download(filename: string, content: string, mime = 'application/json') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ---------- workspace export ----------
export async function exportWorkspace(): Promise<void> {
  const settingsRow = await db.settings.get('self');
  const settings = settingsRow ? (({ key: _k, ...rest }) => rest)(settingsRow) : undefined;
  const manifest: TransferManifest = {
    keeper_transfer_version: TRANSFER_VERSION,
    kind: 'workspace',
    exported_at: nowIso(),
    categories: await db.categories.filter((c) => !c.deletedAt).toArray(),
    bookmarks: await db.bookmarks.filter((b) => !b.deletedAt).toArray(),
    memberships: await db.memberships.filter((m) => !m.deletedAt).toArray(),
    widgets: await db.widgets.filter((w) => !w.deletedAt).toArray(),
    widget_data: await db.widgetData.toArray(),
    lists: await db.lists.filter((l) => !l.deletedAt).toArray(),
    list_items: await db.listItems.filter((i) => !i.deletedAt).toArray(),
    themes: await db.themes.filter((t) => !t.deletedAt).toArray(),
    settings,
  };
  download(`keeper-workspace-${Date.now()}.json`, JSON.stringify(manifest, null, 2));
  void logActivity('export_completed', 'Exported workspace backup');
}

// ---------- category export (portable: membership + bookmark payloads) ----------
export async function exportCategory(categoryId: string): Promise<void> {
  const col = await db.categories.get(categoryId);
  if (!col) throw new Error('category not found');
  const ms = await db.memberships
    .where('categoryId')
    .equals(categoryId)
    .filter((m) => !m.deletedAt)
    .toArray();
  const bmap = new Map((await db.bookmarks.toArray()).map((b) => [b.id, b]));
  const bookmarks = ms
    .map((m) => bmap.get(m.bookmarkId))
    .filter((b): b is NonNullable<typeof b> => Boolean(b) && !b!.deletedAt);
  const manifest: TransferManifest = {
    keeper_transfer_version: TRANSFER_VERSION,
    kind: 'category',
    exported_at: nowIso(),
    categories: [col],
    bookmarks,
    memberships: ms,
  };
  download(
    `keeper-category-${col.name.replace(/[^\w-]+/g, '_')}.json`,
    JSON.stringify(manifest, null, 2)
  );
  void logActivity('export_completed', `Exported category "${col.name.slice(0, 80)}"`);
}

// ---------- multi-category export ----------
export async function exportCategories(categoryIds: string[]): Promise<void> {
  const cols = (await Promise.all(categoryIds.map((id) => db.categories.get(id)))).filter(
    (c): c is NonNullable<typeof c> => Boolean(c) && !c!.deletedAt
  );
  if (cols.length === 0) throw new Error('no categories selected');
  const colIds = new Set(cols.map((c) => c.id));
  const ms = (await db.memberships.toArray()).filter(
    (m) => !m.deletedAt && colIds.has(m.categoryId)
  );
  const bmIds = new Set(ms.map((m) => m.bookmarkId));
  const bmap = new Map(
    (await db.bookmarks.toArray()).filter((b) => !b.deletedAt).map((b) => [b.id, b])
  );
  const bookmarks = [...bmIds].map((id) => bmap.get(id)).filter(Boolean);
  const manifest: TransferManifest = {
    keeper_transfer_version: TRANSFER_VERSION,
    kind: 'category',
    exported_at: nowIso(),
    categories: cols,
    bookmarks,
    memberships: ms,
  };
  const filename =
    cols.length === 1
      ? `keeper-category-${cols[0].name.replace(/[^\w-]+/g, '_')}.json`
      : `keeper-categories-${cols.length}.json`;
  download(filename, JSON.stringify(manifest, null, 2));
  void logActivity(
    'export_completed',
    cols.length === 1
      ? `Exported category "${cols[0].name.slice(0, 80)}"`
      : `Exported ${cols.length} categories`
  );
}

const colKey = (raw: Record<string, any>) => String(raw.id ?? raw.name ?? '');
const memColId = (raw: Record<string, any>) =>
  String(raw.category_id ?? raw.categoryId ?? raw.collection_id ?? raw.collectionId ?? '');
export const manifestCategories = (m: TransferManifest) =>
  asArray<Record<string, any>>(m.categories ?? m.collections);
const memBmId = (raw: Record<string, any>) => String(raw.bookmark_id ?? raw.bookmarkId ?? '');

/** Keep only the chosen categories (and their memberships/bookmarks) in a manifest. */
export function selectManifestCategories(
  manifest: TransferManifest,
  keep: Set<string>
): TransferManifest {
  const cols = manifestCategories(manifest).filter((c) => keep.has(colKey(c)));
  const colIds = new Set(cols.map((c) => String(c.id)).filter(Boolean));
  const memberships = asArray<Record<string, any>>(manifest.memberships).filter((m) =>
    colIds.has(memColId(m))
  );
  const bmIds = new Set(memberships.map(memBmId).filter(Boolean));
  // List items can reference bookmarks that aren't in any kept membership.
  for (const item of asArray<Record<string, any>>(manifest.list_items)) {
    const ref = item.bookmark_id ?? item.bookmarkId;
    if (ref) bmIds.add(String(ref));
  }
  const bookmarks = asArray<Record<string, any>>(manifest.bookmarks).filter((b) =>
    bmIds.has(String(b.id))
  );
  return { ...manifest, categories: cols, memberships, bookmarks };
}

// ---------- theme export ----------
export async function exportTheme(themeId: string): Promise<void> {
  const t = await db.themes.get(themeId);
  if (!t) throw new Error('theme not found');
  const manifest: TransferManifest = {
    keeper_transfer_version: TRANSFER_VERSION,
    kind: 'theme',
    exported_at: nowIso(),
    theme: t,
  };
  download(
    `keeper-theme-${t.name.replace(/[^\w-]+/g, '_')}.json`,
    JSON.stringify(manifest, null, 2)
  );
  void logActivity('export_completed', `Exported theme "${t.name.slice(0, 80)}"`);
}

// ---------- import ----------
export interface ImportResult {
  categories: number;
  bookmarks: number;
  widgets: number;
  lists: number;
  items: number;
  themes: number;
  skipped: number;
  errors: string[];
}

export function readJsonFile(file: File): Promise<TransferManifest> {
  return new Promise((resolve, reject) => {
    if (file.size > MAX_FILE_BYTES) return reject(new Error('file too large (max 25 MB)'));
    const r = new FileReader();
    r.onload = () => {
      try {
        const j = JSON.parse(String(r.result)) as TransferManifest;
        if (j.keeper_transfer_version !== TRANSFER_VERSION) {
          return reject(new Error(`unsupported transfer version: ${j.keeper_transfer_version}`));
        }
        resolve(j);
      } catch {
        reject(new Error('invalid JSON'));
      }
    };
    r.onerror = () => reject(new Error('read failed'));
    r.readAsText(file);
  });
}

function asArray<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

/** Merge a manifest into the local workspace with URL/name dedupe (spec §11.3). */
async function importManifestInner(manifest: TransferManifest): Promise<ImportResult> {
  const res: ImportResult = {
    categories: 0,
    bookmarks: 0,
    widgets: 0,
    lists: 0,
    items: 0,
    themes: 0,
    skipped: 0,
    errors: [],
  };

  // index existing for dedupe
  const existingBmUrls = new Set((await db.bookmarks.toArray()).map((b) => normalizeUrl(b.url)));
  const existingColNames = new Set(
    (await db.categories.toArray()).map((c) => c.name.trim().toLowerCase())
  );
  const colIdMap = new Map<string, string>();
  const bmIdMap = new Map<string, string>();
  const widgetIdMap = new Map<string, string>();
  const listIdMap = new Map<string, string>();

  if (manifest.kind === 'theme' && manifest.theme) {
    const t = manifest.theme as {
      id?: string;
      name: string;
      theme_data?: Record<string, unknown>;
      themeData?: Record<string, unknown>;
      deletedAt?: string | null;
      deleted_at?: string | null;
    };
    if (t.deletedAt ?? t.deleted_at) {
      res.skipped++;
      return res;
    }
    await saveTheme({
      name: t.name ?? 'Imported theme',
      themeData: t.theme_data ?? t.themeData ?? {},
    });
    res.themes = 1;
    return res;
  }

  for (const raw of manifestCategories(manifest)) {
    if (raw.deletedAt ?? raw.deleted_at) {
      res.skipped++;
      continue;
    }
    const name = String(raw.name ?? '').trim();
    if (!name) {
      res.skipped++;
      continue;
    }
    if (existingColNames.has(name.toLowerCase())) {
      const existing = (await db.categories.toArray()).find(
        (c) => c.name.trim().toLowerCase() === name.toLowerCase()
      );
      if (existing && raw.id) colIdMap.set(raw.id, existing.id);
      res.skipped++;
      continue;
    }
    const row = await saveCategory({
      name,
      description: raw.description ?? null,
      color: raw.color ?? null,
      sortOrder: Number(raw.sort_order ?? raw.sortOrder ?? res.categories),
      isPinned: Boolean(raw.is_pinned ?? raw.isPinned),
    });
    if (raw.id) colIdMap.set(raw.id, row.id);
    existingColNames.add(name.toLowerCase());
    res.categories++;
  }

  for (const raw of asArray<Record<string, any>>(manifest.bookmarks)) {
    if (raw.deletedAt ?? raw.deleted_at) {
      res.skipped++;
      continue;
    }
    const url = String(raw.url ?? '');
    const name = String(raw.name ?? url).trim();
    if (!url || !name) {
      res.skipped++;
      continue;
    }
    const norm = normalizeUrl(url);
    if (existingBmUrls.has(norm)) {
      const existing = (await db.bookmarks.toArray()).find((b) => normalizeUrl(b.url) === norm);
      if (existing && raw.id) bmIdMap.set(raw.id, existing.id);
      res.skipped++;
      continue;
    }
    const row = await saveBookmark({
      name,
      url,
      description: raw.description ?? null,
      notes: raw.notes ?? null,
      tags: Array.isArray(raw.tags) ? raw.tags : [],
      metadata: raw.metadata ?? {},
    });
    if (raw.id) bmIdMap.set(raw.id, row.id);
    existingBmUrls.add(norm);
    res.bookmarks++;
  }

  for (const raw of asArray<Record<string, any>>(manifest.memberships)) {
    if (raw.deletedAt ?? raw.deleted_at) {
      res.skipped++;
      continue;
    }
    const cid = colIdMap.get(memColId(raw)) ?? memColId(raw);
    const bid = bmIdMap.get(memBmId(raw)) ?? memBmId(raw);
    const [col, bm] = await Promise.all([db.categories.get(cid), db.bookmarks.get(bid)]);
    if (!col || !bm || col.deletedAt || bm.deletedAt) {
      res.skipped++;
      continue;
    }
    await addToCategory(bid, cid, Number(raw.sort_order ?? raw.sortOrder ?? 0));
    if (raw.is_pinned ?? raw.isPinned) {
      await setMembershipState(bid, cid, { isPinned: true });
    }
  }

  for (const raw of asArray<Record<string, any>>(manifest.widgets)) {
    if (raw.deletedAt ?? raw.deleted_at) {
      res.skipped++;
      continue;
    }
    try {
      const row = await saveWidget({
        widgetType: raw.widget_type ?? raw.widgetType ?? 'notes',
        x: Number(raw.x ?? 0),
        y: Number(raw.y ?? 0),
        width: Number(raw.width ?? 240),
        height: Number(raw.height ?? 180),
        sortOrder: Number(raw.sort_order ?? raw.sortOrder ?? 0),
        isLocked: Boolean(raw.is_locked ?? raw.isLocked),
        layout: raw.layout ?? {},
        config: raw.config ?? {},
      });
      if (raw.id) widgetIdMap.set(String(raw.id), row.id);
      res.widgets++;
    } catch {
      res.errors.push('widget skipped');
      res.skipped++;
    }
  }

  // Widget data rows key off the widget id, which is remapped on import.
  for (const raw of asArray<Record<string, any>>(manifest.widget_data)) {
    const rawWid = String(raw.widget_id ?? raw.widgetId ?? '');
    const wid = widgetIdMap.get(rawWid) ?? rawWid;
    const w = await db.widgets.get(wid);
    const dataKey = String(raw.data_key ?? raw.dataKey ?? 'data');
    const data = raw.data;
    if (!w || w.deletedAt || !data || typeof data !== 'object') {
      res.skipped++;
      continue;
    }
    await saveWidgetData(wid, dataKey, data as Record<string, unknown>);
  }

  for (const raw of asArray<Record<string, any>>(manifest.lists)) {
    if (raw.deletedAt ?? raw.deleted_at) {
      res.skipped++;
      continue;
    }
    const row = await saveList({
      name: String(raw.name ?? 'Imported list'),
      config: raw.config ?? {},
    });
    if (raw.id) listIdMap.set(String(raw.id), row.id);
    res.lists++;
  }
  for (const raw of asArray<Record<string, any>>(manifest.list_items)) {
    if (raw.deletedAt ?? raw.deleted_at) {
      res.skipped++;
      continue;
    }
    const listRaw = String(raw.list_id ?? raw.listId ?? '');
    const listId = listIdMap.get(listRaw) ?? listRaw;
    const list = await db.lists.get(listId);
    if (!list || list.deletedAt) {
      res.skipped++;
      continue;
    }
    const bmRaw = raw.bookmark_id ?? raw.bookmarkId;
    let bookmarkId = bmRaw ? (bmIdMap.get(String(bmRaw)) ?? String(bmRaw)) : null;
    if (bookmarkId && !(await db.bookmarks.get(bookmarkId))) bookmarkId = null;
    await saveListItem({
      listId,
      bookmarkId,
      url: raw.url ?? null,
      title: String(raw.title ?? 'Item'),
      description: raw.description ?? null,
      sortOrder: Number(raw.sort_order ?? raw.sortOrder ?? 0),
    });
    res.items++;
  }

  for (const raw of asArray<Record<string, any>>(manifest.themes)) {
    if (raw.deletedAt ?? raw.deleted_at) {
      res.skipped++;
      continue;
    }
    await saveTheme({
      name: String(raw.name ?? 'Imported theme'),
      themeData: raw.theme_data ?? raw.themeData ?? {},
    });
    res.themes++;
  }

  if (manifest.settings) {
    const s = manifest.settings as Record<string, any>;
    await saveSettings({
      accentColor: s.accent_color ?? s.accentColor ?? undefined,
      backgroundMode: s.background_mode ?? s.backgroundMode ?? undefined,
      backgroundColor1: s.background_color_1 ?? s.backgroundColor1 ?? undefined,
      backgroundColor2: s.background_color_2 ?? s.backgroundColor2 ?? undefined,
      backgroundColors: s.background_colors ?? s.backgroundColors ?? undefined,
      fontFamily: s.font_family ?? s.fontFamily ?? undefined,
      uiSize: s.ui_size ?? s.uiSize ?? undefined,
      locale: s.locale ?? undefined,
      timezone: s.timezone ?? undefined,
      timeFormat: s.time_format ?? s.timeFormat ?? undefined,
      dateStyle: s.date_style ?? s.dateStyle ?? undefined,
    });
  }

  return res;
}

function importSummary(res: ImportResult): string {
  const parts = [
    res.categories && `${res.categories} categories`,
    res.bookmarks && `${res.bookmarks} bookmarks`,
    res.widgets && `${res.widgets} widgets`,
    res.lists && `${res.lists} lists`,
    res.items && `${res.items} list items`,
    res.themes && `${res.themes} themes`,
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'no new items';
}

export async function importManifest(manifest: TransferManifest): Promise<ImportResult> {
  const res = await withoutMutationActivity(() => importManifestInner(manifest));
  void logActivity('import_completed', `Imported ${importSummary(res)}`);
  return res;
}

/** Browser import: Netscape HTML -> categories mirroring top-level folders. */
async function importBrowserHtmlInner(html: string): Promise<ImportResult> {
  const parsed: ParseResult = parseNetscape(html);
  const res: ImportResult = {
    categories: 0,
    bookmarks: 0,
    widgets: 0,
    lists: 0,
    items: 0,
    themes: 0,
    skipped: 0,
    errors: parsed.errors,
  };
  const colCache = new Map<string, string>(); // folderPath joined -> categoryId
  const existingColNames = new Set(
    (await db.categories.toArray()).map((c) => c.name.trim().toLowerCase())
  );
  const existingBmUrls = new Set((await db.bookmarks.toArray()).map((b) => normalizeUrl(b.url)));

  for (const bp of parsed.bookmarks) {
    const folderName = bp.folderPath[bp.folderPath.length - 1];
    let categoryId: string | undefined;
    if (folderName) {
      const key = bp.folderPath.join('/');
      categoryId = colCache.get(key);
      if (!categoryId) {
        if (existingColNames.has(folderName.toLowerCase())) {
          const existing = (await db.categories.toArray()).find(
            (c) => c.name.trim().toLowerCase() === folderName.toLowerCase()
          );
          categoryId = existing?.id;
        } else {
          const col = await saveCategory({ name: folderName.slice(0, 200) });
          categoryId = col.id;
          existingColNames.add(folderName.toLowerCase());
          res.categories++;
        }
        if (categoryId) colCache.set(key, categoryId);
      }
    }
    if (existingBmUrls.has(normalizeUrl(bp.url))) {
      res.skipped++;
      continue;
    }
    const bm = await saveBookmark({
      name: bp.name || bp.url,
      url: bp.url,
      description: bp.description ?? null,
    });
    existingBmUrls.add(normalizeUrl(bp.url));
    if (categoryId) await addToCategory(bm.id, categoryId);
    res.bookmarks++;
  }
  return res;
}

export async function importBrowserHtml(html: string): Promise<ImportResult> {
  const res = await withoutMutationActivity(() => importBrowserHtmlInner(html));
  void logActivity('import_completed', `Imported from browser bookmarks: ${importSummary(res)}`);
  return res;
}
