import type { UserSettings } from '../../../shared/types/domain';
import { assetDisplayUrl } from '../../assets/service';

// Applies the theme-relevant subset of user settings to CSS custom properties
// on <html>. Shared by WorkspaceProvider (persisted settings) and
// SettingsPanel (live preview while editing, restore on discard).
//
// `bgImageUrl` is the resolved display URL for an {type:'upload'} background —
// signed URLs are async, so callers resolve via resolveBackgroundImageUrl()
// first and pass the result in.
export function applyUserSettingsToDom(
  s: Partial<UserSettings> | null | undefined,
  bgImageUrl?: string | null
) {
  const root = document.documentElement;
  if (s?.accentColor) root.style.setProperty('--accent', s.accentColor);
  else root.style.removeProperty('--accent');
  if (s?.fontFamily) root.style.setProperty('--ui-font', `'${s.fontFamily}', sans-serif`);
  else root.style.removeProperty('--ui-font');
  const sizePx = s?.uiSize === 'small' ? 12 : s?.uiSize === 'large' ? 16 : 14;
  root.style.setProperty('--ui-size', `${sizePx}px`);
  root.style.setProperty('--ui-font-size', `${(sizePx / 14) * 16}px`);
  root.style.setProperty('--font-scale', String(sizePx / 14));
  if (s?.backgroundMode === 'solid' && s.backgroundColor1) {
    root.style.setProperty('--canvas-background', s.backgroundColor1);
  } else if (s?.backgroundMode === 'gradient') {
    root.style.setProperty(
      '--canvas-background',
      `linear-gradient(135deg, ${s.backgroundColor1 ?? '#0b0d10'}, ${s.backgroundColor2 ?? '#1c1f26'})`
    );
  } else if (s?.backgroundMode === 'image' || s?.backgroundMode === 'upload') {
    root.style.setProperty(
      '--canvas-background',
      bgImageUrl ? `url(${bgImageUrl}) center/cover fixed` : '#0b0d10'
    );
  } else {
    root.style.setProperty('--canvas-background', '#0b0d10');
  }
}

/** Resolve the settings' backgroundImage ref to a displayable URL
 *  (https URL passthrough, upload refs → short-lived signed URL). */
export async function resolveBackgroundImageUrl(
  s: Partial<UserSettings> | null | undefined
): Promise<string | null> {
  if (s?.backgroundMode !== 'image' && s?.backgroundMode !== 'upload') return null;
  const ref = s.backgroundImage;
  if (!ref) return null;
  if (ref.type === 'url') return ref.url;
  return assetDisplayUrl(ref.asset_id);
}
