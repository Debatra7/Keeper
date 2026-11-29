import { describe, it, expect } from 'vitest';
import {
  readWidgetAppearance,
  widgetFontScale,
  readClockConfig,
  readCalendarConfig,
  readListConfig,
  compactClockConfig,
  compactCalendarConfig,
  compactListConfig,
} from '../../features/widgets/services/widgetConfig';

describe('readWidgetAppearance', () => {
  it('defaults and validates accent color + font size', () => {
    expect(readWidgetAppearance(null)).toEqual({
      accentColor: null,
      fontSize: 'medium',
      fontFamily: null,
    });
    expect(
      readWidgetAppearance({ accentColor: '#AABBCC', fontSize: 'large', fontFamily: 'Orbitron' })
    ).toEqual({
      accentColor: '#aabbcc',
      fontSize: 'large',
      fontFamily: 'Orbitron',
    });
    expect(readWidgetAppearance({ accentColor: 'red', fontSize: 'huge' })).toEqual({
      accentColor: null,
      fontSize: 'medium',
      fontFamily: null,
    });
    expect(readWidgetAppearance({ fontFamily: "bad';font:x" }).fontFamily).toBeNull();
  });
});

describe('widgetFontScale', () => {
  it('maps font sizes to scales', () => {
    expect(widgetFontScale({ fontSize: 'small' })).toBe(0.88);
    expect(widgetFontScale({ fontSize: 'medium' })).toBe(1);
    expect(widgetFontScale({ fontSize: 'large' })).toBe(1.14);
    expect(widgetFontScale({})).toBe(1);
  });
});

describe('readClockConfig', () => {
  it('returns defaults for empty config', () => {
    expect(readClockConfig(undefined)).toEqual({
      accentColor: null,
      fontSize: 'medium',
      fontFamily: null,
      timeFormat: 'system',
      showSeconds: false,
      showDate: true,
    });
  });

  it('reads stored values and ignores invalid ones', () => {
    const c = readClockConfig({
      timeFormat: '24',
      showSeconds: true,
      showDate: false,
      accentColor: '#123456',
    });
    expect(c.timeFormat).toBe('24');
    expect(c.showSeconds).toBe(true);
    expect(c.showDate).toBe(false);
    expect(c.accentColor).toBe('#123456');
    expect(readClockConfig({ timeFormat: '13' }).timeFormat).toBe('system');
  });
});

describe('readCalendarConfig', () => {
  it('validates weekStartsOn', () => {
    expect(readCalendarConfig({ weekStartsOn: 'sunday' }).weekStartsOn).toBe('sunday');
    expect(readCalendarConfig({ weekStartsOn: 'friday' }).weekStartsOn).toBe('monday');
    expect(readCalendarConfig({}).highlightToday).toBe(true);
  });
});

describe('readListConfig', () => {
  it('validates maxItems range and sortBy', () => {
    expect(readListConfig({ maxItems: 8, sortBy: 'name' }).maxItems).toBe(8);
    expect(readListConfig({ maxItems: 0 }).maxItems).toBeNull();
    expect(readListConfig({ maxItems: 101 }).maxItems).toBeNull();
    expect(readListConfig({ maxItems: 2.5 }).maxItems).toBeNull();
    expect(readListConfig({ sortBy: 'name-desc' }).sortBy).toBe('name-desc');
    expect(readListConfig({ sortBy: 'bogus' }).sortBy).toBe('manual');
  });
});

describe('compact*Config', () => {
  it('drops values equal to defaults but keeps unknown keys', () => {
    const out = compactClockConfig({
      showSeconds: true,
      showDate: true, // default — dropped
      timeFormat: 'system', // default — dropped
      customKey: 'keep',
    });
    expect(out).toEqual({ customKey: 'keep', showSeconds: true });
  });

  it('keeps non-default values', () => {
    const out = compactClockConfig({ timeFormat: '24', showDate: false });
    expect(out.timeFormat).toBe('24');
    expect(out.showDate).toBe(false);
  });

  it('compactCalendarConfig and compactListConfig behave the same', () => {
    expect(compactCalendarConfig({ weekStartsOn: 'monday', showTitle: false })).toEqual({
      showTitle: false,
    });
    expect(compactListConfig({ maxItems: 5, showAddButton: true })).toEqual({ maxItems: 5 });
    expect(compactListConfig(null)).toEqual({});
  });
});
