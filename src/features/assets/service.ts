import { isSupabaseConfigured, supabase } from '../../infrastructure/supabase/client';
import { queueMutation } from '../../infrastructure/sync-engine/engine';
import { uuid } from '../../shared/utilities/core';
import { getLimits } from '../entitlements/service';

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
  if (upErr) throw upErr;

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

  return { id: assetId, path };
}

/** Temporary signed URL for display — never persisted (spec §9.1). */
export async function signedUrl(path: string, expiresIn = 3600): Promise<string | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, expiresIn);
  if (error) return null;
  return data.signedUrl;
}

export async function deleteAsset(assetId: string) {
  await queueMutation({
    mutationId: uuid(),
    entityType: 'asset',
    entityId: assetId,
    op: 'delete',
    data: {},
  });
}
