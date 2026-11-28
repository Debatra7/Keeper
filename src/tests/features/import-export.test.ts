import { describe, it, expect, beforeEach, vi } from 'vitest';
import { db } from '../../infrastructure/local-store/db';
import {
  saveCollection,
  saveBookmark,
  addToCollection,
  saveList,
} from '../../infrastructure/local-store/writes';
import {
  importManifest,
  importBrowserHtml,
  selectManifestCollections,
  readJsonFile,
  exportWorkspace,
  exportCollection,
  TRANSFER_VERSION,
  type TransferManifest,
} from '../../features/import-export/service';

const TABLES = [
  db.collections,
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

beforeEach(async () => {
  await Promise.all(TABLES.map((t) => t.clear()));
  localStorage.clear();
});

const manifest = (over: Partial<TransferManifest>): TransferManifest => ({
  keeper_transfer_version: TRANSFER_VERSION,
  kind: 'workspace',
  exported_at: new Date().toISOString(),
  ...over,
});

describe('importManifest', () => {
  it('imports collections, bookmarks and memberships', async () => {
    const res = await importManifest(
      manifest({
        collections: [{ id: 'c1', name: 'Imported' }],
        bookmarks: [{ id: 'b1', name: 'Site', url: 'https://site.com' }],
        memberships: [{ collection_id: 'c1', bookmark_id: 'b1', sort_order: 0 }],
      })
    );
    expect(res.collections).toBe(1);
    expect(res.bookmarks).toBe(1);
    const col = await db.collections.toArray();
    const bm = await db.bookmarks.toArray();
    expect(col).toHaveLength(1);
    expect(bm).toHaveLength(1);
    expect(await db.memberships.count()).toBe(1);
  });

  it('dedupes bookmarks by normalized URL and collections by name', async () => {
    await saveBookmark({ name: 'Existing', url: 'https://dup.com/' });
    await saveCollection({ name: 'Existing Col' });
    const res = await importManifest(
      manifest({
        collections: [
          { id: 'c1', name: 'existing col' }, // case-insensitive dup
          { id: 'c2', name: 'New Col' },
        ],
        bookmarks: [
          { id: 'b1', name: 'Dup', url: 'HTTPS://DUP.com' }, // normalizes to same
          { id: 'b2', name: 'Fresh', url: 'https://fresh.com' },
        ],
        memberships: [{ collection_id: 'c1', bookmark_id: 'b1' }],
      })
    );
    expect(res.collections).toBe(1);
    expect(res.bookmarks).toBe(1);
    expect(res.skipped).toBe(2);
    // membership to the duplicate collection still resolves to the existing one
    expect(await db.memberships.count()).toBe(1);
    const m = (await db.memberships.toArray())[0];
    const existingCol = (await db.collections.toArray()).find((c) => c.name === 'Existing Col');
    expect(m.collectionId).toBe(existingCol?.id);
  });

  it('skips tombstoned and invalid rows', async () => {
    const res = await importManifest(
      manifest({
        collections: [
          { id: 'c1', name: 'Dead', deletedAt: '2026-01-01' },
          { id: 'c2', name: '' },
          { id: 'c3', name: 'Live' },
        ],
        bookmarks: [
          { id: 'b1', name: 'Dead', url: 'https://d.com', deleted_at: '2026-01-01' },
          { id: 'b2', name: '', url: 'https://noname.com' },
        ],
      })
    );
    expect(res.collections).toBe(1);
    expect(res.bookmarks).toBe(0);
    expect(res.skipped).toBe(4);
  });

  it('imports widgets, lists, items and themes with id remapping', async () => {
    const res = await importManifest(
      manifest({
        widgets: [{ id: 'w-old', widget_type: 'clock', x: 1, y: 2, width: 200, height: 200 }],
        widget_data: [{ widget_id: 'w-old', data_key: 'cfg', data: { a: 1 } }],
        lists: [{ id: 'l-old', name: 'L' }],
        list_items: [
          { id: 'i1', list_id: 'l-old', title: 'T', url: 'https://i.com', sort_order: 0 },
        ],
        themes: [{ id: 't1', name: 'Theme', theme_data: { bg: '#000' } }],
      })
    );
    expect(res.widgets).toBe(1);
    expect(res.lists).toBe(1);
    expect(res.items).toBe(1);
    expect(res.themes).toBe(1);
    const widget = (await db.widgets.toArray())[0];
    const wd = await db.widgetData.get(`${widget.id}:cfg`);
    expect(wd?.data).toEqual({ a: 1 });
    const item = (await db.listItems.toArray())[0];
    expect(item.listId).toBe((await db.lists.toArray())[0].id);
  });

  it('theme-kind manifest imports a single theme and skips deleted ones', async () => {
    const res = await importManifest(
      manifest({
        kind: 'theme',
        theme: { id: 't1', name: 'Ported', theme_data: { x: 1 } },
      })
    );
    expect(res.themes).toBe(1);
    expect((await db.themes.toArray())[0].name).toBe('Ported');

    const skipped = await importManifest(
      manifest({ kind: 'theme', theme: { name: 'Dead', deletedAt: 'x' } })
    );
    expect(skipped.themes).toBe(0);
    expect(skipped.skipped).toBe(1);
  });
});

describe('importBrowserHtml', () => {
  it('creates collections from folders and dedupes urls', async () => {
    await saveBookmark({ name: 'Old', url: 'https://dup.com' });
    const html = `<DL><p>
      <DT><H3>Folder A</H3>
      <DL><p>
        <DT><A HREF="https://a.com">A</A>
        <DT><A HREF="https://dup.com">Dup</A>
      </DL><p>
      <DT><A HREF="https://root.com">Root</A>
    </DL><p>`;
    const res = await importBrowserHtml(html);
    expect(res.collections).toBe(1);
    expect(res.bookmarks).toBe(2);
    expect(res.skipped).toBe(1);
    const col = (await db.collections.toArray())[0];
    const members = await db.memberships.where('collectionId').equals(col.id).toArray();
    expect(members).toHaveLength(1); // only the non-dup folder bookmark
  });
});

describe('selectManifestCollections', () => {
  it('keeps only selected collections and their bookmarks', () => {
    const m = manifest({
      collections: [
        { id: 'c1', name: 'One' },
        { id: 'c2', name: 'Two' },
      ],
      bookmarks: [
        { id: 'b1', name: 'B1' },
        { id: 'b2', name: 'B2' },
        { id: 'b3', name: 'B3' },
      ],
      memberships: [
        { collection_id: 'c1', bookmark_id: 'b1' },
        { collection_id: 'c2', bookmark_id: 'b2' },
      ],
    });
    const out = selectManifestCollections(m, new Set(['c1']));
    expect(out.collections).toHaveLength(1);
    expect(out.memberships).toHaveLength(1);
    expect((out.bookmarks ?? []).map((b) => (b as { id: string }).id)).toEqual(['b1']);
  });
});

describe('readJsonFile', () => {
  const file = (content: string, name = 'x.json') => new File([content], name);

  it('resolves a valid manifest', async () => {
    const m = manifest({ collections: [] });
    await expect(readJsonFile(file(JSON.stringify(m)))).resolves.toMatchObject({
      keeper_transfer_version: TRANSFER_VERSION,
    });
  });

  it('rejects wrong version and invalid JSON', async () => {
    await expect(
      readJsonFile(file(JSON.stringify({ keeper_transfer_version: 99 })))
    ).rejects.toThrow(/unsupported transfer version/);
    await expect(readJsonFile(file('{oops'))).rejects.toThrow(/invalid JSON/);
  });

  it('rejects oversized files', async () => {
    const f = file('{}');
    Object.defineProperty(f, 'size', { value: 26 * 1024 * 1024 });
    await expect(readJsonFile(f)).rejects.toThrow(/too large/);
  });
});

describe('export manifests', () => {
  let captured: Blob | null = null;
  let clickSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    captured = null;
    clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: vi.fn((b: Blob) => {
          captured = b;
          return 'blob:mock';
        }),
      })
    );
  });

  async function manifestFromDownload(): Promise<TransferManifest> {
    await vi.waitFor(() => expect(captured).not.toBeNull());
    return JSON.parse(await captured!.text()) as TransferManifest;
  }

  it('exportWorkspace includes all live entities and strips kv key', async () => {
    const col = await saveCollection({ name: 'C' });
    const bm = await saveBookmark({ name: 'B', url: 'https://b.com' });
    await addToCollection(bm.id, col.id);
    await saveList({ name: 'L' });
    await exportWorkspace();
    const m = await manifestFromDownload();
    expect(m.kind).toBe('workspace');
    expect(m.collections).toHaveLength(1);
    expect(m.bookmarks).toHaveLength(1);
    expect(m.memberships).toHaveLength(1);
    expect(m.lists).toHaveLength(1);
    expect((m.settings as Record<string, unknown> | undefined)?.key).toBeUndefined();
    clickSpy.mockRestore();
  });

  it('exportCollection scopes to one collection', async () => {
    const c1 = await saveCollection({ name: 'One' });
    const c2 = await saveCollection({ name: 'Two' });
    const b1 = await saveBookmark({ name: 'B1', url: 'https://1.com' });
    const b2 = await saveBookmark({ name: 'B2', url: 'https://2.com' });
    await addToCollection(b1.id, c1.id);
    await addToCollection(b2.id, c2.id);
    await exportCollection(c1.id);
    const m = await manifestFromDownload();
    expect(m.kind).toBe('collection');
    expect(m.collections).toHaveLength(1);
    expect((m.collections![0] as { id: string }).id).toBe(c1.id);
    expect(m.bookmarks).toHaveLength(1);
    clickSpy.mockRestore();
  });

  it('exportCollection throws for unknown id', async () => {
    await expect(exportCollection('missing')).rejects.toThrow(/not found/);
  });
});

describe('parseNetscape edge cases (via service path)', () => {
  it('importBrowserHtml reports parse errors in result', async () => {
    const res = await importBrowserHtml(
      '<DL><p><DT><A HREF="notaurl">Bad</A><DT><A HREF="https://ok.com">OK</A></DL><p>'
    );
    expect(res.bookmarks).toBe(1);
    expect(res.errors.length).toBeGreaterThan(0);
  });
});
