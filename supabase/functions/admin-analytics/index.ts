/**
 * admin-analytics Edge Function
 *
 * Verifies the HMAC-signed admin session token issued by `admin-auth`
 * and returns privacy-minimized product analytics aggregates using the
 * service role — analytics tables have no cross-user client access.
 */

import { createHmac } from 'node:crypto';
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, apikey, x-admin-token',
};

const EVENT_WINDOW_DAYS = 90;
const MAX_EVENT_ROWS = 50_000;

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

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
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
    return json({ error: 'Server configuration incomplete' }, 503);
  }

  const headerToken =
    req.headers.get('x-admin-token') ||
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
    '';

  if (!headerToken || !verifyAdminToken(headerToken.trim(), configuredKey)) {
    return json({ error: 'Unauthorized admin session' }, 401);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);
  const since = new Date(Date.now() - EVENT_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const { data: events, error: eventsError } = await supabase
    .from('keeper_analytics_events')
    .select('event_name, occurred_at, user_id, anonymous_id, platform, app_version')
    .gte('occurred_at', since)
    .order('occurred_at', { ascending: false })
    .limit(MAX_EVENT_ROWS);

  if (eventsError) {
    console.error('Failed to read keeper_analytics_events:', eventsError);
    return json({ error: eventsError.message }, 500);
  }

  type EventRow = {
    event_name: string;
    occurred_at: string;
    user_id: string | null;
    anonymous_id: string | null;
    platform: string | null;
    app_version: string | null;
  };
  const rows = (events ?? []) as EventRow[];

  const dayKey = (iso: string) => iso.slice(0, 10);
  const actorKey = (r: EventRow) => r.user_id ?? r.anonymous_id ?? 'unknown';

  const byEvent = new Map<string, number>();
  const byDay = new Map<string, Set<string>>();
  const byPlatform = new Map<string, number>();
  const byVersion = new Map<string, number>();
  const actors = new Set<string>();
  let lastEventAt: string | null = null;

  for (const r of rows) {
    byEvent.set(r.event_name, (byEvent.get(r.event_name) ?? 0) + 1);
    const day = dayKey(r.occurred_at);
    if (!byDay.has(day)) byDay.set(day, new Set());
    byDay.get(day)!.add(actorKey(r));
    actors.add(actorKey(r));
    const platform = r.platform || 'unknown';
    byPlatform.set(platform, (byPlatform.get(platform) ?? 0) + 1);
    const version = r.app_version || 'unknown';
    byVersion.set(version, (byVersion.get(version) ?? 0) + 1);
    if (!lastEventAt || r.occurred_at > lastEventAt) lastEventAt = r.occurred_at;
  }

  // Signups via the auth admin API (service role).
  let totalUsers = 0;
  let signups30d = 0;
  try {
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    let page = 1;
    for (;;) {
      const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
      if (error || !data?.users?.length) break;
      totalUsers += data.users.length;
      for (const u of data.users) {
        const created = Date.parse(u.created_at ?? '');
        if (Number.isFinite(created) && created >= cutoff) signups30d += 1;
      }
      if (data.users.length < 1000) break;
      page += 1;
      if (page > 20) break;
    }
  } catch (err) {
    console.warn('admin-analytics: user listing failed', err);
  }

  const top = (m: Map<string, number>, n: number) =>
    [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);

  return json({
    windowDays: EVENT_WINDOW_DAYS,
    truncated: rows.length >= MAX_EVENT_ROWS,
    totals: {
      events: rows.length,
      uniqueActors: actors.size,
      registeredUsers: totalUsers,
      signups30d,
      lastEventAt,
    },
    eventsByName: top(byEvent, 50),
    dailyActive: [...byDay.entries()]
      .map(([date, set]) => ({ date, active: set.size }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    platforms: top(byPlatform, 10),
    appVersions: top(byVersion, 10),
  });
});
