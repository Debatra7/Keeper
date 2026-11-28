import { describe, it, expect } from 'vitest';
import {
  regionPrefsFromSettings,
  setRegionPrefs,
  getRegionPrefs,
  createRegionFormatters,
} from '../../shared/utilities/region';

describe('regionPrefsFromSettings', () => {
  it('sanitizes invalid locale/timezone values to null', () => {
    const p = regionPrefsFromSettings({
      locale: 'not-a-locale!!!',
      timezone: 'Mars/Olympus',
      timeFormat: '12',
      dateStyle: 'medium',
    });
    expect(p.locale).toBeNull();
    expect(p.timeZone).toBeNull();
    expect(p.timeFormat).toBe('12');
    expect(p.dateStyle).toBe('medium');
  });

  it('accepts valid values and defaults missing ones to null', () => {
    const p = regionPrefsFromSettings({ locale: 'en-US', timezone: 'UTC', timeFormat: '24' });
    expect(p.locale).toBe('en-US');
    expect(p.timeZone).toBe('UTC');
    expect(p.timeFormat).toBe('24');
    expect(p.dateStyle).toBeNull();
    expect(regionPrefsFromSettings(null)).toEqual({
      locale: null,
      timeZone: null,
      timeFormat: null,
      dateStyle: null,
    });
  });

  it('rejects invalid enum values', () => {
    const p = regionPrefsFromSettings({ timeFormat: '13' as never, dateStyle: 'weird' as never });
    expect(p.timeFormat).toBeNull();
    expect(p.dateStyle).toBeNull();
  });
});

describe('setRegionPrefs / getRegionPrefs', () => {
  it('publishes prefs and updates document lang', () => {
    setRegionPrefs({ locale: 'de-DE', timeZone: null, timeFormat: '24', dateStyle: null });
    expect(getRegionPrefs().locale).toBe('de-DE');
    expect(document.documentElement.lang).toBe('de-DE');
    setRegionPrefs({ locale: null, timeZone: null, timeFormat: null, dateStyle: null });
    expect(document.documentElement.lang).toBe('');
  });
});

describe('createRegionFormatters', () => {
  const value = new Date('2026-03-04T15:30:45Z');

  it('formats time honoring 12/24h preference', () => {
    const f24 = createRegionFormatters({
      locale: 'en-US',
      timeZone: 'UTC',
      timeFormat: '24',
      dateStyle: null,
    });
    const f12 = createRegionFormatters({
      locale: 'en-US',
      timeZone: 'UTC',
      timeFormat: '12',
      dateStyle: null,
    });
    expect(f24.time(value)).toContain('15:30');
    expect(f12.time(value)).toMatch(/3:30/);
    expect(f24.timeWithSeconds(value)).toContain('15:30:45');
  });

  it('formats dates honoring dateStyle', () => {
    const f = createRegionFormatters({
      locale: 'en-US',
      timeZone: 'UTC',
      timeFormat: null,
      dateStyle: 'short',
    });
    expect(f.date(value)).toMatch(/3\/4\/\d{2}/);
  });

  it('zonedParts returns calendar parts in the configured timezone', () => {
    const f = createRegionFormatters({
      locale: null,
      timeZone: 'America/New_York',
      timeFormat: null,
      dateStyle: null,
    });
    const p = f.zonedParts(value); // 15:30 UTC = 10:30 EST (March, before DST)
    expect(p.year).toBe(2026);
    expect(p.month).toBe(3);
    expect(p.day).toBe(4);
    expect(p.weekday).toBe(3); // Wednesday
  });

  it('zonedParts crosses date boundary across timezones', () => {
    const f = createRegionFormatters({
      locale: null,
      timeZone: 'Pacific/Kiritimati', // UTC+14
      timeFormat: null,
      dateStyle: null,
    });
    const p = f.zonedParts(new Date('2026-01-01T10:00:00Z'));
    expect(p.day).toBe(2); // already Jan 2 at UTC+14
  });
});
