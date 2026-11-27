import type { UserSettings } from '../../../shared/types/domain';

// Applies the theme-relevant subset of user settings to CSS custom properties
// on <html>. Shared by WorkspaceProvider (persisted settings) and
// SettingsPanel (live preview while editing, restore on discard).
export function applyUserSettingsToDom(s: Partial<UserSettings> | null | undefined) {
  const root = document.documentElement;
  if (s?.accentColor) root.style.setProperty('--accent', s.accentColor);
  else root.style.removeProperty('--accent');
  if (s?.fontFamily) root.style.setProperty('--ui-font', `'${s.fontFamily}', sans-serif`);
  else root.style.removeProperty('--ui-font');
  root.style.setProperty(
    '--ui-size',
    s?.uiSize === 'small' ? '12px' : s?.uiSize === 'large' ? '16px' : '14px'
  );
  if (s?.backgroundMode === 'solid' && s.backgroundColor1) {
    root.style.setProperty('--canvas-background', s.backgroundColor1);
  } else if (s?.backgroundMode === 'gradient') {
    root.style.setProperty(
      '--canvas-background',
      `linear-gradient(135deg, ${s.backgroundColor1 ?? '#0b0d10'}, ${s.backgroundColor2 ?? '#1c1f26'})`
    );
  } else if (s?.backgroundMode === 'image' && s.backgroundImage?.type === 'url') {
    root.style.setProperty(
      '--canvas-background',
      `url(${s.backgroundImage.url}) center/cover fixed`
    );
  } else {
    root.style.setProperty('--canvas-background', '#0b0d10');
  }
}
