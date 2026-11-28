import { describe, it, expect } from 'vitest';
import {
  bookmarkSchema,
  collectionSchema,
  widgetSchema,
  listSchema,
  listItemSchema,
  themeSchema,
  settingsSchema,
  parseOrThrow,
  toImageRef,
} from '../../shared/validation/schemas';

describe('imageRefSchema / toImageRef', () => {
  it('accepts url and upload refs, rejects others', () => {
    expect(toImageRef({ type: 'url', url: 'https://x.com/a.png' })).toEqual({
      type: 'url',
      url: 'https://x.com/a.png',
    });
    expect(
      toImageRef({ type: 'upload', asset_id: '123e4567-e89b-42d3-a456-426614174000' })
    ).toEqual({ type: 'upload', asset_id: '123e4567-e89b-42d3-a456-426614174000' });
    expect(toImageRef({ type: 'url', url: 'notaurl' })).toBeNull();
    expect(toImageRef('https://x.com')).toBeNull();
    expect(toImageRef(undefined)).toBeNull();
  });
});

describe('collectionSchema', () => {
  it('applies defaults and validates color', () => {
    const c = parseOrThrow(collectionSchema, { name: 'C' });
    expect(c.isPinned).toBe(false);
    expect(c.sortOrder).toBe(0);
    expect(() => parseOrThrow(collectionSchema, { name: 'C', color: 'red' })).toThrow();
    expect(parseOrThrow(collectionSchema, { name: 'C', color: '#A1B2C3' }).color).toBe('#A1B2C3');
    expect(() => parseOrThrow(collectionSchema, { name: '' })).toThrow();
    expect(() => parseOrThrow(collectionSchema, { name: 'x'.repeat(201) })).toThrow();
  });
});

describe('bookmarkSchema', () => {
  it('requires http(s) url and non-empty name', () => {
    const ok = parseOrThrow(bookmarkSchema, { name: 'X', url: 'https://x.com' });
    expect(ok.tags).toEqual([]);
    expect(() => parseOrThrow(bookmarkSchema, { name: 'X', url: 'ftp://x' })).toThrow();
    expect(() => parseOrThrow(bookmarkSchema, { name: '', url: 'https://x' })).toThrow();
    expect(() =>
      parseOrThrow(bookmarkSchema, { name: 'X', url: 'https://x', tags: ['a'.repeat(51)] })
    ).toThrow();
  });
});

describe('widgetSchema', () => {
  const base = { widgetType: 'clock', x: 0, y: 0, width: 100, height: 100 };

  it('valid widget passes with defaults', () => {
    const w = parseOrThrow(widgetSchema, base);
    expect(w.isLocked).toBe(false);
    expect(w.layout).toEqual({});
  });

  it('rejects bad geometry and unknown types', () => {
    expect(() => parseOrThrow(widgetSchema, { ...base, width: 10, height: 10 })).toThrow();
    expect(() => parseOrThrow(widgetSchema, { ...base, widgetType: 'nope' })).toThrow();
    expect(() => parseOrThrow(widgetSchema, { ...base, x: Number.NaN })).toThrow();
  });
});

describe('listSchema / listItemSchema', () => {
  it('list requires name', () => {
    expect(parseOrThrow(listSchema, { name: 'L' }).config).toEqual({});
    expect(() => parseOrThrow(listSchema, { name: '' })).toThrow();
  });

  it('list item needs a bookmark ref or url', () => {
    const id = '123e4567-e89b-42d3-a456-426614174000';
    expect(() => parseOrThrow(listItemSchema, { listId: id, title: 'T' })).toThrow(
      /bookmark ref or url/
    );
    expect(parseOrThrow(listItemSchema, { listId: id, title: 'T', url: 'https://x.com' }).url).toBe(
      'https://x.com'
    );
    expect(
      parseOrThrow(listItemSchema, {
        listId: id,
        title: 'T',
        bookmarkId: id,
      }).bookmarkId
    ).toBe(id);
  });
});

describe('themeSchema / settingsSchema', () => {
  it('theme defaults version to 1', () => {
    expect(parseOrThrow(themeSchema, { name: 'T' }).themeVersion).toBe(1);
    expect(() => parseOrThrow(themeSchema, { name: 'T', themeVersion: 0 })).toThrow();
  });

  it('settings validates enums and region prefs', () => {
    const s = parseOrThrow(settingsSchema, {
      accentColor: '#112233',
      backgroundMode: 'gradient',
      uiSize: 'large',
      timeFormat: '24',
      dateStyle: 'long',
      locale: 'en-US',
      timezone: 'UTC',
    });
    expect(s.settingsVersion).toBe(1);
    expect(() => parseOrThrow(settingsSchema, { backgroundMode: 'neon' })).toThrow();
    expect(() => parseOrThrow(settingsSchema, { accentColor: 'blue' })).toThrow();
    expect(() =>
      parseOrThrow(settingsSchema, { wallpaperUrls: ['https://x.com/a.png', 'bad'] })
    ).toThrow();
  });
});
