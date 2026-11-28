import { describe, it, expect } from 'vitest';
import { parseNetscape } from '../../features/import-export/netscape';

const BASIC = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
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

describe('parseNetscape', () => {
  it('extracts folders and bookmarks with folder paths', () => {
    const r = parseNetscape(BASIC);
    expect(r.bookmarks).toHaveLength(3);
    expect(r.folders).toEqual(['Work']);
    const a = r.bookmarks.find((b) => b.url === 'https://example.com/a');
    expect(a?.folderPath).toEqual(['Work']);
    expect(a?.name).toBe('Example A');
    const b = r.bookmarks.find((b) => b.url === 'https://example.com/b');
    expect(b?.name).toBe('Example & B');
    const root = r.bookmarks.find((b) => b.url === 'https://root.example.com');
    expect(root?.folderPath).toEqual([]);
    expect(r.errors.some((e) => e.includes('notaurl'))).toBe(true);
  });

  it('tracks nested folder paths root-first', () => {
    const html = `<DL><p>
      <DT><H3>Outer</H3>
      <DL><p>
        <DT><H3>Inner</H3>
        <DL><p>
          <DT><A HREF="https://x.com">X</A>
        </DL><p>
        <DT><A HREF="https://y.com">Y</A>
      </DL><p>
    </DL><p>`;
    const r = parseNetscape(html);
    const x = r.bookmarks.find((b) => b.url === 'https://x.com');
    const y = r.bookmarks.find((b) => b.url === 'https://y.com');
    expect(x?.folderPath).toEqual(['Outer', 'Inner']);
    expect(y?.folderPath).toEqual(['Outer']);
    expect(r.folders).toEqual(['Outer', 'Inner']);
  });

  it('decodes entities in names, urls attributes and descriptions', () => {
    const html = `<DL><p>
      <DT><A HREF="https://x.com/?a=1&amp;b=2" DESCRIPTION="Tom &amp; Jerry">A &lt;tag&gt; &#65;</A>
    </DL><p>`;
    const r = parseNetscape(html);
    expect(r.bookmarks).toHaveLength(1);
    expect(r.bookmarks[0].name).toBe('A <tag> A');
    expect(r.bookmarks[0].description).toBe('Tom & Jerry');
  });

  it('falls back to hostname when the anchor label is empty', () => {
    const r = parseNetscape(`<DL><p><DT><A HREF="https://sub.example.com/path"></A></DL><p>`);
    expect(r.bookmarks[0].name).toBe('sub.example.com');
  });

  it('rejects non-http(s) hrefs and missing hrefs', () => {
    const r = parseNetscape(`<DL><p>
      <DT><A HREF="javascript:alert(1)">JS</A>
      <DT><A >No href</A>
      <DT><A HREF="ftp://x.com/f">FTP</A>
      <DT><A HREF="https://ok.com">OK</A>
    </DL><p>`);
    expect(r.bookmarks).toHaveLength(1);
    expect(r.errors).toHaveLength(3);
  });

  it('handles real-world Chrome export quirks (unquoted attrs, extra whitespace)', () => {
    const html = `<DL><p>
      <DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
      <DL><p>
        <DT><A HREF='https://single.example.com'>Single quotes</A>
        <DT><A   HREF = "https://spaced.example.com"   >Spaced</A>
      </DL><p>
    </DL><p>`;
    const r = parseNetscape(html);
    expect(r.bookmarks).toHaveLength(2);
    expect(r.bookmarks.map((b) => b.url)).toContain('https://single.example.com');
    expect(r.bookmarks.map((b) => b.url)).toContain('https://spaced.example.com');
  });

  it('returns empty result for empty/garbage input', () => {
    expect(parseNetscape('').bookmarks).toEqual([]);
    expect(parseNetscape('not html at all').bookmarks).toEqual([]);
  });
});
