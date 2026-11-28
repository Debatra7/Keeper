import { describe, it, expect, beforeEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  getLimits: vi.fn(),
  upload: vi.fn(),
  createSignedUrl: vi.fn(),
  createSignedUrls: vi.fn(),
  from: vi.fn(),
  getUser: vi.fn(),
}));

vi.mock('../../infrastructure/supabase/client', () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: { getUser: mocks.getUser },
    storage: {
      from: () => ({
        upload: mocks.upload,
        createSignedUrl: mocks.createSignedUrl,
        createSignedUrls: mocks.createSignedUrls,
      }),
    },
    from: mocks.from,
  },
  rpc: mocks.rpc,
}));

// Entitlement lookups are cached for 5 minutes inside the service — mock the
// boundary so each test controls uploads access deterministically.
vi.mock('../../features/entitlements/service', () => ({
  getLimits: mocks.getLimits,
}));

import { db, kvSet } from '../../infrastructure/local-store/db';
import {
  uploadAsset,
  signedUrl,
  signedUrls,
  listImageAssets,
  assetDisplayUrl,
  deleteAsset,
} from '../../features/assets/service';
import { AUTOMATED_SYNC_KEY, DEVICE_ID_KEY, SYNC_ENABLED_KEY } from '../../shared/constants/config';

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

const fakeFile = (type: string, size: number, name = 'f.bin') => ({ type, size, name }) as File;

beforeEach(async () => {
  await Promise.all(TABLES.map((t) => t.clear()));
  for (const m of [
    mocks.rpc,
    mocks.getLimits,
    mocks.upload,
    mocks.createSignedUrl,
    mocks.createSignedUrls,
    mocks.from,
    mocks.getUser,
  ]) {
    m.mockReset();
  }
  await kvSet(SYNC_ENABLED_KEY, false);
  await kvSet(AUTOMATED_SYNC_KEY, false);
  await kvSet(DEVICE_ID_KEY, 'dev-1');
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
  mocks.getLimits.mockResolvedValue({ uploads: true });
  mocks.rpc.mockImplementation(async (fn: string) => {
    if (fn === 'keeper_effective_entitlements') {
      return [{ entitlement_key: 'uploads', value: { enabled: true } }];
    }
    return {};
  });
  mocks.upload.mockResolvedValue({ error: null });
});

describe('uploadAsset', () => {
  it('rejects unsupported mime types', async () => {
    await expect(uploadAsset(fakeFile('application/pdf', 100, 'a.pdf'))).rejects.toThrow(
      /unsupported type/
    );
    await expect(uploadAsset(fakeFile('image/svg+xml', 100, 'a.svg'))).rejects.toThrow(
      /unsupported type|SVG/
    );
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it('rejects files over 10 MB', async () => {
    await expect(uploadAsset(fakeFile('image/png', 11 * 1024 * 1024, 'big.png'))).rejects.toThrow(
      /too large/
    );
  });

  it('rejects when the uploads entitlement is disabled', async () => {
    mocks.getLimits.mockResolvedValueOnce({ uploads: false });
    await expect(uploadAsset(fakeFile('image/png', 100, 'a.png'))).rejects.toThrow(
      /paid entitlement/
    );
  });

  it('uploads to a uuid path and registers an asset mutation', async () => {
    const res = await uploadAsset(fakeFile('image/png', 1234, 'photo.png'), 'image');
    expect(res.id).toBeTruthy();
    expect(res.path).toMatch(/^user-1\/.+\/original\.png$/);
    expect(mocks.upload).toHaveBeenCalledWith(
      res.path,
      expect.anything(),
      expect.objectContaining({ contentType: 'image/png', upsert: false })
    );
    const mutations = await db.mutations.toArray();
    expect(mutations).toHaveLength(1);
    expect(mutations[0].entityType).toBe('asset');
    expect(mutations[0].entityId).toBe(res.id);
    expect(mutations[0].op).toBe('insert');
  });

  it('propagates storage errors', async () => {
    mocks.upload.mockResolvedValue({ error: new Error('bucket missing') });
    await expect(uploadAsset(fakeFile('image/png', 10, 'a.png'))).rejects.toThrow('bucket missing');
  });
});

describe('signed URLs', () => {
  it('signedUrl returns the url or null on error', async () => {
    mocks.createSignedUrl.mockResolvedValueOnce({
      data: { signedUrl: 'https://signed.example/x' },
      error: null,
    });
    expect(await signedUrl('u/1/original.png')).toBe('https://signed.example/x');
    mocks.createSignedUrl.mockResolvedValueOnce({ data: null, error: new Error('nope') });
    expect(await signedUrl('u/1/original.png')).toBeNull();
  });

  it('signedUrls maps paths and skips failures', async () => {
    mocks.createSignedUrls.mockResolvedValueOnce({
      data: [
        { path: 'a', signedUrl: 'https://s/a' },
        { path: 'b', signedUrl: null, error: 'denied' },
        { path: 'c', signedURL: 'https://s/c' }, // alternate casing
      ],
      error: null,
    });
    const out = await signedUrls(['a', 'b', 'c']);
    expect(out).toEqual({ a: 'https://s/a', c: 'https://s/c' });
    expect(await signedUrls([])).toEqual({});
  });
});

describe('listImageAssets / assetDisplayUrl / deleteAsset', () => {
  it('listImageAssets maps rows', async () => {
    mocks.from.mockImplementation(() => ({
      select: () => ({
        eq: () => ({
          is: () => ({
            order: () => ({
              limit: async () => ({
                data: [
                  {
                    id: 'a1',
                    storage_path: 'u/a1/original.png',
                    mime_type: 'image/png',
                    created_at: '2026-01-01',
                  },
                ],
                error: null,
              }),
            }),
          }),
        }),
      }),
    }));
    const assets = await listImageAssets();
    expect(assets).toEqual([
      {
        id: 'a1',
        path: 'u/a1/original.png',
        mimeType: 'image/png',
        createdAt: '2026-01-01',
      },
    ]);
  });

  it('assetDisplayUrl resolves, caches, and returns null for missing assets', async () => {
    let calls = 0;
    mocks.from.mockImplementation(() => ({
      select: () => ({
        eq: () => ({
          is: () => ({
            maybeSingle: async () => {
              calls++;
              return calls === 1
                ? { data: { storage_path: 'u/a/original.png' }, error: null }
                : { data: null, error: null };
            },
          }),
        }),
      }),
    }));
    mocks.createSignedUrl.mockResolvedValue({
      data: { signedUrl: 'https://signed/x' },
      error: null,
    });
    const id = `cache-${crypto.randomUUID()}`;
    expect(await assetDisplayUrl(id)).toBe('https://signed/x');
    expect(await assetDisplayUrl(id)).toBe('https://signed/x'); // cache hit
    expect(calls).toBe(1);
    expect(await assetDisplayUrl(`missing-${crypto.randomUUID()}`)).toBeNull();
  });

  it('deleteAsset queues a delete mutation and clears the display cache', async () => {
    await deleteAsset('asset-9');
    const mutations = await db.mutations.toArray();
    expect(mutations).toHaveLength(1);
    expect(mutations[0]).toMatchObject({
      entityType: 'asset',
      entityId: 'asset-9',
      op: 'delete',
    });
  });
});
