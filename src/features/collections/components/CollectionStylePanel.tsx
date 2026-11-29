import { useCallback, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Image as ImageIcon, Trash2 } from 'lucide-react';
import { db } from '../../../infrastructure/local-store/db';
import { saveCollection } from '../../../infrastructure/local-store/writes';
import { useToast } from '../../../shared/components/Toast';
import { Select } from '../../../shared/components/Select';
import { ColorPicker } from '../../../shared/components/ColorPicker';
import { FontSelector, FONT_SIZES } from '../../../shared/components/FontSelector';
import { ACCENT_PALETTE, FONT_FAMILIES } from '../../../shared/constants/config';
import { systemAccentColor } from '../../../shared/utilities/core';
import { useSiteConfig } from '../../admin/service';
import type { Collection } from '../../../shared/types/domain';
import type { SettingsFooterAction } from '../../settings/footer';

// Per-collection styling (spec §5): accent color, wallpaper, tab/card fonts
// and type sizes. Writes go through saveCollection so they sync like any
// other collection mutation; empty values reset to the app defaults.

const HTTPS_RE = /^https:\/\//i;

const SIZE_OPTIONS = [
  { value: '', label: 'Default' },
  ...FONT_SIZES.map((s) => ({ value: String(s.value), label: `${s.label} (${s.value}px)` })),
];

export function CollectionStylePanel({
  onFooterChange,
}: {
  onFooterChange?: (action: SettingsFooterAction | null) => void;
}) {
  const collections = useLiveQuery(
    () => db.collections.filter((c) => !c.deletedAt).sortBy('sortOrder'),
    []
  );
  const [selectedId, setSelectedId] = useState('');

  if (collections === undefined) {
    return (
      <p className="p-2 text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
        Loading collections…
      </p>
    );
  }
  if (collections.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-[var(--line)] p-8 text-center text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
        No collections yet — create one first, then style it here.
      </p>
    );
  }

  const active = collections.find((c) => c.id === selectedId) ?? collections[0];

  return (
    <div className="mx-auto max-w-2xl p-2">
      <div className="settings-section">
        <div className="settings-title">COLLECTION</div>
        <Select
          value={active.id}
          onChange={setSelectedId}
          aria-label="Choose collection"
          options={collections.map((c) => ({
            value: c.id,
            label: (
              <span className="flex items-center gap-2">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ background: c.color ?? 'var(--accent)' }}
                />
                <span className="truncate">{c.name}</span>
              </span>
            ),
          }))}
        />
      </div>
      {/* key remounts the form (and resets drafts) when the collection changes */}
      <StyleForm key={active.id} collection={active} onFooterChange={onFooterChange} />
    </div>
  );
}

function StyleForm({
  collection,
  onFooterChange,
}: {
  collection: Collection;
  onFooterChange?: (action: SettingsFooterAction | null) => void;
}) {
  const toast = useToast();
  const siteConfig = useSiteConfig();
  const fontOptions = siteConfig.allowedFonts.length ? siteConfig.allowedFonts : FONT_FAMILIES;

  const [color, setColor] = useState(collection.color ?? '');
  const [wallpaper, setWallpaper] = useState(
    collection.background?.type === 'url' ? collection.background.url : ''
  );
  const [nameFont, setNameFont] = useState(collection.nameFontFamily ?? '');
  const [cardFont, setCardFont] = useState(collection.cardFontFamily ?? '');
  const [titleSize, setTitleSize] = useState(
    collection.titleFontSize ? String(collection.titleFontSize) : ''
  );
  const [cardSize, setCardSize] = useState(
    collection.cardFontSize ? String(collection.cardFontSize) : ''
  );
  const [busy, setBusy] = useState(false);

  const initialWallpaper = collection.background?.type === 'url' ? collection.background.url : '';
  const dirty =
    color !== (collection.color ?? '') ||
    wallpaper !== initialWallpaper ||
    nameFont !== (collection.nameFontFamily ?? '') ||
    cardFont !== (collection.cardFontFamily ?? '') ||
    titleSize !== (collection.titleFontSize ? String(collection.titleFontSize) : '') ||
    cardSize !== (collection.cardFontSize ? String(collection.cardFontSize) : '');

  const wallpaperValid = !wallpaper.trim() || HTTPS_RE.test(wallpaper.trim());

  const swatches =
    color && !ACCENT_PALETTE.includes(color as (typeof ACCENT_PALETTE)[number])
      ? [color, ...ACCENT_PALETTE]
      : [...ACCENT_PALETTE];

  const save = async () => {
    const url = wallpaper.trim();
    if (url && !HTTPS_RE.test(url)) {
      toast('error', 'Wallpaper must be an https:// image URL');
      return;
    }
    setBusy(true);
    try {
      await saveCollection(
        {
          name: collection.name,
          color: color || null,
          background: url ? { type: 'url', url } : null,
          nameFontFamily: nameFont || null,
          cardFontFamily: cardFont || null,
          titleFontSize: titleSize ? Number(titleSize) : null,
          cardFontSize: cardSize ? Number(cardSize) : null,
        },
        collection.id
      );
      toast('success', `Style saved for "${collection.name}"`);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Could not save style');
    } finally {
      setBusy(false);
    }
  };

  // Report unsaved state to the settings footer; a ref keeps `save` out of
  // the effect deps so reports only fire when dirty/busy actually change.
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  const discard = useCallback(() => {
    setColor(collection.color ?? '');
    setWallpaper(initialWallpaper);
    setNameFont(collection.nameFontFamily ?? '');
    setCardFont(collection.cardFontFamily ?? '');
    setTitleSize(collection.titleFontSize ? String(collection.titleFontSize) : '');
    setCardSize(collection.cardFontSize ? String(collection.cardFontSize) : '');
  }, [collection, initialWallpaper]);
  useEffect(() => {
    onFooterChange?.({
      dirty,
      saving: busy,
      onSave: () => void saveRef.current(),
      onCancel: discard,
    });
    return () => onFooterChange?.(null);
  }, [onFooterChange, dirty, busy, discard]);

  return (
    <>
      <div className="settings-section">
        <div className="settings-title">ACCENT COLOR</div>
        <ColorPicker
          label="Collection accent color"
          value={color}
          onChange={setColor}
          fallbackColor={systemAccentColor()}
          systemDefault
          presets={swatches}
        />
        <small className="settings-help mt-2">
          Tints the collection tab and card accents. Default follows the system accent color.
        </small>
      </div>

      <div className="settings-section">
        <div className="settings-title">WALLPAPER</div>
        <div className="flex items-center gap-2">
          <input
            className="field settings-input flex-1"
            type="url"
            placeholder="https://images.unsplash.com/photo-…"
            value={wallpaper}
            onChange={(e) => setWallpaper(e.target.value)}
          />
          {wallpaper.trim() && (
            <button
              type="button"
              className="btn danger !min-h-9 !px-2.5"
              title="Remove wallpaper"
              aria-label="Remove wallpaper"
              onClick={() => setWallpaper('')}
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
        {wallpaper.trim() && wallpaperValid && (
          <div className="mt-2 h-16 w-28 overflow-hidden rounded-lg border border-[var(--line)]">
            <img
              src={wallpaper.trim()}
              alt="Wallpaper preview"
              className="h-full w-full object-cover"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
          </div>
        )}
        <small className="settings-help mt-2">
          <ImageIcon size={11} className="mr-1 inline" />
          HTTPS image shown behind this collection's sites. Leave empty to use the app background.
        </small>
      </div>

      <div className="settings-section">
        <div className="settings-title">FONTS</div>
        <div className="flex flex-col gap-3">
          <label className="collection-setting-label w-full">
            Tab title font
            <FontSelector
              value={nameFont}
              options={fontOptions}
              onChange={setNameFont}
              defaultOption={{
                value: '',
                label: 'Default',
                previewFontFamily: `'DM Sans', sans-serif`,
              }}
            />
          </label>
          <label className="collection-setting-label w-full">
            Site card font
            <FontSelector
              value={cardFont}
              options={fontOptions}
              onChange={setCardFont}
              defaultOption={{
                value: '',
                label: 'Default',
                previewFontFamily: `'DM Sans', sans-serif`,
              }}
            />
          </label>
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-title">SIZES</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="collection-setting-label">
            Tab title size
            <Select
              className="mt-1"
              value={titleSize}
              onChange={setTitleSize}
              aria-label="Tab title size"
              options={SIZE_OPTIONS}
            />
          </label>
          <label className="collection-setting-label">
            Card text size
            <Select
              className="mt-1"
              value={cardSize}
              onChange={setCardSize}
              aria-label="Card text size"
              options={SIZE_OPTIONS}
            />
          </label>
        </div>
      </div>

    </>
  );
}
