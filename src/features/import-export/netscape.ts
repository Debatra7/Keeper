// Netscape bookmark file parser (spec §11.1). Tolerant of real-world exports.

export interface ParsedBookmark {
  name: string;
  url: string;
  description?: string;
  folderPath: string[]; // ancestor folder names, root-first
}

export interface ParseResult {
  bookmarks: ParsedBookmark[];
  folders: string[];
  errors: string[];
}

const MAX_BOOKMARKS = 5000;
const MAX_DEPTH = 10;

export function parseNetscape(html: string): ParseResult {
  const bookmarks: ParsedBookmark[] = [];
  const folders = new Set<string>();
  const errors: string[] = [];

  // Walk tokens in document order: <H3> opens a folder, </DL> closes one,
  // <A> is a bookmark. Folder path = ancestor stack at the anchor.
  const tokenRe = /<H3[^>]*>([\s\S]*?)<\/H3>|<\/DL>|<DL[^>]*>|<A\s+([^>]*)>([\s\S]*?)<\/A>/gi;
  const stack: string[] = [];
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(html)) !== null) {
    if (m[1] !== undefined) {
      const name = decodeEntities(stripTags(m[1])).trim();
      stack.push(name);
      folders.add(name);
      continue;
    }
    if (m[0].startsWith('</DL>')) {
      if (stack.length > MAX_DEPTH) errors.push('folder nesting too deep');
      stack.pop();
      continue;
    }
    if (m[0].startsWith('<DL')) {
      continue;
    }
    // anchor
    const attrs = m[2] ?? '';
    const label = decodeEntities(stripTags(m[3] ?? '')).trim();
    const href = attr(attrs, 'href');
    const desc = attr(attrs, 'description');
    if (!href || !/^https?:\/\//i.test(href)) {
      errors.push(`skipped invalid url: ${href ?? '(none)'}`);
      continue;
    }
    if (bookmarks.length >= MAX_BOOKMARKS) {
      errors.push(`truncated at ${MAX_BOOKMARKS} bookmarks`);
      break;
    }
    bookmarks.push({
      name: label || hostname(href),
      url: href,
      description: desc || undefined,
      folderPath: [...stack],
    });
  }
  return { bookmarks, folders: [...folders], errors };
}

function attr(attrs: string, name: string): string | null {
  const re = new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`, 'i');
  const m = re.exec(attrs);
  return m ? decodeEntities(m[1]) : null;
}

function stripTags(s: string): string {
  return s.replace(/<[^>]*>/g, '');
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

function hostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}
