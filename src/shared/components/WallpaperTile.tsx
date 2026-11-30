import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';

type WallpaperTileProps = {
  previewUrl: string;
  selected: boolean;
  alt?: string;
  ariaLabel?: string;
  onSelect: () => void;
  onDelete: () => void;
  deleteAriaLabel?: string;
  refreshKey?: number;
};

export function WallpaperTile({
  previewUrl,
  selected,
  alt = 'Wallpaper preview',
  ariaLabel = 'Use this wallpaper',
  onSelect,
  onDelete,
  deleteAriaLabel = 'Delete wallpaper',
  refreshKey = 0,
}: WallpaperTileProps) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [refreshKey]);

  const url = new URL(previewUrl);
  url.searchParams.set('_keeper_refresh', String(refreshKey));

  return (
    <div className={`wallpaper-tile ${selected ? 'selected' : ''}`}>
      <button
        type="button"
        className="wallpaper-select"
        aria-label={ariaLabel}
        aria-pressed={selected}
        onClick={onSelect}
      >
        {failed ? (
          <span className="wallpaper-image-fallback">Preview unavailable</span>
        ) : (
          <img
            src={url.href}
            alt={alt}
            onError={() => setFailed(true)}
            onLoad={() => setFailed(false)}
          />
        )}
      </button>
      <button
        type="button"
        className="wallpaper-delete"
        aria-label={deleteAriaLabel}
        onClick={onDelete}
      >
        <Trash2 size={13} />
      </button>
    </div>
  );
}
