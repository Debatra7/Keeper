import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  cn,
  uuid,
  createId,
  nowIso,
  clamp,
  formatBytes,
  normalizeUrl,
  isHttpUrl,
  ensureHttpUrl,
  systemAccentColor,
  timeAgo,
} from '../../shared/utilities/core';

describe('cn', () => {
  it('merges tailwind classes', () => {
    expect(cn('px-2', 'px-4')).toBe('px-4');
    expect(cn('a', false, undefined, 'c')).toBe('a c');
  });
});

describe('uuid / createId / nowIso', () => {
  it('generates RFC4122 v4 uuids', () => {
    const id = uuid();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(createId()).not.toBe(id);
  });

  it('nowIso returns a parseable ISO timestamp', () => {
    expect(new Date(nowIso()).getTime()).not.toBeNaN();
  });
});

describe('clamp / formatBytes', () => {
  it('clamps within bounds', () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
    expect(clamp(2, 0, 3)).toBe(2);
  });

  it('formats byte sizes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB');
  });
});

describe('normalizeUrl', () => {
  it('lowercases scheme and host, strips fragment and default ports', () => {
    expect(normalizeUrl('HTTPS://Example.COM/path/?b=2&a=1#frag')).toBe(
      'https://example.com/path/?b=2&a=1'
    );
    expect(normalizeUrl('http://example.com:80/x')).toBe('http://example.com/x');
    expect(normalizeUrl('https://example.com:443/x')).toBe('https://example.com/x');
  });

  it('strips trailing slash on bare origin but keeps query params', () => {
    expect(normalizeUrl('https://example.com/')).toBe('https://example.com');
    expect(normalizeUrl('https://example.com/?a=1')).toBe('https://example.com/?a=1');
  });

  it('keeps meaningful path casing and non-default ports', () => {
    expect(normalizeUrl('https://Example.com/Some/Path')).toBe('https://example.com/Some/Path');
    expect(normalizeUrl('http://example.com:8080/x')).toBe('http://example.com:8080/x');
  });

  it('falls back to trimmed lowercase for unparseable input', () => {
    expect(normalizeUrl('  NOT A URL  ')).toBe('not a url');
  });
});

describe('isHttpUrl / ensureHttpUrl', () => {
  it('accepts only http(s)', () => {
    expect(isHttpUrl('https://a.b')).toBe(true);
    expect(isHttpUrl('http://a.b:8080')).toBe(true);
    expect(isHttpUrl('ftp://a.b')).toBe(false);
    expect(isHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpUrl('not a url')).toBe(false);
  });

  it('prefixes https when scheme is missing', () => {
    expect(ensureHttpUrl('example.com/x')).toBe('https://example.com/x');
    expect(ensureHttpUrl('  https://example.com')).toBe('https://example.com');
    expect(ensureHttpUrl('HTTP://example.com')).toBe('HTTP://example.com');
  });
});

describe('systemAccentColor', () => {
  it('returns fallback without a document', () => {
    // jsdom document exists but has no --accent set
    expect(systemAccentColor()).toBe('#a8b5ff');
    expect(systemAccentColor('#fff')).toBe('#fff');
  });
});

describe('timeAgo', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T12:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('renders relative units', () => {
    expect(timeAgo('2026-01-01T11:59:59Z')).toBe('1s ago');
    expect(timeAgo('2026-01-01T11:59:00Z')).toBe('1m ago');
    expect(timeAgo('2026-01-01T11:00:00Z')).toBe('1h ago');
    expect(timeAgo('2025-12-31T12:00:00Z')).toBe('1d ago');
  });

  it('clamps future timestamps to 1s ago', () => {
    expect(timeAgo('2026-01-02T00:00:00Z')).toBe('1s ago');
  });
});
