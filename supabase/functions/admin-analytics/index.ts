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
  // { action: 'run-rollup' } triggers the scheduled rollup + purge manually —
  // this is the fallback path when pg_cron is unavailable on the Supabase plan.
  let rangeDays = EVENT_WINDOW_DAYS;
  let action: string | null = null;
  try {
    const body = (await req.json().catch(() => ({}))) as {
      days?: unknown;
      action?: unknown;
    };
    const d = Number(body?.days);
    if (Number.isFinite(d) && d >= 0) rangeDays = Math.min(3650, Math.floor(d));
    if (typeof body?.action === 'string') action = body.action;
  } catch {
    // keep default
  }

  if (action === 'run-rollup') {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const { error: rollupError } = await supabase.rpc('keeper_rollup_analytics', {
      p_date: yesterday,
    });
    const { data: purge, error: purgeError } = await supabase.rpc('keeper_purge_analytics');
    return json({
      ok: !rollupError && !purgeError,
      rollupDate: yesterday,
      purge,
      errors: {
        rollup: rollupError?.message ?? null,
        purge: purgeError?.message ?? null,
      },
    });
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

  // ---- Rollup-backed metrics (keeper_analytics_daily) ----
  // Server-side aggregates are the trustworthy source for headline numbers;
  // the raw-event scan above remains for drill-downs.
  const rollups: {
    date: string;
    metrics: Record<string, number>;
  }[] = [];
  try {
    let mq = supabase
      .from('keeper_analytics_daily')
      .select('metric_date, metric_name, dimensions, metric_value')
      .order('metric_date', { ascending: true })
      .limit(20000);
    if (!lifetime) {
      mq = mq.gte('metric_date', new Date(rangeCutoff).toISOString().slice(0, 10));
    }
    const { data: metricRows, error: metricError } = await mq;
    if (metricError) throw metricError;
    const byDate = new Map<string, Record<string, number>>();
    for (const r of metricRows ?? []) {
      const row = r as {
        metric_date: string;
        metric_name: string;
        dimensions: Record<string, unknown> | null;
        metric_value: number | string;
      };
      const date = String(row.metric_date).slice(0, 10);
      const bucket = byDate.get(date) ?? {};
      const dim = row.dimensions ?? {};
      const dimKey = Object.keys(dim).length
        ? `${row.metric_name}:${JSON.stringify(dim)}`
        : row.metric_name;
      bucket[dimKey] = Number(row.metric_value) || 0;
      byDate.set(date, bucket);
    }
    for (const [date, metrics] of [...byDate.entries()].sort()) {
      rollups.push({ date, metrics });
    }
  } catch (err) {
    console.warn('admin-analytics: daily metrics query failed', err);
  }
  const latestRollup = rollups.length ? rollups[rollups.length - 1].metrics : {};
  const num = (m: Record<string, number>, key: string) => m[key] ?? 0;

  // ---- Retention cohorts from compact actor-days (registered users) ----
  // Cohort = ISO week of the user's first recorded activity; retention is the
  // share of the cohort active exactly N days after their first day.
  const cohorts: {
    cohort: string;
    size: number;
    d1: number | null;
    d7: number | null;
    d30: number | null;
  }[] = [];
  try {
    const cohortCutoff = new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 10);
    type ActorDayRow = { user_id: string; event_date: string };
    const actorRows: ActorDayRow[] = [];
    for (let page = 0; page < 60; page++) {
      const { data, error } = await supabase
        .from('keeper_analytics_actor_days')
        .select('user_id, event_date')
        .not('user_id', 'is', null)
        .gte('event_date', cohortCutoff)
        .range(page * 1000, page * 1000 + 999);
      if (error) throw error;
      const chunk = (data ?? []) as ActorDayRow[];
      actorRows.push(...chunk);
      if (chunk.length < 1000) break;
    }
    // user_id -> set of active days (ISO dates).
    const datesByUser = new Map<string, Set<string>>();
    for (const r of actorRows) {
      const set = datesByUser.get(r.user_id) ?? new Set<string>();
      set.add(String(r.event_date).slice(0, 10));
      datesByUser.set(r.user_id, set);
    }
    const nowMs = Date.now();
    const cohortMap = new Map<
      string,
      { size: number; m1: number; h1: number; m7: number; h7: number; m30: number; h30: number }
    >();
    for (const dates of datesByUser.values()) {
      const first = [...dates].sort()[0];
      // ISO week (Monday) of first activity.
      const d = new Date(`${first}T00:00:00Z`);
      const dow = (d.getUTCDay() + 6) % 7;
      d.setUTCDate(d.getUTCDate() - dow);
      const cohortKey = d.toISOString().slice(0, 10);
      const bucket = cohortMap.get(cohortKey) ?? {
        size: 0,
        m1: 0,
        h1: 0,
        m7: 0,
        h7: 0,
        m30: 0,
        h30: 0,
      };
      bucket.size += 1;
      const firstMs = Date.parse(`${first}T00:00:00Z`);
      for (const n of [1, 7, 30] as const) {
        // Only users whose N-day mark has passed count toward that denominator.
        if (firstMs + n * 864e5 > nowMs) continue;
        const m = `m${n}` as const;
        const h = `h${n}` as const;
        bucket[m] += 1;
        const target = new Date(firstMs + n * 864e5).toISOString().slice(0, 10);
        if (dates.has(target)) bucket[h] += 1;
      }
      cohortMap.set(cohortKey, bucket);
    }
    const pct = (hit: number, measurable: number) =>
      measurable ? Math.round((hit / measurable) * 100) : null;
    cohorts.push(
      ...[...cohortMap.entries()]
        .sort((a, b) => b[0].localeCompare(a[0]))
        .slice(0, 16)
        .map(([cohort, b]) => ({
          cohort,
          size: b.size,
          d1: pct(b.h1, b.m1),
          d7: pct(b.h7, b.m7),
          d30: pct(b.h30, b.m30),
        }))
    );
  } catch (err) {
    console.warn('admin-analytics: cohort query failed', err);
  }

  // ---- Anonymous → registered conversion ----
  let conversion: {
    linkedActors: number;
    anonymousActorsInWindow: number;
    rate: number | null;
  } | null = null;
  try {
    const { count, error } = await supabase
      .from('keeper_analytics_identity_links')
      .select('anonymous_id', { count: 'exact', head: true });
    if (error) throw error;
    // Every client sends its pseudonymous anonymous_id (even when signed in),
    // so distinct anonymous_ids approximate the anonymous-visitor population.
    const anonActors = new Set(
      inRange.filter((r) => r.anonymous_id).map((r) => r.anonymous_id)
    );
    conversion = {
      linkedActors: count ?? 0,
      anonymousActorsInWindow: anonActors.size,
      rate: anonActors.size ? Math.round(((count ?? 0) / anonActors.size) * 100) : null,
    };
  } catch (err) {
    console.warn('admin-analytics: conversion query failed', err);
  }

  // ---- Ops telemetry health (last 30 days) ----
  const opsHealth: {
    name: string;
    count: number;
    errors: number;
    avgDurationMs: number | null;
    p95DurationMs: number | null;
  }[] = [];
  try {
    const opsSince = new Date(Date.now() - 30 * 864e5).toISOString();
    const { data: opsRows, error: opsError } = await supabase
      .from('keeper_ops_events')
      .select('event_name, duration_ms, error_code')
      .gte('occurred_at', opsSince)
      .order('occurred_at', { ascending: false })
      .limit(MAX_EVENT_ROWS);
    if (opsError) throw opsError;
    const groups = new Map<
      string,
      { count: number; errors: number; durations: number[] }
    >();
    for (const r of opsRows ?? []) {
      const row = r as {
        event_name: string;
        duration_ms: number | null;
        error_code: string | null;
      };
      const g = groups.get(row.event_name) ?? { count: 0, errors: 0, durations: [] };
      g.count += 1;
      if (row.error_code) g.errors += 1;
      if (typeof row.duration_ms === 'number') g.durations.push(row.duration_ms);
      groups.set(row.event_name, g);
    }
    for (const [name, g] of [...groups.entries()].sort((a, b) => b[1].count - a[1].count)) {
      const durations = g.durations.sort((a, b) => a - b);
      opsHealth.push({
        name,
        count: g.count,
        errors: g.errors,
        avgDurationMs: durations.length
          ? Math.round(durations.reduce((s, v) => s + v, 0) / durations.length)
          : null,
        p95DurationMs: durations.length
          ? durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))]
          : null,
      });
    }
  } catch (err) {
    console.warn('admin-analytics: ops events query failed', err);
  }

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
    // Rollup-backed sections (require the analytics expansion migration).
    activity: {
      dau: num(latestRollup, 'dau'),
      wau: num(latestRollup, 'wau'),
      mau: num(latestRollup, 'mau'),
      newActors: num(latestRollup, 'new_actors'),
      registeredActive: num(latestRollup, 'registered_active'),
    },
    rollups,
    cohorts,
    conversion,
    opsHealth,
  });
});
