import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUrl, isHttpUrl, uuid, clamp } from '../shared/utilities/core';
import { parseNetscape } from '../features/import-export/netscape';
import {
  bookmarkSchema,
  collectionSchema,
  widgetSchema,
  parseOrThrow,
} from '../shared/validation/schemas';
import {
  DEFAULT_SHORTCUTS,
  findShortcutAction,
  readShortcutBindings,
  saveShortcutBindings,
} from '../shared/hooks/useKeyboardShortcuts';
import {
  compactClockConfig,
  readCalendarConfig,
  readClockConfig,
  readListConfig,
  widgetFontScale,
} from '../features/widgets/services/widgetConfig';

test('normalizeUrl keeps meaningful query params', () => {
  assert.equal(
    normalizeUrl('HTTPS://Example.COM/path/?b=2&a=1#frag'),
    'https://example.com/path/?b=2&a=1'
  );
  assert.equal(normalizeUrl('https://example.com/'), 'https://example.com');
  assert.equal(normalizeUrl('http://example.com:80/x'), 'http://example.com/x');
  assert.equal(normalizeUrl('not a url'), 'not a url');
});

test('isHttpUrl', () => {
  assert.equal(isHttpUrl('https://a.b'), true);
  assert.equal(isHttpUrl('ftp://a.b'), false);
  assert.equal(isHttpUrl('javascript:alert(1)'), false);
});

test('uuid + clamp', () => {
  assert.match(uuid(), /^[0-9a-f-]{36}$/);
  assert.equal(clamp(5, 0, 3), 3);
});

const NETSCAPE = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
  <DT><H3 ADD_DATE="1">Work</H3>
  <DL><p>
    <DT><A HREF="https://example.com/a" ADD_DATE="1">Example A</A>
    <DT><A HREF="https://example.com/b">Example &amp; B</A>
  </DL><p>
  <DT><A HREF="notaurl">Bad</A>
  <DT><A HREF="https://root.example.com">Root</A>
</DL><p>`;

test('parseNetscape extracts folders and bookmarks', () => {
  const r = parseNetscape(NETSCAPE);
  assert.equal(r.bookmarks.length, 3);
  assert.equal(r.folders.length, 1);
  const a = r.bookmarks.find((b) => b.url === 'https://example.com/a');
  assert.deepEqual(a?.folderPath, ['Work']);
  assert.equal(a?.name, 'Example A');
  const b = r.bookmarks.find((b) => b.url === 'https://example.com/b');
  assert.equal(b?.name, 'Example & B');
  const root = r.bookmarks.find((b) => b.url === 'https://root.example.com');
  assert.deepEqual(root?.folderPath, []);
  assert.ok(r.errors.some((e) => e.includes('notaurl')));
});

test('bookmarkSchema validates', () => {
  const ok = parseOrThrow(bookmarkSchema, { name: 'X', url: 'https://x.com' });
  assert.equal(ok.tags.length, 0);
  assert.throws(() => parseOrThrow(bookmarkSchema, { name: 'X', url: 'ftp://x' }));
  assert.throws(() => parseOrThrow(bookmarkSchema, { name: '', url: 'https://x' }));
});

test('collectionSchema + widgetSchema', () => {
  assert.equal(parseOrThrow(collectionSchema, { name: 'C' }).isPinned, false);
  assert.throws(() => parseOrThrow(collectionSchema, { name: 'C', color: 'red' }));
  const w = parseOrThrow(widgetSchema, {
    widgetType: 'clock',
    x: 0,
    y: 0,
    width: 100,
    height: 100,
  });
  assert.equal(w.isLocked, false);
  assert.throws(() =>
    parseOrThrow(widgetSchema, { widgetType: 'clock', x: 0, y: 0, width: 10, height: 10 })
  );
});

test('widget config reads defaults and compacts stored values', () => {
  assert.deepEqual(readClockConfig({ timeFormat: '24', showSeconds: true }), {
    accentColor: null,
    fontSize: 'medium',
    timeFormat: '24',
    showSeconds: true,
    showDate: true,
  });
  assert.deepEqual(compactClockConfig({ showSeconds: true, showDate: true, custom: 'keep' }), {
    custom: 'keep',
    showSeconds: true,
  });
  assert.equal(readCalendarConfig({ weekStartsOn: 'sunday' }).weekStartsOn, 'sunday');
  assert.equal(readCalendarConfig({ weekStartsOn: 'friday' }).weekStartsOn, 'monday');
  assert.equal(readListConfig({ maxItems: 8, sortBy: 'name' }).maxItems, 8);
  assert.equal(readListConfig({ maxItems: 0 }).maxItems, null);
  assert.equal(widgetFontScale({ fontSize: 'large' }), 1.14);
});

// --- Keyboard shortcuts -------------------------------------------------

const shortcutStore = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => shortcutStore.get(k) ?? null,
  setItem: (k: string, v: string) => void shortcutStore.set(k, v),
  removeItem: (k: string) => void shortcutStore.delete(k),
};

test('shortcut defaults and exact-modifier matching', () => {
  const bindings = readShortcutBindings();
  assert.deepEqual(bindings, DEFAULT_SHORTCUTS);
  const ev = (key: string, ctrl: boolean, shift = false, alt = false) => ({
    key,
    ctrl,
    shift,
    alt,
  });
  assert.equal(findShortcutAction(bindings, ev('k', true)), 'search');
  assert.equal(findShortcutAction(bindings, ev('K', true)), 'search'); // case-insensitive
  assert.equal(findShortcutAction(bindings, ev('h', true, true)), 'dashboard');
  assert.equal(findShortcutAction(bindings, ev('a', true, true)), 'add-site');
  assert.equal(findShortcutAction(bindings, ev(',', true)), 'settings');
  assert.equal(findShortcutAction(bindings, ev('/', true)), 'help');
  // Modifiers must match exactly — no partial hits.
  assert.equal(findShortcutAction(bindings, ev('k', true, true)), null);
  assert.equal(findShortcutAction(bindings, ev('k', false)), null);
  assert.equal(findShortcutAction(bindings, ev('k', true, false, true)), null);
  assert.equal(findShortcutAction(bindings, ev('x', true)), null);
});

test('custom shortcut bindings persist and take precedence', () => {
  const custom = {
    ...DEFAULT_SHORTCUTS,
    search: { key: 's', ctrl: true, shift: false, alt: true },
  };
  saveShortcutBindings(custom);
  const bindings = readShortcutBindings();
  assert.deepEqual(bindings.search, { key: 's', ctrl: true, shift: false, alt: true });
  assert.equal(
    findShortcutAction(bindings, { key: 's', ctrl: true, shift: false, alt: true }),
    'search'
  );
  assert.equal(
    findShortcutAction(bindings, { key: 'k', ctrl: true, shift: false, alt: false }),
    null
  );
  // Corrupt storage falls back to defaults.
  shortcutStore.set('keeper-shortcuts', '{not json');
  assert.deepEqual(readShortcutBindings(), DEFAULT_SHORTCUTS);
  shortcutStore.clear();
});
