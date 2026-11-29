// Centralized client-side defaults. Server-side entitlements/flags remain
// authoritative; these are UX defaults and anonymous-mode policy (spec §2, §16).

export const APP_VERSION = '1.0.0';
export const SYNC_CURSOR_KEY = 'syncCursor';
export const DEVICE_ID_KEY = 'deviceId';
export const DEVICE_INSTALL_ID_KEY = 'deviceInstallId';
export const USER_ID_KEY = 'userId';
export const SYNC_ENABLED_KEY = 'syncEnabled';
export const AUTOMATED_SYNC_KEY = 'automatedSyncEnabled';
export const MUTATION_SEQ_KEY = 'mutationSeq';
export const ANON_DATA_MARKER = 'anonymousWorkspace';
export const WORKSPACE_OWNER_KEY = 'workspaceOwnerId';

/** Suggested anonymous limits (spec §2.1) — centrally configurable. */
export const ANONYMOUS_LIMITS = {
  collections: 3,
  bookmarks: 50,
  widgets: 3,
  lists: 3,
  themes: 2,
  localBytes: 5 * 1024 * 1024,
  uploads: false,
  checkpoints: false,
  cloudSync: false,
  collaboration: false,
} as const;

export const WIDGET_TYPES = ['clock', 'calendar', 'list', 'notes', 'countdown', 'weather'] as const;

export const FONT_FAMILIES = [
  'DM Sans',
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
] as const;

export const ACCENT_PALETTE = [
  '#a8b5ff',
  '#f59e0b',
  '#10b981',
  '#3b82f6',
  '#ec4899',
  '#8b5cf6',
  '#ef4444',
  '#14b8a6',
] as const;
