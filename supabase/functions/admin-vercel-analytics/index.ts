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

function hourOf(row: VercelRow): number {
  const ts = typeof row.timestamp === 'string' ? row.timestamp : '';
  const n = Number.parseInt(ts.slice(11, 13), 10);
  return Number.isInteger(n) && n >= 0 && n <= 23 ? n : -1;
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

async function vercelCount(
  params: Record<string, string>,
  token: string,
  teamId: string
): Promise<{ pageviews: number; visitors: number } | null> {
  const url = new URL('https://api.vercel.com/v1/query/web-analytics/visits/count');
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('teamId', teamId);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    console.error(
      'Vercel analytics visits/count failed:',
      res.status,
      await res.text().catch(() => '')
    );
    return null;
  }
  const body = (await res.json()) as { data?: unknown };
  const d = Array.isArray(body.data) ? body.data[0] : body.data;
  const row = (d ?? {}) as Record<string, unknown>;
  return { pageviews: num(row.pageviews ?? row.count), visitors: num(row.visitors) };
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

  // Optional { days } selects the reporting window; 0 means all time.
  let rangeDays = WINDOW_DAYS;
  try {
    const body = (await req.json().catch(() => ({}))) as { days?: unknown };
    const d = Number(body?.days);
    if (Number.isFinite(d) && d >= 0) rangeDays = Math.min(3650, Math.floor(d));
  } catch {
    // keep default
  }

  const projectId = Deno.env.get('VERCEL_PROJECT_ID')?.trim() || DEFAULT_PROJECT_ID;
  const teamId = Deno.env.get('VERCEL_TEAM_ID')?.trim() || DEFAULT_TEAM_ID;
  const since =
    rangeDays > 0
      ? new Date(Date.now() - rangeDays * 24 * 60 * 60 * 1000).toISOString()
      : '2020-01-01T00:00:00.000Z';
  const until = new Date().toISOString();
  const base = { projectId, since, until };

  const sinceFor = (days: number) => new Date(Date.now() - days * 864e5).toISOString();
  const [
    dailyRows,
    hourlyRows,
    pathRows,
    countryRows,
    deviceRows,
    browserRows,
    osRows,
    referrerRows,
    eventRows,
    featureRows,
    dayCount,
    weekCount,
    monthCount,
  ] = await Promise.all([
    vercelGet('visits/aggregate', { ...base, by: 'day' }, token, teamId),
    vercelGet('visits/aggregate', { ...base, by: 'hour' }, token, teamId),
    vercelGet('visits/aggregate', { ...base, by: 'requestPath', limit: '25' }, token, teamId),
    vercelGet('visits/aggregate', { ...base, by: 'country', limit: '12' }, token, teamId),
    vercelGet('visits/aggregate', { ...base, by: 'deviceType', limit: '10' }, token, teamId),
    vercelGet('visits/aggregate', { ...base, by: 'browserName', limit: '10' }, token, teamId),
    vercelGet('visits/aggregate', { ...base, by: 'osName', limit: '10' }, token, teamId),
    vercelGet('visits/aggregate', { ...base, by: 'referrerHostname', limit: '12' }, token, teamId),
    vercelGet('events/aggregate', { ...base, by: 'eventName', limit: '25' }, token, teamId),
    vercelGet('events/aggregate', { ...base, by: 'eventData/feature', limit: '15' }, token, teamId),
    vercelCount({ projectId, since: sinceFor(1), until }, token, teamId),
    vercelCount({ projectId, since: sinceFor(7), until }, token, teamId),
    vercelCount({ projectId, since: sinceFor(30), until }, token, teamId),
  ]);

  if (dailyRows === null) {
    return json({ configured: true, error: 'Vercel analytics request failed' }, 502);
  }

  const daily = new Map<string, { pageviews: number; visitors: number }>();
  const hourly = Array.from({ length: 24 }, (_, h) => ({ hour: h, pageviews: 0, visitors: 0 }));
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
  for (const r of hourlyRows ?? []) {
    const hour = hourOf(r);
    if (hour < 0) continue;
    hourly[hour].pageviews += metric(r, 'pageviews', 'count');
    hourly[hour].visitors += metric(r, 'visitors');
  }

  const dimension = (rows: VercelRow[] | null, key: string) =>
    (rows ?? [])
      .filter((r) => {
        const name = String(r[key] ?? '');
        return name !== '' && name.toLowerCase() !== 'others';
      })
      .map((r) => ({
        name: String(r[key]),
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
    .map((e) => ({ name: e.name, count: e.count }))
    .filter((e) => e.count > 0)
    .sort((a, b) => b.count - a.count);

  const featureUsage = (featureRows ?? [])
    .map((r) => ({
      name: String(r.eventData ?? 'unknown'),
      count: metric(r, 'count'),
      visitors: metric(r, 'visitors'),
    }))
    .map((e) => ({ name: e.name, count: e.count }))
    .filter((e) => e.count > 0)
    .sort((a, b) => b.count - a.count);

  return json({
    configured: true,
    windowDays: rangeDays,
    totals: {
      pageviews,
      visitors,
      customEvents: customEvents.reduce((s, e) => s + e.count, 0),
    },
    daily: [...daily.entries()]
      .map(([date, v]) => ({ date, ...v }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    windows: { day: dayCount, week: weekCount, month: monthCount },
    hourly,
    topPages: dimension(pathRows, 'requestPath'),
    countries: dimension(countryRows, 'country'),
    devices: dimension(deviceRows, 'deviceType'),
    browsers: dimension(browserRows, 'browserName'),
    os: dimension(osRows, 'osName'),
    referrers: dimension(referrerRows, 'referrerHostname'),
    customEvents,
    featureUsage,
  });
});
