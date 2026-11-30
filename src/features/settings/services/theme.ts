import type { SiteConfig } from '../../admin/types';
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
  const sizePx =
    s?.uiSize === 'small' ? 12 : s?.uiSize === 'large' ? 16 : s?.uiSize === 'xlarge' ? 20 : 14;
  root.style.setProperty('--ui-size', `${sizePx}px`);
  root.style.setProperty('--ui-font-size', `${(sizePx / 14) * 16}px`);
  root.style.setProperty('--font-scale', String(sizePx / 14));
  if (s?.backgroundMode === 'solid' && s.backgroundColor1) {
    root.style.setProperty('--canvas-background', s.backgroundColor1);
  } else if (s?.backgroundMode === 'gradient') {
    const stops =
      Array.isArray(s.backgroundColors) && s.backgroundColors.length >= 2
        ? s.backgroundColors
        : [s.backgroundColor1 ?? '#0b0d10', s.backgroundColor2 ?? '#1c1f26'];
    root.style.setProperty('--canvas-background', `linear-gradient(135deg, ${stops.join(', ')})`);
  } else if (s?.backgroundMode === 'image' || s?.backgroundMode === 'upload') {
    root.style.setProperty(
      '--canvas-background',
      bgImageUrl ? `url(${bgImageUrl}) center/cover fixed` : '#0b0d10'
    );
  } else {
    root.style.setProperty('--canvas-background', '#0b0d10');
  }
}

const SITE_FONT_SIZE_TO_UI_SIZE: Record<
  SiteConfig['defaultFontSize'],
  NonNullable<UserSettings['uiSize']>
> = {
  14: 'small',
  16: 'medium',
  20: 'large',
  24: 'xlarge',
};
const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

/** Merge persisted user settings over the admin-managed site defaults so new
 *  users — and any unset appearance fields — inherit the configured look until
 *  the user explicitly overrides it. */
export function userSettingsWithSiteDefaults(
  settings: Partial<UserSettings> | null | undefined,
  siteConfig: SiteConfig
): UserSettings {
  const accent = HEX_COLOR.test(siteConfig.defaultAccent) ? siteConfig.defaultAccent : null;
  const backgroundMode = settings?.backgroundMode ?? siteConfig.defaultBackground;
  // Multi-stop gradient defaults apply only while the user hasn't pinned any
  // background color of their own; an explicit user backgroundColors array or
  // color1/color2 override wins.
  const userHasBackgroundOverride =
    settings?.backgroundColor1 != null || settings?.backgroundColor2 != null;
  const backgroundColors =
    settings?.backgroundColors && settings.backgroundColors.length >= 2
      ? settings.backgroundColors
      : !userHasBackgroundOverride &&
          Array.isArray(siteConfig.defaultColors) &&
          siteConfig.defaultColors.length >= 2
        ? siteConfig.defaultColors
        : null;
  const backgroundImage =
    settings?.backgroundImage ??
    (backgroundMode === 'image' && siteConfig.defaultImage
      ? { type: 'url' as const, url: siteConfig.defaultImage }
      : null);
  return {
    settingsVersion: settings?.settingsVersion ?? 0,
    accentColor: settings?.accentColor ?? accent,
    backgroundMode,
    backgroundColor1: settings?.backgroundColor1 ?? (siteConfig.defaultColor1 || null),
    backgroundColor2: settings?.backgroundColor2 ?? (siteConfig.defaultColor2 || null),
    backgroundColors,
    backgroundImage,
    fontFamily: settings?.fontFamily ?? (siteConfig.defaultFont || null),
    uiSize: settings?.uiSize ?? SITE_FONT_SIZE_TO_UI_SIZE[siteConfig.defaultFontSize] ?? 'medium',
    searchPosition: settings?.searchPosition ?? null,
    wallpaperUrls: settings?.wallpaperUrls ?? null,
    locale: settings?.locale ?? null,
    timezone: settings?.timezone ?? null,
    timeFormat: settings?.timeFormat ?? null,
    dateStyle: settings?.dateStyle ?? null,
    accessibility: settings?.accessibility ?? {},
    shortcuts: settings?.shortcuts ?? {},
    updatedAt: settings?.updatedAt ?? '',
  };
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
