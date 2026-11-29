import type { Widget } from '../../../shared/types/domain';

// Dashboard widget customization stored in Widget.config. Values are read
// defensively because config is a synced JSONB blob that may come from older
// clients or imports.

export type WidgetSettingsKind = 'clock' | 'calendar' | 'list';
export type WidgetFontSize = 'small' | 'medium' | 'large';
export type ClockTimeFormat = 'system' | '12' | '24';
export type CalendarWeekStart = 'monday' | 'sunday';
export type ListSortOrder = 'manual' | 'name' | 'name-desc';

export interface WidgetAppearanceConfig {
  accentColor: string | null;
  fontSize: WidgetFontSize;
  fontFamily: string | null;
}

export interface ClockWidgetConfig extends WidgetAppearanceConfig {
  timeFormat: ClockTimeFormat;
  showSeconds: boolean;
  showDate: boolean;
}

export interface CalendarWidgetConfig extends WidgetAppearanceConfig {
  weekStartsOn: CalendarWeekStart;
  showWeekdayHeaders: boolean;
  showTitle: boolean;
  highlightToday: boolean;
}

export interface ListWidgetConfig extends WidgetAppearanceConfig {
  maxItems: number | null;
  sortBy: ListSortOrder;
  showAddButton: boolean;
}

type WidgetConfig = Widget['config'];

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const FONT_SIZES = new Set<WidgetFontSize>(['small', 'medium', 'large']);
const FONT_SCALES: Record<WidgetFontSize, number> = {
  small: 0.88,
  medium: 1,
  large: 1.14,
};

const asRecord = (v: unknown): WidgetConfig | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as WidgetConfig) : undefined;
const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
const accentColor = (v: unknown) =>
  typeof v === 'string' && HEX_COLOR.test(v) ? v.toLowerCase() : null;
// Font family names are plain text ("Playfair Display"); reject quotes and
// CSS-significant characters so a synced config can't break out of the
// font-family declaration.
const FONT_FAMILY = /^[^'"\\;{}<>]{1,80}$/;
const fontFamily = (v: unknown) => {
  if (typeof v !== 'string') return null;
  const name = v.trim();
  return FONT_FAMILY.test(name) ? name : null;
};
const fontSize = (v: unknown): WidgetFontSize =>
  typeof v === 'string' && FONT_SIZES.has(v as WidgetFontSize) ? (v as WidgetFontSize) : 'medium';
const maxItems = (v: unknown) =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 100 ? v : null;

export function readWidgetAppearance(config: unknown): WidgetAppearanceConfig {
  const c = asRecord(config);
  return {
    accentColor: accentColor(c?.accentColor),
    fontSize: fontSize(c?.fontSize),
    fontFamily: fontFamily(c?.fontFamily),
  };
}

export function widgetFontScale(config: unknown): number {
  return FONT_SCALES[readWidgetAppearance(config).fontSize];
}

/** CSS font-family value for a widget, or null to inherit the app font. */
export function widgetFontFamily(config: unknown): string | null {
  const family = readWidgetAppearance(config).fontFamily;
  return family ? `'${family}', sans-serif` : null;
}

export function readClockConfig(config: unknown): ClockWidgetConfig {
  const c = asRecord(config);
  return {
    ...readWidgetAppearance(c),
    timeFormat: oneOf(c?.timeFormat, ['system', '12', '24'] as const, 'system'),
    showSeconds: bool(c?.showSeconds, false),
    showDate: bool(c?.showDate, true),
  };
}

export function readCalendarConfig(config: unknown): CalendarWidgetConfig {
  const c = asRecord(config);
  return {
    ...readWidgetAppearance(c),
    weekStartsOn: oneOf(c?.weekStartsOn, ['monday', 'sunday'] as const, 'monday'),
    showWeekdayHeaders: bool(c?.showWeekdayHeaders, true),
    showTitle: bool(c?.showTitle, true),
    highlightToday: bool(c?.highlightToday, true),
  };
}

export function readListConfig(config: unknown): ListWidgetConfig {
  const c = asRecord(config);
  return {
    ...readWidgetAppearance(c),
    maxItems: maxItems(c?.maxItems),
    sortBy: oneOf(c?.sortBy, ['manual', 'name', 'name-desc'] as const, 'manual'),
    showAddButton: bool(c?.showAddButton, true),
  };
}

function compactConfig(
  config: unknown,
  knownKeys: ReadonlySet<string>,
  values: object,
  defaults: Record<string, unknown>
): Record<string, unknown> {
  const source = asRecord(config) ?? {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (!knownKeys.has(key)) out[key] = value;
  }
  for (const [key, value] of Object.entries(values)) {
    if (value !== defaults[key]) out[key] = value;
  }
  return out;
}

const APPEARANCE_KEYS = new Set(['accentColor', 'fontSize', 'fontFamily']);
const CLOCK_KEYS = new Set([...APPEARANCE_KEYS, 'timeFormat', 'showSeconds', 'showDate']);
const CALENDAR_KEYS = new Set([
  ...APPEARANCE_KEYS,
  'weekStartsOn',
  'showWeekdayHeaders',
  'showTitle',
  'highlightToday',
]);
const LIST_KEYS = new Set([...APPEARANCE_KEYS, 'maxItems', 'sortBy', 'showAddButton']);

const APPEARANCE_DEFAULTS = { accentColor: null, fontSize: 'medium', fontFamily: null };
const CLOCK_DEFAULTS = {
  ...APPEARANCE_DEFAULTS,
  timeFormat: 'system',
  showSeconds: false,
  showDate: true,
};
const CALENDAR_DEFAULTS = {
  ...APPEARANCE_DEFAULTS,
  weekStartsOn: 'monday',
  showWeekdayHeaders: true,
  showTitle: true,
  highlightToday: true,
};
const LIST_DEFAULTS = {
  ...APPEARANCE_DEFAULTS,
  maxItems: null,
  sortBy: 'manual',
  showAddButton: true,
};

/** Canonical config for storage: drops values equal to defaults while keeping
 *  unknown keys written by other widget features. */
export function compactClockConfig(config: unknown): Record<string, unknown> {
  return compactConfig(config, CLOCK_KEYS, readClockConfig(config), CLOCK_DEFAULTS);
}

export function compactCalendarConfig(config: unknown): Record<string, unknown> {
  return compactConfig(config, CALENDAR_KEYS, readCalendarConfig(config), CALENDAR_DEFAULTS);
}

export function compactListConfig(config: unknown): Record<string, unknown> {
  return compactConfig(config, LIST_KEYS, readListConfig(config), LIST_DEFAULTS);
}
