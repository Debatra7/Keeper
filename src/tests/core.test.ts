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
