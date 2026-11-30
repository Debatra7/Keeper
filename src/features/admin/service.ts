import { useEffect, useState } from 'react';
import { supabase, isSupabaseConfigured } from '../../infrastructure/supabase/client';
import { syncGoogleFontsToDocument } from './fontUtils';
import { INITIAL_SITE_CONFIG, type SiteConfig } from './types';
import { sanitizeStarterWorkspace, type StarterCategory } from './starterWorkspace';

// Admin site-config service (spec §21.21–21.22). Reads are public; writes go
// through the admin-* edge functions with an HMAC session token issued by
// admin-auth — the ADMIN_KEY secret never reaches the browser.

const STORAGE_KEY = 'keeper_site_config';
const PENDING_SYNC_KEY = 'keeper_site_config_pending_sync';
const CONFIG_EVENT = 'keeper:site-config-updated';

const GRADIENT_PRESET_MAX = 24;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const COLOR_LIST_MAX = 50;

/** Sanitizes a palette-style list: lowercase hex colors, capped at 50. */
function sanitizeHexColorList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((c): c is string => typeof c === 'string' && HEX_COLOR.test(c))
    .map((c) => c.toLowerCase())
    .slice(0, COLOR_LIST_MAX);
}

/** Sanitizes saved blend presets: each entry is 2–7 lowercase hex stops. */
export function sanitizeGradientPresets(input: unknown): string[][] {
  if (!Array.isArray(input)) return [];
  const out: string[][] = [];
  for (const raw of input.slice(0, GRADIENT_PRESET_MAX)) {
    if (!Array.isArray(raw)) continue;
    const stops = raw
      .filter((c): c is string => typeof c === 'string' && HEX_COLOR.test(c))
      .map((c) => c.toLowerCase())
      .slice(0, 7);
    if (stops.length >= 2) out.push(stops);
  }
  return out;
}

const ADMIN_TOKEN_KEY = 'keeper_admin_token';
const ADMIN_EXPIRES_KEY = 'keeper_admin_expires_at';
export const ADMIN_SESSION_DURATION_MS = 60 * 60 * 1000;

function functionsBase(): string | null {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  return url ? `${url.replace(/\/$/, '')}/functions/v1` : null;
}

function gatewayHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  const key =
    (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ??
    (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined);
  if (key) {
    // Edge-function gateway JWT verification wants a Bearer token; apikey is
    // kept for PostgREST-style gateways and older deployments.
    headers.apikey = key;
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

// ---- site config: local cache + public remote read ----

export function readLocalSiteConfig(): SiteConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return INITIAL_SITE_CONFIG;
    const parsed = JSON.parse(raw) as Partial<SiteConfig>;
    return {
      ...INITIAL_SITE_CONFIG,
      ...parsed,
      allowedFonts:
        Array.isArray(parsed.allowedFonts) && parsed.allowedFonts.length
          ? parsed.allowedFonts
          : INITIAL_SITE_CONFIG.allowedFonts,
      accentPalette:
        Array.isArray(parsed.accentPalette) && parsed.accentPalette.length
          ? parsed.accentPalette
          : INITIAL_SITE_CONFIG.accentPalette,
      backgroundPalette: (() => {
        const list = sanitizeHexColorList(parsed.backgroundPalette);
        return list.length ? list : INITIAL_SITE_CONFIG.backgroundPalette;
      })(),
      defaultColors: (() => {
        const stops = Array.isArray(parsed.defaultColors)
          ? parsed.defaultColors.filter(
              (c): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)
            )
          : [];
        return stops.length >= 2 ? stops.slice(0, 7) : INITIAL_SITE_CONFIG.defaultColors;
      })(),
      starterWorkspace: Array.isArray(parsed.starterWorkspace)
        ? sanitizeStarterWorkspace(parsed.starterWorkspace)
        : [],
      gradientPresets: Array.isArray(parsed.gradientPresets)
        ? sanitizeGradientPresets(parsed.gradientPresets)
        : INITIAL_SITE_CONFIG.gradientPresets,
    };
  } catch {
    return INITIAL_SITE_CONFIG;
  }
}

/** The starter workspace is fetched once, then owned locally: it seeds the
 *  user's workspace and later admin-side changes must not overwrite the
 *  stored copy. Returns null when the cache has no starterWorkspace key yet
 *  (never fetched), so the first remote value can populate it. */
export function readStoredStarterWorkspace(): StarterCategory[] | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { starterWorkspace?: unknown };
    if (!Array.isArray(parsed.starterWorkspace)) return null;
    return sanitizeStarterWorkspace(parsed.starterWorkspace);
  } catch {
    return null;
  }
}

export function saveLocalSiteConfig(config: SiteConfig) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    window.dispatchEvent(new CustomEvent<SiteConfig>(CONFIG_EVENT, { detail: config }));
  } catch (err) {
    console.error('Failed to save local site config:', err);
  }
}

export function hasPendingRemoteSiteConfigSync(): boolean {
  try {
    return localStorage.getItem(PENDING_SYNC_KEY) === '1';
  } catch {
    return false;
  }
}

function setPendingRemoteSiteConfigSync(pending: boolean) {
  try {
    if (pending) localStorage.setItem(PENDING_SYNC_KEY, '1');
    else localStorage.removeItem(PENDING_SYNC_KEY);
  } catch {
    // ignore storage errors
  }
}

export interface SiteConfigState {
  config: SiteConfig;
  /** True once the remote public config has been fetched or the fetch failed. */
  ready: boolean;
}

/** React hook: local cache first, remote public config merged in when reachable. */
export function useSiteConfigState(): SiteConfigState {
  const [state, setState] = useState<SiteConfigState>({
    config: readLocalSiteConfig(),
    ready: false,
  });

  useEffect(() => {
    let active = true;
    const syncFromEvent = (e: Event) => {
      const detail = (e as CustomEvent<SiteConfig>).detail;
      const config = detail ?? readLocalSiteConfig();
      setState({ config, ready: true });
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        setState((prev) => ({ ...prev, config: readLocalSiteConfig() }));
      }
    };
    window.addEventListener(CONFIG_EVENT, syncFromEvent);
    window.addEventListener('storage', onStorage);

    const markReady = () => setState((prev) => (prev.ready ? prev : { ...prev, ready: true }));

    if (hasPendingRemoteSiteConfigSync()) {
      markReady();
    } else {
      void fetchRemoteSiteConfig().then((remote) => {
        if (!active) return;
        if (remote && !hasPendingRemoteSiteConfigSync()) {
          // Public clients always use the remote starter workspace so browsers
          // that cached an empty copy pick up starter content once configured.
          saveLocalSiteConfig(remote);
          setState({ config: remote, ready: true });
        } else {
          markReady();
        }
      });
    }
    return () => {
      active = false;
      window.removeEventListener(CONFIG_EVENT, syncFromEvent);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return state;
}

export function useSiteConfig(): SiteConfig {
  return useSiteConfigState().config;
}

function rowToSiteConfig(data: Record<string, unknown>): SiteConfig {
  const str = (v: unknown, fallback: string) => (typeof v === 'string' && v ? v : fallback);
  return {
    faviconUrl: str(data.favicon_url, ''),
    siteTitle: str(data.site_title, INITIAL_SITE_CONFIG.siteTitle),
    defaultAccent: str(data.default_accent, INITIAL_SITE_CONFIG.defaultAccent),
    defaultBackground:
      data.default_background === 'gradient' || data.default_background === 'image'
        ? data.default_background
        : 'solid',
    defaultColor1: str(data.default_color1, INITIAL_SITE_CONFIG.defaultColor1),
    defaultColor2: str(data.default_color2, INITIAL_SITE_CONFIG.defaultColor2),
    defaultColors: (() => {
      const stops = Array.isArray(data.default_colors)
        ? (data.default_colors as unknown[]).filter(
            (c): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)
          )
        : [];
      return stops.length >= 2
        ? stops.slice(0, 7)
        : [
            str(data.default_color1, INITIAL_SITE_CONFIG.defaultColor1),
            str(data.default_color2, INITIAL_SITE_CONFIG.defaultColor2),
          ];
    })(),
    defaultImage: str(data.default_image, ''),
    defaultFont: str(data.default_font, INITIAL_SITE_CONFIG.defaultFont),
    defaultFontSize:
      data.default_font_size === 14 ||
      data.default_font_size === 20 ||
      data.default_font_size === 24
        ? data.default_font_size
        : 16,
    allowedFonts: Array.isArray(data.allowed_fonts)
      ? (data.allowed_fonts as unknown[]).filter((f): f is string => typeof f === 'string')
      : INITIAL_SITE_CONFIG.allowedFonts,
    accentPalette: Array.isArray(data.accent_palette)
      ? (data.accent_palette as unknown[]).filter((c): c is string => typeof c === 'string')
      : INITIAL_SITE_CONFIG.accentPalette,
    backgroundPalette: (() => {
      const list = sanitizeHexColorList(data.background_palette);
      return list.length ? list : INITIAL_SITE_CONFIG.backgroundPalette;
    })(),
    starterWorkspace: Array.isArray(data.starter_workspace)
      ? sanitizeStarterWorkspace(data.starter_workspace)
      : [],
    gradientPresets: Array.isArray(data.gradient_presets)
      ? sanitizeGradientPresets(data.gradient_presets)
      : INITIAL_SITE_CONFIG.gradientPresets,
  };
}

export async function fetchRemoteSiteConfig(): Promise<SiteConfig | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase
      .from('keeper_site_config')
      .select('*')
      .eq('id', 'global')
      .maybeSingle();
    if (error || !data) return null;
    return rowToSiteConfig(data as Record<string, unknown>);
  } catch (err) {
    console.warn('Could not fetch remote site config:', err);
    return null;
  }
}

/** Saves locally always; remotely only with a valid admin token. Returns true
 *  when the remote write succeeded (or there is no remote to write to). */
export async function saveRemoteSiteConfig(config: SiteConfig): Promise<boolean> {
  saveLocalSiteConfig(config);
  const base = functionsBase();
  const adminToken = getAdminToken();

  if (base && adminToken) {
    try {
      const res = await fetch(`${base}/admin-site-config`, {
        method: 'POST',
        headers: gatewayHeaders({
          'Content-Type': 'application/json',
          'x-admin-token': adminToken,
        }),
        body: JSON.stringify(config),
      });
      if (res.ok) {
        setPendingRemoteSiteConfigSync(false);
        return true;
      }
      const errBody = await res.text().catch(() => '');
      console.error('admin-site-config failed:', res.status, errBody);
    } catch (err) {
      console.error('Error calling admin-site-config:', err);
    }
    setPendingRemoteSiteConfigSync(true);
    return false;
  }

  if (!base) {
    setPendingRemoteSiteConfigSync(false);
    return true;
  }
  setPendingRemoteSiteConfigSync(true);
  return false;
}

export async function uploadFavicon(
  file: File
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const base = functionsBase();
  const adminToken = getAdminToken();
  if (!base || !adminToken) {
    return { ok: false, error: 'Admin session required to upload a favicon.' };
  }
  const maxSize = 2 * 1024 * 1024;
  if (file.size > maxSize) {
    return { ok: false, error: 'Favicon file must be under 2 MB.' };
  }
  const allowed = [
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/svg+xml',
    'image/x-icon',
    'image/vnd.microsoft.icon',
  ];
  if (!allowed.includes(file.type)) {
    return {
      ok: false,
      error: 'Unsupported file type. Please use PNG, JPEG, WebP, SVG, or ICO.',
    };
  }
  try {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${base}/admin-favicon-upload`, {
      method: 'POST',
      headers: gatewayHeaders({ 'x-admin-token': adminToken }),
      body: form,
    });
    const data = (await res.json()) as { ok?: boolean; url?: string; error?: string };
    if (!res.ok || !data.url) {
      return { ok: false, error: data.error || 'Failed to upload favicon.' };
    }
    return { ok: true, url: data.url };
  } catch (err) {
    console.error('Favicon upload error:', err);
    return { ok: false, error: 'Network error uploading favicon.' };
  }
}

/** Applies the configured branding to the document: title, favicon, fonts. */
export function applySiteConfigToDocument(config: SiteConfig) {
  if (config.siteTitle) document.title = config.siteTitle;
  if (config.faviconUrl) {
    let link = document.querySelector<HTMLLinkElement>("link[rel*='icon']");
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.href = config.faviconUrl;
  }
  syncGoogleFontsToDocument([...config.allowedFonts, config.defaultFont]);
}

// ---- admin session (token issued by admin-auth edge function) ----

export type AdminAuthResult = { ok: true } | { ok: false; error: string };

export async function verifyAdminKey(key: string): Promise<AdminAuthResult> {
  const base = functionsBase();
  if (!base) return { ok: false, error: 'Supabase is not configured for this deployment.' };
  try {
    const res = await fetch(`${base}/admin-auth`, {
      method: 'POST',
      headers: gatewayHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ key }),
    });
    const data = (await res.json()) as { token?: string; error?: string };
    if (!res.ok || !data.token) {
      return { ok: false, error: data.error ?? 'Invalid admin key' };
    }
    sessionStorage.setItem(ADMIN_TOKEN_KEY, data.token);
    sessionStorage.setItem(ADMIN_EXPIRES_KEY, String(Date.now() + ADMIN_SESSION_DURATION_MS));
    return { ok: true };
  } catch {
    return { ok: false, error: 'Could not reach authentication service. Check your connection.' };
  }
}

// ---- admin analytics (aggregates via admin-analytics edge function) ----

export interface BreakdownRow {
  name: string;
  count: number;
  users?: number;
  singleSessionUsers?: number;
  lastSeen?: string;
}

export interface DailyActivity {
  date: string;
  active: number;
  events: number;
  newActors: number;
  eventsByName: Record<string, number>;
  features: Record<string, number>;
}

export interface TrafficWindow {
  actors: number;
  registeredActors: number;
  events: number;
}

export interface AdminAnalytics {
  windowDays: number;
  rangeDays: number;
  truncated: boolean;
  totals: {
    events: number;
    uniqueActors: number;
    returningActors: number;
    registeredUsers: number;
    activeUsers: number;
    signups: number;
    lastEventAt: string | null;
  };
  presence?: {
    windowMinutes: number;
    usersOnline: number;
    devicesOnline: number;
  };
  traffic?: {
    day: TrafficWindow;
    week: TrafficWindow;
    month: TrafficWindow;
  };
  daily: DailyActivity[];
  dailySignups: { date: string; count: number }[];
  eventsByName: BreakdownRow[];
  platforms: BreakdownRow[];
  appVersions: BreakdownRow[];
  signupPlatforms: BreakdownRow[];
  // Rollup-backed sections (analytics expansion migration).
  activity?: {
    dau: number;
    wau: number;
    mau: number;
    newActors: number;
    registeredActive: number;
  };
  rollups?: { date: string; metrics: Record<string, number> }[];
  cohorts?: {
    cohort: string;
    size: number;
    d1: number | null;
    d7: number | null;
    d30: number | null;
  }[];
  conversion?: {
    linkedActors: number;
    anonymousActorsInWindow: number;
    rate: number | null;
  } | null;
  opsHealth?: {
    name: string;
    count: number;
    errors: number;
    avgDurationMs: number | null;
    p95DurationMs: number | null;
  }[];
}

export async function fetchAdminAnalytics(days = 30): Promise<AdminAnalytics | null> {
  const base = functionsBase();
  const adminToken = getAdminToken();
  if (!base || !adminToken) return null;
  try {
    const res = await fetch(`${base}/admin-analytics`, {
      method: 'POST',
      headers: gatewayHeaders({
        'Content-Type': 'application/json',
        'x-admin-token': adminToken,
      }),
      body: JSON.stringify({ days }),
    });
    if (!res.ok) {
      console.error('admin-analytics failed:', res.status, await res.text().catch(() => ''));
      return null;
    }
    return (await res.json()) as AdminAnalytics;
  } catch (err) {
    console.error('Error calling admin-analytics:', err);
    return null;
  }
}

export interface DimensionRow {
  name: string;
  pageviews: number;
  visitors: number;
}

export interface CustomEventRow {
  name: string;
  count: number;
}

export interface VercelAnalytics {
  configured: boolean;
  error?: string;
  windowDays?: number;
  totals?: { pageviews: number; visitors: number; customEvents: number };
  daily?: { date: string; pageviews: number; visitors: number }[];
  windows?: {
    day: { pageviews: number; visitors: number } | null;
    week: { pageviews: number; visitors: number } | null;
    month: { pageviews: number; visitors: number } | null;
  };
  hourly?: { hour: number; pageviews: number; visitors: number }[];
  topPages?: DimensionRow[];
  countries?: DimensionRow[];
  devices?: DimensionRow[];
  browsers?: DimensionRow[];
  os?: DimensionRow[];
  referrers?: DimensionRow[];
  customEvents?: CustomEventRow[];
  featureUsage?: CustomEventRow[];
}

export async function fetchVercelAnalytics(days = 30): Promise<VercelAnalytics | null> {
  const base = functionsBase();
  const adminToken = getAdminToken();
  if (!base || !adminToken) return null;
  try {
    const res = await fetch(`${base}/admin-vercel-analytics`, {
      method: 'POST',
      headers: gatewayHeaders({
        'Content-Type': 'application/json',
        'x-admin-token': adminToken,
      }),
      body: JSON.stringify({ days }),
    });
    if (!res.ok) {
      console.error('admin-vercel-analytics failed:', res.status, await res.text().catch(() => ''));
      return null;
    }
    return (await res.json()) as VercelAnalytics;
  } catch (err) {
    console.error('Error calling admin-vercel-analytics:', err);
    return null;
  }
}

export function getAdminSessionRemainingMs(): number {
  const raw = sessionStorage.getItem(ADMIN_EXPIRES_KEY);
  const expiresAt = raw ? Number(raw) : NaN;
  if (!Number.isFinite(expiresAt)) return 0;
  return Math.max(0, expiresAt - Date.now());
}

export function isAdminAuthenticated(): boolean {
  const token = sessionStorage.getItem(ADMIN_TOKEN_KEY);
  if (!token) return false;
  if (getAdminSessionRemainingMs() <= 0) {
    clearAdminSession();
    return false;
  }
  try {
    const [encoded] = token.split('.');
    const payload = JSON.parse(atob(encoded)) as { role?: string; exp?: number };
    if (payload.role !== 'admin') return false;
    if (typeof payload.exp === 'number' && payload.exp < Math.floor(Date.now() / 1000)) {
      clearAdminSession();
      return false;
    }
    return true;
  } catch {
    clearAdminSession();
    return false;
  }
}

export function getAdminToken(): string | null {
  return isAdminAuthenticated() ? sessionStorage.getItem(ADMIN_TOKEN_KEY) : null;
}

export function clearAdminSession(): void {
  sessionStorage.removeItem(ADMIN_TOKEN_KEY);
  sessionStorage.removeItem(ADMIN_EXPIRES_KEY);
}
