import { useMemo, useSyncExternalStore } from 'react';
import type { UserSettings } from '../types/domain';

// Region preferences (locale, timezone, time/date format) live on user
// settings. WorkspaceProvider publishes them into this tiny store so any
// component — including shared ones that can't use context — can format
// dates/times consistently. SettingsPanel publishes draft values while the
// settings form is open so changes preview live and restore on discard.

export interface RegionPrefs {
  locale: string | null;
  timeZone: string | null;
  timeFormat: '12' | '24' | null;
  dateStyle: 'short' | 'medium' | 'long' | 'full' | null;
}

const SYSTEM_PREFS: RegionPrefs = {
  locale: null,
  timeZone: null,
  timeFormat: null,
  dateStyle: null,
};

function validLocale(v: string | null | undefined): string | null {
  if (!v) return null;
  try {
    new Intl.DateTimeFormat(v);
    return v;
  } catch {
    return null;
  }
}

function validTimeZone(v: string | null | undefined): string | null {
  if (!v) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: v });
    return v;
  } catch {
    return null;
  }
}

export function regionPrefsFromSettings(s: Partial<UserSettings> | null | undefined): RegionPrefs {
  const dateStyle = s?.dateStyle;
  return {
    locale: validLocale(s?.locale),
    timeZone: validTimeZone(s?.timezone),
    timeFormat: s?.timeFormat === '12' || s?.timeFormat === '24' ? s.timeFormat : null,
    dateStyle:
      dateStyle === 'short' ||
      dateStyle === 'medium' ||
      dateStyle === 'long' ||
      dateStyle === 'full'
        ? dateStyle
        : null,
  };
}

let current: RegionPrefs = SYSTEM_PREFS;
const listeners = new Set<() => void>();

export function setRegionPrefs(prefs: RegionPrefs) {
  current = prefs;
  if (typeof document !== 'undefined') document.documentElement.lang = prefs.locale ?? '';
  for (const l of listeners) l();
}

export function getRegionPrefs(): RegionPrefs {
  return current;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useRegionPrefs(): RegionPrefs {
  return useSyncExternalStore(subscribe, getRegionPrefs);
}

export type DateInput = Date | string | number;

export interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;
  weekday: number; // 0 = Sunday
}

export interface RegionFormatters {
  /** Format with explicit Intl options; locale + timezone prefs applied. */
  format(value: DateInput, options?: Intl.DateTimeFormatOptions): string;
  /** Date only, honoring the date-style preference. */
  date(value: DateInput): string;
  /** Time only (h:mm), honoring the 12/24-hour preference. */
  time(value: DateInput): string;
  /** Time with seconds, honoring the 12/24-hour preference. */
  timeWithSeconds(value: DateInput): string;
  /** Date + time combined. */
  dateTime(value: DateInput): string;
  /** Calendar parts of `value` as seen in the configured timezone. */
  zonedParts(value: DateInput): ZonedParts;
}

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function createRegionFormatters(prefs: RegionPrefs): RegionFormatters {
  const locale = prefs.locale ?? undefined;
  const timeZone = prefs.timeZone ?? undefined;
  const cache = new Map<string, Intl.DateTimeFormat>();
  const formatter = (options?: Intl.DateTimeFormatOptions) => {
    const key = JSON.stringify(options ?? {});
    let f = cache.get(key);
    if (!f) {
      f = new Intl.DateTimeFormat(locale, { ...options, timeZone });
      cache.set(key, f);
    }
    return f;
  };
  const partsFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
  });
  const toDate = (v: DateInput) => (v instanceof Date ? v : new Date(v));

  const hour12 = prefs.timeFormat === '12' ? true : prefs.timeFormat === '24' ? false : undefined;
  const timeOptions: Intl.DateTimeFormatOptions = {
    hour: '2-digit',
    minute: '2-digit',
    ...(hour12 === undefined ? {} : { hour12 }),
  };
  const timeWithSecondsOptions: Intl.DateTimeFormatOptions = {
    ...timeOptions,
    second: '2-digit',
  };
  const dateOptions: Intl.DateTimeFormatOptions = prefs.dateStyle
    ? { dateStyle: prefs.dateStyle }
    : {};

  return {
    format: (value, options) => formatter(options).format(toDate(value)),
    date: (value) => formatter(dateOptions).format(toDate(value)),
    time: (value) => formatter(timeOptions).format(toDate(value)),
    timeWithSeconds: (value) => formatter(timeWithSecondsOptions).format(toDate(value)),
    dateTime: (value) =>
      `${formatter(dateOptions).format(toDate(value))}, ${formatter(timeOptions).format(toDate(value))}`,
    zonedParts: (value) => {
      const parts = partsFormatter.formatToParts(toDate(value));
      const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
      return {
        year: Number(get('year')),
        month: Number(get('month')),
        day: Number(get('day')),
        weekday: Math.max(0, WEEKDAY_NAMES.indexOf(get('weekday'))),
      };
    },
  };
}

export function useFormatters(): RegionFormatters {
  const prefs = useRegionPrefs();
  return useMemo(() => createRegionFormatters(prefs), [prefs]);
}
