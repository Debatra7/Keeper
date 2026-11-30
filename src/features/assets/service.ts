import { isSupabaseConfigured, supabase } from '../../infrastructure/supabase/client';
import { queueMutation } from '../../infrastructure/sync-engine/engine';
import { uuid } from '../../shared/utilities/core';
import { getLimits } from '../entitlements/service';
import { track, trackTelemetry } from '../analytics/service';

// Asset uploads (spec §9): private bucket, entitlement-gated, UUID references.
// Feature data stores {type:'upload', asset_id} — never signed URLs.

const BUCKET = 'keeper-assets';
const ALLOWED_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
  'font/woff',
  'font/woff2',
  'font/ttf',
  'font/otf',
]);
const MAX_BYTES = 10 * 1024 * 1024;

export interface UploadedAsset {
  id: string;
  path: string;
}

export async function uploadAsset(
  file: File,
  assetType: 'image' | 'font' | 'attachment' = 'image'
): Promise<UploadedAsset> {
  if (!isSupabaseConfigured || !supabase) throw new Error('uploads require an account');
  if (!ALLOWED_MIME.has(file.type)) throw new Error(`unsupported type: ${file.type}`);
  if (file.size > MAX_BYTES) throw new Error('file too large (max 10 MB)');
  if (file.type === 'image/svg+xml') throw new Error('SVG uploads are disabled');

  const limits = await getLimits(false);
  if (!limits.uploads) throw new Error('uploads require a paid entitlement');

  const { data: userRes } = await supabase.auth.getUser();
  const uid = userRes.user?.id;
  if (!uid) throw new Error('not signed in');

  const assetId = uuid();
  const ext = file.name.split('.').pop()?.toLowerCase() || 'bin';
  const path = `${uid}/${assetId}/original.${ext}`;

  const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, file, {
    contentType: file.type,
    upsert: false,
  });
  if (upErr) {
    void trackTelemetry('asset_upload_failed', {
      error_code: upErr.message?.slice(0, 100),
      dimensions: { asset_type: assetType },
    });
    throw upErr;
  }

  // register via sync mutation so it lands in change log + other devices
  await queueMutation({
    mutationId: uuid(),
    entityType: 'asset',
    entityId: assetId,
    op: 'insert',
    data: {
      storage_bucket: BUCKET,
      storage_path: path,
      mime_type: file.type,
      file_size_bytes: file.size,
      asset_type: assetType,
      metadata: { original_name: file.name.slice(0, 200) },
    },
  });

  void track('asset_uploaded', { asset_type: assetType });
  return { id: assetId, path };
}

/** Temporary signed URL for display — never persisted (spec §9.1). */
export async function signedUrl(path: string, expiresIn = 3600): Promise<string | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, expiresIn);
  if (error) return null;
  return data.signedUrl;
}

/** Batch signed URLs keyed by storage path (one API call). */
export async function signedUrls(
  paths: string[],
  expiresIn = 3600
): Promise<Record<string, string>> {
  if (!supabase || !paths.length) return {};
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(paths, expiresIn);
  if (error || !data) return {};
  const out: Record<string, string> = {};
  for (const d of data) {
    const u = d.signedUrl ?? (d as { signedURL?: string }).signedURL;
    if (d.path && u && !d.error) out[d.path] = u;
  }
  return out;
}

export interface ImageAsset {
  id: string;
  path: string;
  mimeType: string;
  createdAt: string;
}

interface AssetRow {
  id: string;
  storage_path: string;
  mime_type: string;
  created_at: string;
}

const ASSET_SELECT = 'id, storage_path, mime_type, created_at';

/** The user's uploaded image assets, newest first (for wallpaper pickers). */
export async function listImageAssets(limit = 48): Promise<ImageAsset[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('keeper_assets')
    .select(ASSET_SELECT)
    .eq('asset_type', 'image')
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error || !data) return [];
  return (data as AssetRow[]).map((r) => ({
    id: r.id,
    path: r.storage_path,
    mimeType: r.mime_type,
    createdAt: r.created_at,
  }));
}

// Signed URLs are bearer tokens — cache briefly so tiles/previews don't
// re-sign on every render.
const displayUrlCache = new Map<string, { url: string; expiresAt: number }>();

/** Resolve an {type:'upload'} asset id to a displayable signed URL. */
export async function assetDisplayUrl(assetId: string): Promise<string | null> {
  const hit = displayUrlCache.get(assetId);
  if (hit && hit.expiresAt > Date.now()) return hit.url;
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('keeper_assets')
    .select('storage_path')
    .eq('id', assetId)
    .is('deleted_at', null)
    .maybeSingle();
  if (error || !data?.storage_path) return null;
  const url = await signedUrl(data.storage_path as string, 3600);
  if (url) displayUrlCache.set(assetId, { url, expiresAt: Date.now() + 50 * 60_000 });
  return url;
}

export async function deleteAsset(assetId: string) {
  displayUrlCache.delete(assetId);
  await queueMutation({
    mutationId: uuid(),
    entityType: 'asset',
    entityId: assetId,
    op: 'delete',
    data: {},
  });
}
