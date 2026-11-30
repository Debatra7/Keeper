import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { WallpaperTile } from './WallpaperTile';

type WallpaperPickerProps = {
  urls: string[];
  selectedUrl: string;
  onChange: (urls: string[]) => void;
  onSelect: (url: string) => void;
  onDelete: (url: string) => void;
};

export function WallpaperPicker({
  urls,
  selectedUrl,
  onChange,
  onSelect,
  onDelete,
}: WallpaperPickerProps) {
  const [input, setInput] = useState('');
  const [refresh, setRefresh] = useState(0);
  const add = () => {
    const url = input.trim();
    if (!/^https:\/\//i.test(url)) return;
    if (!urls.includes(url)) onChange([url, ...urls].slice(0, 25));
    setInput('');
    onSelect(url);
  };

  return (
    <div className="wallpaper-picker">
      <div className="wallpaper-gallery" aria-label={`Saved wallpapers, ${urls.length} of 25`}>
        {urls.map((url) => (
          <WallpaperTile
            key={url}
            previewUrl={url}
            selected={selectedUrl === url}
            alt="Wallpaper preview"
            ariaLabel="Use this wallpaper"
            deleteAriaLabel="Delete saved wallpaper"
            refreshKey={refresh}
            onSelect={() => onSelect(url)}
            onDelete={() => onDelete(url)}
          />
        ))}
        <button
          type="button"
          className="wallpaper-tile wallpaper-refresh"
          disabled={!urls.length}
          onClick={() => setRefresh((value) => value + 1)}
          aria-label="Refresh wallpaper previews"
          title="Refresh previews"
        >
          <RotateCcw size={15} />
        </button>
        {!urls.length && (
          <p className="wallpaper-gallery-empty">Add an image URL to generate its preview.</p>
        )}
      </div>
      <div className="wallpaper-add">
        <input
          className="field settings-input"
          type="url"
          placeholder="Paste an image URL (https://...)"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => event.key === 'Enter' && add()}
        />
        <button
          type="button"
          className="primary-button"
          disabled={urls.length >= 25 || !/^https:\/\//i.test(input.trim())}
          onClick={add}
        >
          Save URL
        </button>
      </div>
      <small className="settings-help">
        Saved URLs sync when you save settings. Select a working preview to use it.
      </small>
    </div>
  );
}
