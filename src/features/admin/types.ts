// Global site defaults (spec §21.21 keeper_site_config). Admin-editable via
// the admin-site-config edge function; publicly readable so every client can
// apply the configured fonts, palette and branding.

export type BackgroundMode = 'solid' | 'gradient' | 'image';
export type SiteFontSize = 14 | 16 | 20 | 24;

export interface SiteConfig {
  faviconUrl: string;
  siteTitle: string;
  defaultAccent: string;
  defaultBackground: BackgroundMode;
  defaultColor1: string;
  defaultColor2: string;
  defaultImage: string;
  defaultFont: string;
  defaultFontSize: SiteFontSize;
  allowedFonts: string[];
  accentPalette: string[];
}

export const INITIAL_SITE_CONFIG: SiteConfig = {
  faviconUrl: '',
  siteTitle: 'Keeper',
  defaultAccent: '#a8b5ff',
  defaultBackground: 'solid',
  defaultColor1: '#08090b',
  defaultColor2: '#242832',
  defaultImage: '',
  defaultFont: 'Roboto',
  defaultFontSize: 16,
  allowedFonts: [
    'Roboto',
    'Roboto Slab',
    'Merriweather',
    'Playfair Display',
    'Black Ops One',
    'Anton',
    'Zeyada',
    'PT Serif',
    'Dancing Script',
    'Caveat',
    'Changa One',
    'Bitter',
    'Orbitron',
    'Pacifico',
  ],
  accentPalette: [
    '#a8b5ff',
    '#f59e0b',
    '#10b981',
    '#3b82f6',
    '#ec4899',
    '#8b5cf6',
    '#ef4444',
    '#14b8a6',
  ],
};
