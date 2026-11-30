// Keeper V2 domain types (spec §5–§9). IDs are UUID strings; timestamps ISO-8601.

export type ID = string;

/** Universal image reference (spec §9.1). null = no image. */
export type ImageRef = { type: 'url'; url: string } | { type: 'upload'; asset_id: ID } | null;

export interface Category {
  id: ID;
  name: string;
  description?: string | null;
  color?: string | null;
  background?: ImageRef;
  fontFamily?: string | null;
  nameFontFamily?: string | null;
  cardFontFamily?: string | null;
  titleFontSize?: number | null;
  cardFontSize?: number | null;
  sortOrder: number;
  isPinned: boolean;
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface Bookmark {
  id: ID;
  name: string;
  url: string;
  description?: string | null;
  notes?: string | null;
  icon?: ImageRef;
  thumbnail?: ImageRef;
  tags: string[];
  metadata: Record<string, unknown>;
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

/** Many-to-many membership; pin/order are per-category (spec §5.3). */
export interface Membership {
  categoryId: ID;
  bookmarkId: ID;
  sortOrder: number;
  isPinned: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export type WidgetType = 'clock' | 'calendar' | 'list' | 'notes' | 'countdown' | 'weather';

export interface Widget {
  id: ID;
  widgetType: WidgetType;
  x: number;
  y: number;
  width: number;
  height: number;
  sortOrder: number;
  isLocked: boolean;
  layout: Record<string, unknown>;
  config: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface WidgetDatum {
  widgetId: ID;
  dataKey: string;
  dataVersion: number;
  data: Record<string, unknown>;
  updatedAt: string;
}

export interface List {
  id: ID;
  name: string;
  description?: string | null;
  config: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface ListItem {
  id: ID;
  listId: ID;
  /** Reference to canonical bookmark, or null for an independent website entry. */
  bookmarkId: ID | null;
  url: string | null;
  title: string;
  description?: string | null;
  metadata: Record<string, unknown>;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface Theme {
  id: ID;
  name: string;
  themeVersion: number;
  themeData: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface UserSettings {
  settingsVersion: number;
  accentColor?: string | null;
  backgroundMode?: 'solid' | 'gradient' | 'image' | 'upload' | null;
  backgroundColor1?: string | null;
  backgroundColor2?: string | null;
  /** Ordered gradient stops (2–7 hex colors) for multi-stop Blend backgrounds.
   *  Null/absent falls back to the backgroundColor1/2 pair. */
  backgroundColors?: string[] | null;
  backgroundImage?: ImageRef;
  fontFamily?: string | null;
  uiSize?: 'small' | 'medium' | 'large' | 'xlarge' | null;
  searchPosition?: { x: number; y: number } | null;
  wallpaperUrls?: string[] | null;
  locale?: string | null;
  timezone?: string | null;
  timeFormat?: '12' | '24' | null;
  dateStyle?: 'short' | 'medium' | 'long' | 'full' | null;
  accessibility: Record<string, unknown>;
  shortcuts: Record<string, unknown>;
  updatedAt: string;
}

export interface Profile {
  displayName?: string | null;
  hideEmail: boolean;
  avatarAssetId?: ID | null;
  updatedAt: string;
}

/** Pending mutation queued for sync (spec §12.3). */
export type EntityType =
  | 'profile'
  | 'settings'
  | 'category'
  | 'bookmark'
  | 'membership'
  | 'widget'
  | 'widget_data'
  | 'list'
  | 'list_item'
  | 'theme'
  | 'asset'
  | 'user_data';

export type MutationOp = 'insert' | 'update' | 'delete' | 'upsert';

export interface PendingMutation {
  mutationId: ID; // uuid, idempotency key
  entityType: EntityType;
  entityId: ID;
  op: MutationOp;
  data: Record<string, unknown>;
  clientTime: string;
  deviceId?: ID | null;
  /** Monotonic local enqueue order; createdAt is only a display timestamp. */
  seq?: number;
  attempts: number;
  lastError?: string | null;
  lastAttemptAt?: string | null;
  createdAt: string;
}

/** A remote change that arrived while a local mutation for the same entity was pending. */
export interface SyncConflict {
  id: string;
  entityType: EntityType;
  entityId: ID;
  scope: string;
  cursor: number;
  operation: MutationOp;
  data: Record<string, unknown>;
  pendingMutationIds: ID[];
  status: 'pending' | 'resolved';
  resolution?: 'local' | 'remote' | null;
  createdAt: string;
  updatedAt: string;
}

export interface SyncMeta {
  key: string;
  value: unknown;
}

export interface DeviceInfo {
  id: ID;
  label?: string | null;
  platform: string;
  appVersion?: string | null;
  lastSeenAt: string;
  registeredAt: string;
  revoked: boolean;
}

export interface CheckpointMeta {
  id: ID;
  type: 'manual' | 'automatic' | 'pre_restore';
  version: number;
  createdAt: string;
}
