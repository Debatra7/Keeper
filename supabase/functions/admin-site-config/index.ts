/**
 * admin-site-config Edge Function
 *
 * Verifies the HMAC-signed admin session token issued by `admin-auth`
 * and updates `public.keeper_site_config` using the service role key,
 * so admin-authenticated sessions can persist global site config without
 * requiring a separate Supabase user login.
 */

import { createHmac } from 'node:crypto';
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, apikey, x-admin-token',
};

function signToken(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('hex');
}

function constantTimeEqual(aStr: string, bStr: string): boolean {
  const encoder = new TextEncoder();
  const a = encoder.encode(aStr.padEnd(256));
  const b = encoder.encode(bStr.padEnd(256));
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function verifyAdminToken(token: string, secret: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return false;

  const expectedSig = signToken(encoded, secret);
  if (!constantTimeEqual(sig, expectedSig)) return false;

  try {
    const payload = JSON.parse(atob(encoded)) as { role?: string; exp?: number };
    if (payload.role !== 'admin') return false;
    if (typeof payload.exp === 'number' && payload.exp < Math.floor(Date.now() / 1000)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

interface StarterSite {
  name: string;
  url: string;
}

interface StarterCategory {
  name: string;
  color: string | null;
  sites: StarterSite[];
}

const MAX_STARTER_CATEGORIES = 20;
const MAX_STARTER_SITES_PER_CATEGORY = 50;
const MAX_STARTER_SITES_TOTAL = 200;

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function cleanColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(trimmed) ? trimmed : null;
}

function cleanUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 4096) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) return null;
  const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(normalized);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.protocol = url.protocol.toLowerCase();
    url.hostname = url.hostname.toLowerCase();
    if (
      (url.protocol === 'https:' && url.port === '443') ||
      (url.protocol === 'http:' && url.port === '80')
    ) {
      url.port = '';
    }
    url.hash = '';
    if (url.pathname === '/') url.pathname = '';
    const canonical = url.toString().replace(/\/$/, '');
    return canonical.length <= 4096 ? canonical : null;
  } catch {
    return null;
  }
}

function sanitizeGradientPresets(input: unknown): string[][] {
  if (!Array.isArray(input)) return [];
  const out: string[][] = [];
  for (const raw of input.slice(0, 24)) {
    if (!Array.isArray(raw)) continue;
    const stops = raw
      .map((c) => cleanColor(c))
      .filter((c): c is string => c !== null)
      .slice(0, 7);
    if (stops.length >= 2) out.push(stops);
  }
  return out;
}

function sanitizeStarterWorkspace(input: unknown): StarterCategory[] {
  if (!Array.isArray(input)) return [];
  const out: StarterCategory[] = [];
  let totalSites = 0;

  for (const rawCategory of input.slice(0, MAX_STARTER_CATEGORIES)) {
    if (!rawCategory || typeof rawCategory !== 'object' || Array.isArray(rawCategory)) continue;
    const category = rawCategory as Record<string, unknown>;
    const name = cleanText(category.name, 200);
    if (!name) continue;

    const sites: StarterSite[] = [];
    const seenUrls = new Set<string>();
    const rawSites = Array.isArray(category.sites) ? category.sites : [];
    for (const rawSite of rawSites.slice(0, MAX_STARTER_SITES_PER_CATEGORY)) {
      if (totalSites >= MAX_STARTER_SITES_TOTAL) break;
      if (!rawSite || typeof rawSite !== 'object' || Array.isArray(rawSite)) continue;
      const site = rawSite as Record<string, unknown>;
      const siteName = cleanText(site.name, 300);
      const url = cleanUrl(site.url);
      if (!siteName || !url) continue;
      const dedupeKey = url;
      if (seenUrls.has(dedupeKey)) continue;
      seenUrls.add(dedupeKey);
      sites.push({ name: siteName, url });
      totalSites++;
    }

    out.push({
      name,
      color: cleanColor(category.color),
      sites,
    });
  }

  return out;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  // Normalize identically to admin-auth so HMAC tokens verify correctly even
  // if the stored secret picked up stray quotes/whitespace when it was set.
  const configuredKey = Deno.env
    .get('ADMIN_KEY')
    ?.trim()
    .replace(/^["']+|["']+$/g, '');
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!configuredKey || !supabaseUrl || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: 'Server configuration incomplete' }), {
      status: 503,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const headerToken =
    req.headers.get('x-admin-token') ||
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
    '';

  if (!headerToken || !verifyAdminToken(headerToken.trim(), configuredKey)) {
    return new Response(JSON.stringify({ error: 'Unauthorized admin session' }), {
      status: 401,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
      status: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);

  // Preference values are admin-managed and fetched live; on save, missing
  // fields fall back to the currently stored row (then to install defaults)
  // rather than overwriting live settings with baked-in literals.
  const { data: existing } = await supabase
    .from('keeper_site_config')
    .select('*')
    .eq('id', 'global')
    .maybeSingle();
  const prev = (column: string): unknown =>
    existing && typeof existing === 'object'
      ? (existing as Record<string, unknown>)[column]
      : undefined;
  const prevStr = (column: string, fallback: string): string => {
    const v = prev(column);
    return typeof v === 'string' && v ? v : fallback;
  };

  const row: Record<string, unknown> = {
    id: 'global',
    favicon_url:
      typeof body.faviconUrl === 'string'
        ? body.faviconUrl || null
        : (prev('favicon_url') ?? null),
    site_title:
      typeof body.siteTitle === 'string' && body.siteTitle
        ? body.siteTitle
        : prevStr('site_title', 'Keeper'),
    default_accent:
      typeof body.defaultAccent === 'string' && body.defaultAccent
        ? body.defaultAccent
        : prevStr('default_accent', '#a8b5ff'),
    default_background:
      body.defaultBackground === 'solid' ||
      body.defaultBackground === 'gradient' ||
      body.defaultBackground === 'image'
        ? body.defaultBackground
        : prev('default_background') === 'gradient' || prev('default_background') === 'image'
          ? prev('default_background')
          : 'solid',
    default_color1:
      typeof body.defaultColor1 === 'string' && body.defaultColor1
        ? body.defaultColor1
        : prevStr('default_color1', '#08090b'),
    default_color2:
      typeof body.defaultColor2 === 'string' && body.defaultColor2
        ? body.defaultColor2
        : prevStr('default_color2', '#242832'),
    default_image:
      typeof body.defaultImage === 'string'
        ? body.defaultImage || null
        : (prev('default_image') ?? null),
    default_font:
      typeof body.defaultFont === 'string' && body.defaultFont
        ? body.defaultFont
        : prevStr('default_font', 'Roboto'),
    default_font_size:
      body.defaultFontSize === 14 ||
      body.defaultFontSize === 16 ||
      body.defaultFontSize === 20 ||
      body.defaultFontSize === 24
        ? body.defaultFontSize
        : prev('default_font_size') === 14 ||
            prev('default_font_size') === 20 ||
            prev('default_font_size') === 24
          ? prev('default_font_size')
          : 16,
    allowed_fonts: Array.isArray(body.allowedFonts) ? body.allowedFonts : undefined,
    accent_palette: Array.isArray(body.accentPalette) ? body.accentPalette : undefined,
    updated_at: new Date().toISOString(),
  };
  if (Array.isArray(body.defaultColors)) {
    const stops = body.defaultColors
      .map((c) => cleanColor(c))
      .filter((c): c is string => c !== null)
      .slice(0, 7);
    if (stops.length >= 2) row.default_colors = stops;
  }
  if (Array.isArray(body.starterWorkspace)) {
    row.starter_workspace = sanitizeStarterWorkspace(body.starterWorkspace);
  }
  if (Array.isArray(body.gradientPresets)) {
    row.gradient_presets = sanitizeGradientPresets(body.gradientPresets);
  }
  if (Array.isArray(body.backgroundPalette)) {
    const colors = body.backgroundPalette
      .map((c) => cleanColor(c))
      .filter((c): c is string => c !== null)
      .slice(0, 50);
    if (colors.length) row.background_palette = colors;
  }

  let { error } = await supabase.from('keeper_site_config').upsert(row);
  // Tolerate the function being deployed before newer columns exist: retry
  // once without each instead of failing the whole save.
  for (const column of [
    'default_colors',
    'starter_workspace',
    'gradient_presets',
    'background_palette',
  ]) {
    if (error && error.message.includes(column)) {
      delete row[column];
      ({ error } = await supabase.from('keeper_site_config').upsert(row));
    }
  }

  if (error) {
    console.error('Failed to upsert keeper_site_config:', error);
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
});
