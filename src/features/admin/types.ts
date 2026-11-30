// Global site defaults (spec §21.21 keeper_site_config). Admin-editable via
// the admin-site-config edge function; publicly readable so every client can
// apply the configured fonts, palette, branding and starter workspace.

import type { StarterCategory } from './starterWorkspace';

export type BackgroundMode = 'solid' | 'gradient' | 'image';
export type SiteFontSize = 14 | 16 | 20 | 24;

export interface SiteConfig {
  faviconUrl: string;
  siteTitle: string;
  defaultAccent: string;
  defaultBackground: BackgroundMode;
  defaultColor1: string;
  defaultColor2: string;
  /** Ordered gradient stops (2–7) for the default Blend background; the first
   *  two mirror defaultColor1/2 for older clients. */
  defaultColors: string[];
  /** Saved blend presets (each 2–7 hex stops) offered in the admin Blend editor. */
  gradientPresets: string[][];
  defaultImage: string;
  defaultFont: string;
  defaultFontSize: SiteFontSize;
  allowedFonts: string[];
  accentPalette: string[];
  /** Suggested colors offered when picking the default solid background. */
  backgroundPalette: string[];
  starterWorkspace: StarterCategory[];
}

export const INITIAL_SITE_CONFIG: SiteConfig = {
  faviconUrl: '',
  siteTitle: 'Keeper',
  defaultAccent: '#a8b5ff',
  defaultBackground: 'solid',
  defaultColor1: '#08090b',
  defaultColor2: '#242832',
  defaultColors: ['#08090b', '#242832'],
  gradientPresets: [
    ['#0f2027', '#203a43', '#2c5364'],
    ['#000428', '#004e92'],
    ['#8e2de2', '#4a00e0'],
    ['#f12711', '#f5af19'],
    ['#11998e', '#38ef7d'],
  ],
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
  backgroundPalette: [
    '#08090b',
    '#0b0d10',
    '#101418',
    '#1a1d24',
    '#1c1f26',
    '#242832',
    '#2d3140',
    '#0f172a',
  ],
  starterWorkspace: [],
};
