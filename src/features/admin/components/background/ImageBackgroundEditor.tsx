import { ImageIcon } from 'lucide-react';
import { WallpaperPicker } from '../../../../shared/components/WallpaperPicker';

// Image background mode editor: the shared WallpaperPicker in single-default
// mode — the one selected preview becomes the site-wide wallpaper.
export function ImageBackgroundEditor({
  value,
  onChange,
}: {
  value: string;
  onChange: (url: string) => void;
}) {
  return (
    <div className="w-full rounded-lg border border-[var(--accent)]/30 bg-[var(--accent)]/5 p-3.5">
      <label className="label-text flex items-center gap-1.5">
        <ImageIcon size={13} /> WALLPAPER IMAGE
      </label>
      {value && (
        <div className="mb-3 overflow-hidden rounded-lg border border-[var(--line)]">
          <div
            className="h-28 w-full bg-cover bg-center"
            style={{ backgroundImage: `url(${value})` }}
            role="img"
            aria-label="Current default wallpaper preview"
          />
          <p className="border-t border-[var(--line)] bg-[var(--bg)]/60 px-2.5 py-1.5 text-[calc(10px_*_var(--font-scale,_1))] uppercase tracking-wide text-[var(--muted)]">
            Current default
          </p>
        </div>
      )}
      <WallpaperPicker
        urls={value ? [value] : []}
        selectedUrl={value}
        onChange={() => undefined}
        onSelect={onChange}
        onDelete={() => onChange('')}
      />
      <p className="mt-2 text-[calc(11px_*_var(--font-scale,_1))] leading-5 text-[var(--muted)]">
        Paste an HTTPS image URL — the selected preview becomes the default background for
        visitors.
      </p>
    </div>
  );
}
