/**
 * admin-vercel-analytics Edge Function
 *
 * Verifies the HMAC-signed admin session token issued by `admin-auth`,
 * then proxies the Vercel Web Analytics REST API so the admin dashboard
 * can show Vercel-side traffic alongside in-app product analytics.
 *
 * Environment secrets required (set via `supabase secrets set`):
 *   VERCEL_TOKEN        – Vercel access token (vercel.com/account/tokens)
 *   VERCEL_PROJECT_ID   – optional; defaults to the keeper-dashboard project
 *   VERCEL_TEAM_ID      – optional; defaults to the owning team
 */

import { createHmac } from 'node:crypto';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, apikey, x-admin-token',
};

const DEFAULT_PROJECT_ID = 'prj_TZIkiF7XXTxMie495SV7ZJquw315';
const DEFAULT_TEAM_ID = 'team_GbHOYqEwyj4fCj3B5axdIqaU';
const WINDOW_DAYS = 30;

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
  if (!constantTimeEqual(sig, signToken(encoded, secret))) return false;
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

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

type VercelRow = Record<string, unknown> & { timestamp?: string };

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function metric(row: VercelRow, ...keys: string[]): number {
  for (const k of keys) {
    const v = row[k];
    if (typeof v === 'number' || typeof v === 'string') return num(v);
  }
  return 0;
}

function dayOf(row: VercelRow): string {
  const ts = typeof row.timestamp === 'string' ? row.timestamp : '';
  return ts.slice(0, 10);
}

async function vercelGet(
  path: string,
  params: Record<string, string>,
  token: string,
  teamId: string
): Promise<VercelRow[] | null> {
  const url = new URL(`https://api.vercel.com/v1/query/web-analytics/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('teamId', teamId);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    console.error(`Vercel analytics ${path} failed:`, res.status, await res.text().catch(() => ''));
    return null;
  }
  const body = (await res.json()) as { data?: VercelRow[] };
  return Array.isArray(body.data) ? body.data : [];
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const configuredKey = Deno.env
    .get('ADMIN_KEY')
    ?.trim()
    .replace(/^["']+|["']+$/g, '');
  const token = Deno.env.get('VERCEL_TOKEN')?.trim();
  if (!configuredKey) return json({ error: 'Server configuration incomplete' }, 503);

  const headerToken =
    req.headers.get('x-admin-token') ||
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
    '';
  if (!headerToken || !verifyAdminToken(headerToken.trim(), configuredKey)) {
    return json({ error: 'Unauthorized admin session' }, 401);
  }

  if (!token) {
    return json({ configured: false, error: 'VERCEL_TOKEN secret is not set' });
  }

  const projectId = Deno.env.get('VERCEL_PROJECT_ID')?.trim() || DEFAULT_PROJECT_ID;
  const teamId = Deno.env.get('VERCEL_TEAM_ID')?.trim() || DEFAULT_TEAM_ID;
  const since = new Date(Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const until = new Date().toISOString();
  const base = { projectId, since, until };

  const [dailyRows, pageRows, countryRows, deviceRows, eventRows] = await Promise.all([
    vercelGet('visits/aggregate', { ...base, by: 'day' }, token, teamId),
    vercelGet('visits/aggregate', { ...base, by: 'requestPath', limit: '10' }, token, teamId),
    vercelGet('visits/aggregate', { ...base, by: 'country', limit: '10' }, token, teamId),
    vercelGet('visits/aggregate', { ...base, by: 'deviceType', limit: '10' }, token, teamId),
    vercelGet('events/aggregate', { ...base, by: 'eventName', limit: '25' }, token, teamId),
  ]);

  if (dailyRows === null) {
    return json({ configured: true, error: 'Vercel analytics request failed' }, 502);
  }

  const daily = new Map<string, { pageviews: number; visitors: number }>();
  let pageviews = 0;
  let visitors = 0;
  for (const r of dailyRows) {
    const pv = metric(r, 'pageviews', 'count');
    const vi = metric(r, 'visitors');
    pageviews += pv;
    visitors += vi;
    const date = dayOf(r) || 'unknown';
    const cur = daily.get(date) ?? { pageviews: 0, visitors: 0 };
    cur.pageviews += pv;
    cur.visitors += vi;
    daily.set(date, cur);
  }

  const dimension = (
    rows: VercelRow[] | null,
    key: string
  ): { name: string; pageviews: number; visitors: number }[] =>
    (rows ?? [])
      .map((r) => ({
        name: String(r[key] ?? 'unknown'),
        pageviews: metric(r, 'pageviews', 'count'),
        visitors: metric(r, 'visitors'),
      }))
      .sort((a, b) => b.pageviews - a.pageviews);

  const customEvents = (eventRows ?? [])
    .map((r) => ({
      name: String(r.eventName ?? 'unknown'),
      count: metric(r, 'count'),
      visitors: metric(r, 'visitors'),
    }))
    .filter((e) => e.count > 0 || e.visitors > 0)
    .sort((a, b) => b.count - a.count);

  return json({
    configured: true,
    windowDays: WINDOW_DAYS,
    totals: {
      pageviews,
      visitors,
      customEvents: customEvents.reduce((s, e) => s + e.count, 0),
    },
    daily: [...daily.entries()]
      .map(([date, v]) => ({ date, ...v }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    topPages: dimension(pageRows, 'requestPath'),
    countries: dimension(countryRows, 'country'),
    devices: dimension(deviceRows, 'deviceType'),
    customEvents,
  });
});
