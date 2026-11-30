import { rpc, isSupabaseConfigured } from '../../infrastructure/supabase/client';
import { kvGet, kvSet } from '../../infrastructure/local-store/db';
import { APP_VERSION } from '../../shared/constants/config';
import { track as vercelTrack } from '@vercel/analytics';

// Privacy-conscious analytics (spec §14): allowlisted event names only, no
// bookmark contents/URLs/search text. Anonymous users get a pseudonymous id.

export type AnalyticsEvent =
  | 'app_open'
  | 'feature_used'
  | 'limit_hit'
  | 'login_prompt_shown'
  | 'login_prompt_dismissed'
  | 'login_completed'
  | 'import_started'
  | 'import_completed'
  | 'export_completed'
  | 'sync_error'
  | 'sync_completed'
  | 'checkpoint_created'
  | 'restore_completed'
  | 'anonymous_limit_reached'
  | 'onboarding_completed'
  | 'bookmark_created'
  | 'category_created'
  | 'widget_added'
  | 'theme_applied'
  | 'settings_changed'
  | 'asset_uploaded'
  | 'deletion_requested'
  | 'deletion_cancelled'
  | 'account_deleted';

// Operational telemetry (spec §14.2) — separate table/RPC, ops taxonomy only.
// Payloads carry duration_ms / error_code / counts, never content.
export type TelemetryEvent =
  'sync_push' | 'sync_pull' | 'sync_apply_failed' | 'rpc_failed' | 'asset_upload_failed';

export interface TelemetryPayload {
  duration_ms?: number;
  error_code?: string;
  dimensions?: Record<string, unknown>;
}

const queue: Record<string, unknown>[] = [];
const telemetryQueue: Record<string, unknown>[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let telemetryTimer: ReturnType<typeof setTimeout> | null = null;

// Mirror every allowlisted event to Vercel Web Analytics as a custom event so
// the admin Vercel tab has the same funnel data. Vercel only accepts flat
// primitive properties, so nested/other values are dropped or stringified.
function vercelProperties(
  data: Record<string, unknown>
): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) {
      out[k] = v as string | number | boolean | null;
    } else if (v !== undefined) {
      out[k] = JSON.stringify(v).slice(0, 200);
    }
  }
  out.app_version = APP_VERSION;
  return out;
}

async function anonymousId(): Promise<string> {
  let id = await kvGet<string>('anonAnalyticsId');
  if (!id) {
    id = crypto.randomUUID();
    await kvSet('anonAnalyticsId', id);
  }
  return id;
}

export async function track(
  name: AnalyticsEvent,
  data: Record<string, unknown> = {}
): Promise<void> {
  queue.push({
    event_name: name,
    event_version: 1,
    platform: 'web',
    app_version: APP_VERSION,
    event_data: data,
    occurred_at: new Date().toISOString(),
    anonymous_id: await anonymousId(),
  });
  try {
    vercelTrack(name, vercelProperties(data));
  } catch {
    // analytics must never break the app
  }
  if (queue.length >= 10) void flush();
  else if (!timer) timer = setTimeout(() => void flush(), 10_000);
}

export async function flush(): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (!isSupabaseConfigured || queue.length === 0) {
    queue.length = 0;
    return;
  }
  const batch = queue.splice(0, 50);
  try {
    await rpc('keeper_submit_analytics', { p_events: batch });
  } catch {
    // drop batch — analytics must never break the app
  }
}

export async function trackTelemetry(
  name: TelemetryEvent,
  payload: TelemetryPayload = {}
): Promise<void> {
  telemetryQueue.push({
    event_name: name,
    event_version: 1,
    platform: 'web',
    app_version: APP_VERSION,
    occurred_at: new Date().toISOString(),
    anonymous_id: await anonymousId(),
    duration_ms: payload.duration_ms,
    error_code: payload.error_code?.slice(0, 100),
    dimensions: payload.dimensions ?? {},
  });
  if (telemetryQueue.length >= 10) void flushTelemetry();
  else if (!telemetryTimer) telemetryTimer = setTimeout(() => void flushTelemetry(), 10_000);
}

export async function flushTelemetry(): Promise<void> {
  if (telemetryTimer) {
    clearTimeout(telemetryTimer);
    telemetryTimer = null;
  }
  if (!isSupabaseConfigured || telemetryQueue.length === 0) {
    telemetryQueue.length = 0;
    return;
  }
  const batch = telemetryQueue.splice(0, 50);
  try {
    await rpc('keeper_submit_telemetry', { p_events: batch });
  } catch {
    // drop batch — telemetry must never break the app
  }
}
