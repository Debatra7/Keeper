import { describe, it, expect, beforeEach } from 'vitest';
import {
  parseGoogleFontLink,
  buildGoogleFontCssUrl,
  syncGoogleFontsToDocument,
} from '../../features/admin/fontUtils';

describe('parseGoogleFontLink', () => {
  it('parses fonts.google.com specimen URLs', () => {
    const r = parseGoogleFontLink('https://fonts.google.com/specimen/Agrave+Pro');
    expect(r?.family).toBe('Agrave Pro');
    expect(r?.stylesheetUrl).toBe(buildGoogleFontCssUrl('Agrave Pro'));
  });

  it('parses selection.family params', () => {
    const r = parseGoogleFontLink(
      'https://fonts.google.com/?selection.family=Roboto+Slab:wght@400;700'
    );
    expect(r?.family).toBe('Roboto Slab');
  });

  it('parses css2 family URLs on fonts.googleapis.com', () => {
    const r = parseGoogleFontLink('https://fonts.googleapis.com/css2?family=Open+Sans:wght@400');
    expect(r?.family).toBe('Open Sans');
    expect(r?.stylesheetUrl).toBe(
      'https://fonts.googleapis.com/css2?family=Open+Sans&display=swap'
    );
  });

  it('accepts bare domains and rejects non-google hosts', () => {
    expect(parseGoogleFontLink('fonts.google.com/specimen/Lato')?.family).toBe('Lato');
    expect(parseGoogleFontLink('https://example.com/specimen/Lato')).toBeNull();
    expect(parseGoogleFontLink('https://fonts.googleapis.com/css2')).toBeNull();
    expect(parseGoogleFontLink('')).toBeNull();
    expect(parseGoogleFontLink('   ')).toBeNull();
  });
});

describe('buildGoogleFontCssUrl', () => {
  it('encodes family names with +', () => {
    expect(buildGoogleFontCssUrl('A B+C')).toBe(
      'https://fonts.googleapis.com/css2?family=A+B%2BC&display=swap'
    );
  });
});

describe('syncGoogleFontsToDocument', () => {
  beforeEach(() => {
    document.head.querySelectorAll('link[data-keeper-font]').forEach((l) => l.remove());
  });

  it('injects link tags for non-static fonts only', () => {
    syncGoogleFontsToDocument(['Roboto', 'Custom Font One']);
    const links = document.head.querySelectorAll('link[data-keeper-font]');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('data-keeper-font')).toBe('Custom Font One');
    expect(links[0].getAttribute('href')).toContain('family=Custom+Font+One');
  });

  it('is idempotent and removes stale fonts', () => {
    syncGoogleFontsToDocument(['Font A']);
    syncGoogleFontsToDocument(['Font A', 'Font B']);
    let links = document.head.querySelectorAll('link[data-keeper-font]');
    expect(links).toHaveLength(2);
    syncGoogleFontsToDocument(['Font B']);
    links = document.head.querySelectorAll('link[data-keeper-font]');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('data-keeper-font')).toBe('Font B');
  });
});
