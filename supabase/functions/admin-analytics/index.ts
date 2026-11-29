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
// Signed-in clients re-register their device on every sync (~60s while the
// app is open), so a fresh last_seen_at means the user is online now.
const ONLINE_WINDOW_MINUTES = 10;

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

  // Optional { days } in the request body selects the reporting window.
  // 0 means lifetime (all retained events); absent/invalid keeps the default.
  let rangeDays = EVENT_WINDOW_DAYS;
  try {
    const body = (await req.json().catch(() => ({}))) as { days?: unknown };
    const d = Number(body?.days);
    if (Number.isFinite(d) && d >= 0) rangeDays = Math.min(3650, Math.floor(d));
  } catch {
    // keep default
  }
  const lifetime = rangeDays === 0;
  // Fetch at least 30 days so the fixed traffic windows (24h/7d/30d) stay
  // accurate even when a shorter reporting range is selected.
  const fetchDays = lifetime ? null : Math.max(rangeDays, 30);
  const since = fetchDays
    ? new Date(Date.now() - fetchDays * 24 * 60 * 60 * 1000).toISOString()
    : null;

  let eventsQuery = supabase
    .from('keeper_analytics_events')
    .select('event_name, occurred_at, user_id, anonymous_id, platform, app_version, event_data')
    .order('occurred_at', { ascending: false })
    .limit(MAX_EVENT_ROWS);
  if (since) eventsQuery = eventsQuery.gte('occurred_at', since);
  const { data: events, error: eventsError } = await eventsQuery;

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
    event_data: Record<string, unknown> | null;
  };
  const rows = (events ?? []) as EventRow[];
  // `rows` is the fetched set (widest window); aggregates below use only the
  // events inside the selected reporting range.
  const rangeCutoff = lifetime ? 0 : Date.now() - rangeDays * 24 * 60 * 60 * 1000;
  const inRange = lifetime ? rows : rows.filter((r) => Date.parse(r.occurred_at) >= rangeCutoff);

  const dayKey = (iso: string) => iso.slice(0, 10);
  const actorKey = (r: EventRow) => r.user_id ?? r.anonymous_id ?? 'unknown';
  const featureKey = (r: EventRow) => {
    const d = r.event_data;
    const v =
      r.event_name === 'feature_used'
        ? d?.feature
        : r.event_name === 'import_completed'
          ? d?.kind
          : d?.feature;
    return typeof v === 'string' && v ? v : null;
  };

  const byEvent = new Map<string, number>();
  const byDay = new Map<string, Set<string>>();
  const dayActors = new Map<
    string,
    { active: Set<string>; events: number; newActors: Set<string> }
  >();
  const eventsByDay = new Map<string, Map<string, number>>();
  const featuresByDay = new Map<string, Map<string, number>>();
  const firstSeen = new Map<string, string>();
  const lastSeen = new Map<string, string>();
  const byPlatform = new Map<string, number>();
  const byVersion = new Map<string, number>();
  const actors = new Set<string>();
  const returningActors = new Set<string>();
  const registeredActors = new Set<string>();
  let lastEventAt: string | null = null;

  for (const r of inRange) {
    byEvent.set(r.event_name, (byEvent.get(r.event_name) ?? 0) + 1);
    const day = dayKey(r.occurred_at);
    const key = actorKey(r);
    actors.add(key);
    if (r.user_id) registeredActors.add(r.user_id);
    if (byDay.has(day) && !byDay.get(day)!.has(key)) returningActors.add(key);
    if (!byDay.has(day)) byDay.set(day, new Set());
    byDay.get(day)!.add(key);
    if (!firstSeen.has(key) || r.occurred_at < firstSeen.get(key)!) {
      firstSeen.set(key, r.occurred_at);
    }
    if (!lastSeen.has(key) || r.occurred_at > lastSeen.get(key)!) {
      lastSeen.set(key, r.occurred_at);
    }

    const bucket = dayActors.get(day) ?? { active: new Set(), events: 0, newActors: new Set() };
    bucket.active.add(key);
    bucket.events += 1;
    if (firstSeen.get(key) === r.occurred_at) bucket.newActors.add(key);
    dayActors.set(day, bucket);

    const ev = eventsByDay.get(day) ?? new Map<string, number>();
    ev.set(r.event_name, (ev.get(r.event_name) ?? 0) + 1);
    eventsByDay.set(day, ev);
    const feature = featureKey(r);
    if (feature) {
      const fm = featuresByDay.get(day) ?? new Map<string, number>();
      fm.set(feature, (fm.get(feature) ?? 0) + 1);
      featuresByDay.set(day, fm);
    }

    const platform = r.platform || 'unknown';
    byPlatform.set(platform, (byPlatform.get(platform) ?? 0) + 1);
    const version = r.app_version || 'unknown';
    byVersion.set(version, (byVersion.get(version) ?? 0) + 1);
    if (!lastEventAt || r.occurred_at > lastEventAt) lastEventAt = r.occurred_at;
  }

  const daily = [...byDay.entries()]
    .map(([date, set]) => ({
      date,
      active: set.size,
      events: dayActors.get(date)?.events ?? 0,
      newActors: dayActors.get(date)?.newActors.size ?? 0,
      eventsByName: Object.fromEntries(eventsByDay.get(date) ?? []),
      features: Object.fromEntries(featuresByDay.get(date) ?? []),
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  // Count auth signups per day, plus a breakdown by registration platform.
  const dailySignups = new Map<string, number>();
  const signupPlatforms = new Map<string, number>();
  let totalUsers = 0;
  try {
    const cutoff = lifetime ? 0 : Date.now() - rangeDays * 24 * 60 * 60 * 1000;
    let page = 1;
    for (;;) {
      const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
      if (error || !data?.users?.length) break;
      totalUsers += data.users.length;
      for (const u of data.users) {
        const created = Date.parse(u.created_at ?? '');
        if (!Number.isFinite(created) || created < cutoff) continue;
        const day = new Date(created).toISOString().slice(0, 10);
        dailySignups.set(day, (dailySignups.get(day) ?? 0) + 1);
        const provider = String(
          (u.app_metadata?.provider as string | undefined) ??
            u.app_metadata?.providers?.[0] ??
            'unknown'
        );
        signupPlatforms.set(provider, (signupPlatforms.get(provider) ?? 0) + 1);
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

  const ranked = (m: Map<string, number>, extra?: (key: string) => Record<string, unknown>) =>
    top(m, 15).map(([name, count]) => ({ name, count, ...(extra?.(name) ?? {}) }));

  const isSingleSession = (u: string) => firstSeen.get(u) === lastSeen.get(u);

  // Traffic rollups: unique actors / registered actors / events per window.
  const traffic: Record<string, { actors: number; registeredActors: number; events: number }> = {};
  for (const [key, days] of [
    ['day', 1],
    ['week', 7],
    ['month', 30],
  ] as const) {
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    const actors = new Set<string>();
    const registered = new Set<string>();
    let events = 0;
    for (const r of rows) {
      if (Date.parse(r.occurred_at) < cutoff) continue;
      events += 1;
      actors.add(actorKey(r));
      if (r.user_id) registered.add(r.user_id);
    }
    traffic[key] = { actors: actors.size, registeredActors: registered.size, events };
  }

  // Presence: distinct users with a device heartbeat inside the window.
  let presence = {
    windowMinutes: ONLINE_WINDOW_MINUTES,
    usersOnline: 0,
    devicesOnline: 0,
  };
  try {
    const cutoff = new Date(Date.now() - ONLINE_WINDOW_MINUTES * 60_000).toISOString();
    const { data: devices, error: devicesError } = await supabase
      .from('keeper_devices')
      .select('user_id')
      .gte('last_seen_at', cutoff)
      .is('revoked_at', null);
    if (devicesError) throw devicesError;
    const list = devices ?? [];
    presence = {
      windowMinutes: ONLINE_WINDOW_MINUTES,
      usersOnline: new Set(list.map((d) => d.user_id).filter(Boolean)).size,
      devicesOnline: list.length,
    };
  } catch (err) {
    console.warn('admin-analytics: presence query failed', err);
  }

  const versionStats = (keyOf: (r: EventRow) => string) => {
    const groups = new Map<string, { count: number; users: Set<string> }>();
    for (const r of inRange) {
      const g = groups.get(keyOf(r)) ?? { count: 0, users: new Set<string>() };
      g.count += 1;
      g.users.add(actorKey(r));
      groups.set(keyOf(r), g);
    }
    return groups;
  };
  const platformGroups = versionStats((r) => r.platform || 'unknown');
  const versionGroups = versionStats((r) => r.app_version || 'unknown');

  // Rows are ordered newest-first, so the last row is the oldest in window.
  const spanDays = inRange.length
    ? Math.ceil((Date.now() - Date.parse(inRange[inRange.length - 1].occurred_at)) / 864e5)
    : 0;
  const signupsInRange = [...dailySignups.values()].reduce((s, n) => s + n, 0);

  return json({
    windowDays: lifetime ? Math.min(365, Math.max(1, spanDays)) : rangeDays,
    rangeDays,
    truncated: rows.length >= MAX_EVENT_ROWS,
    totals: {
      events: rows.length,
      uniqueActors: actors.size,
      returningActors: returningActors.size,
      registeredUsers: totalUsers,
      activeUsers: registeredActors.size,
      signups: signupsInRange,
      lastEventAt,
    },
    daily,
    presence,
    traffic,
    dailySignups: [...dailySignups.entries()]
      .map(([date, count]) => ({ date, count }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    eventsByName: ranked(byEvent),
    platforms: ranked(byPlatform, (name) => ({
      users: platformGroups.get(name)?.users.size ?? 0,
      singleSessionUsers: [...(platformGroups.get(name)?.users ?? [])].filter(isSingleSession)
        .length,
    })),
    appVersions: ranked(byVersion, (name) => ({
      users: versionGroups.get(name)?.users.size ?? 0,
      lastSeen: [...(versionGroups.get(name)?.users ?? [])]
        .map((u) => lastSeen.get(u) ?? '')
        .sort()
        .pop(),
    })),
    signupPlatforms: ranked(signupPlatforms),
  });
});
