import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import { WallpaperPicker } from '../../../shared/components/WallpaperPicker';
import { useToast } from '../../../shared/components/Toast';
import { requestSignIn } from '../../../shared/utilities/authPrompt';
import { useConfirm } from '../../../shared/components/ConfirmDialog';
import { getLimits } from '../../entitlements/service';
import {
  deleteAsset,
  listImageAssets,
  signedUrl,
  signedUrls,
  uploadAsset,
  type ImageAsset,
} from '../../assets/service';
import type { ImageRef } from '../../../shared/types/domain';

// Background image source picker (appearance → background → image).
// Everyone gets the URL wallpaper gallery (spec: anonymous = URL only);
// signed-in users additionally get uploads to the private asset bucket,
// each rendered as a selectable/deletable preview tile.

type UploadTile = ImageAsset & { preview?: string };

function UploadPreview({
  asset,
  selected,
  onSelect,
  onDelete,
}: {
  asset: UploadTile;
  selected: boolean;
  onSelect: () => void;
  onDelete: () => void;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [asset.preview]);
  return (
    <div className={`wallpaper-tile ${selected ? 'selected' : ''}`}>
      <button
        type="button"
        className="wallpaper-select"
        aria-label="Use this uploaded image"
        aria-pressed={selected}
        onClick={onSelect}
      >
        {failed || !asset.preview ? (
          <span className="wallpaper-image-fallback">Preview unavailable</span>
        ) : (
          <img src={asset.preview} alt="Uploaded wallpaper" onError={() => setFailed(true)} />
        )}
      </button>
      <button
        type="button"
        className="wallpaper-delete"
        aria-label="Delete uploaded wallpaper"
        onClick={onDelete}
      >
        <Trash2 size={13} />
      </button>
    </div>
  );
}

export function BackgroundImagePicker({
  urls,
  image,
  authenticated,
  onUrlsChange,
  onSelect,
}: {
  urls: string[];
  image: ImageRef;
  authenticated: boolean;
  onUrlsChange: (urls: string[]) => void;
  onSelect: (ref: ImageRef) => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploads, setUploads] = useState<UploadTile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadsAllowed, setUploadsAllowed] = useState<boolean | null>(null);

  useEffect(() => {
    if (!authenticated) {
      setUploadsAllowed(null);
      setUploads([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      const [allowed, assets] = await Promise.all([getLimits(false), listImageAssets()]);
      if (cancelled) return;
      setUploadsAllowed(allowed.uploads);
      if (!allowed.uploads || !assets.length) return;
      const map = await signedUrls(assets.map((a) => a.path));
      if (cancelled) return;
      setUploads(assets.map((a) => ({ ...a, preview: map[a.path] })));
    })();
    return () => {
      cancelled = true;
    };
  }, [authenticated]);

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const up = await uploadAsset(file, 'image');
      const preview = (await signedUrl(up.path)) ?? undefined;
      setUploads((prev) => [
        {
          id: up.id,
          path: up.path,
          mimeType: file.type,
          createdAt: new Date().toISOString(),
          preview,
        },
        ...prev.filter((u) => u.id !== up.id),
      ]);
      onSelect({ type: 'upload', asset_id: up.id });
      toast('success', 'Image uploaded — select Save settings to keep it');
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const removeUpload = async (asset: UploadTile) => {
    const ok = await confirm({
      title: 'Delete uploaded wallpaper?',
      message: 'This permanently removes the image from your account storage.',
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    setUploads((prev) => prev.filter((u) => u.id !== asset.id));
    await deleteAsset(asset.id);
    if (image?.type === 'upload' && image.asset_id === asset.id) onSelect(null);
  };

  const removeUrl = (url: string) => {
    onUrlsChange(urls.filter((u) => u !== url));
    if (image?.type === 'url' && image.url === url) onSelect(null);
  };

  return (
    <div className="wallpaper-picker">
      <WallpaperPicker
        urls={urls}
        selectedUrl={image?.type === 'url' ? image.url : ''}
        onChange={onUrlsChange}
        onSelect={(url) => onSelect({ type: 'url', url })}
        onDelete={removeUrl}
      />
      {authenticated && uploadsAllowed !== false && (
        <div>
          <div className="wallpaper-add">
            <label className="upload-button">
              <ImagePlus size={14} aria-hidden="true" />
              {uploading ? 'Uploading…' : 'Upload image'}
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                onChange={(e) => void pickFile(e.target.files?.[0])}
              />
            </label>
          </div>
          {uploads.length > 0 && (
            <div className="wallpaper-gallery" aria-label="Uploaded wallpapers">
              {uploads.map((a) => (
                <UploadPreview
                  key={a.id}
                  asset={a}
                  selected={image?.type === 'upload' && image.asset_id === a.id}
                  onSelect={() => onSelect({ type: 'upload', asset_id: a.id })}
                  onDelete={() => void removeUpload(a)}
                />
              ))}
            </div>
          )}
          <small className="settings-help">
            Uploaded images are stored privately in your account and sync across devices.
          </small>
        </div>
      )}
      {authenticated && uploadsAllowed === false && (
        <small className="settings-help">
          Image uploads require an upgraded plan — URL wallpapers still work.
        </small>
      )}
      {!authenticated && (
        <div className="flex flex-wrap items-center gap-2">
          <small className="settings-help">
            Sign in to upload image files — URL wallpapers work in local mode too.
          </small>
          <button
            type="button"
            className="btn !min-h-6 !px-2 !text-[calc(11px_*_var(--font-scale,_1))]"
            onClick={requestSignIn}
          >
            Sign in
          </button>
        </div>
      )}
    </div>
  );
}
