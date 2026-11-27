import { rpc, isSupabaseConfigured } from '../../infrastructure/supabase/client';
import { kvGet, kvSet } from '../../infrastructure/local-store/db';
import { APP_VERSION } from '../../shared/constants/config';

// Privacy-conscious analytics (spec §14): allowlisted event names only, no
// bookmark contents/URLs/search text. Anonymous users get a pseudonymous id.

export type AnalyticsEvent =
  | 'app_open'
  | 'feature_used'
  | 'limit_hit'
  | 'login_prompt_shown'
  | 'login_completed'
  | 'import_started'
  | 'import_completed'
  | 'export_completed'
  | 'sync_error'
  | 'checkpoint_created'
  | 'restore_completed'
  | 'anonymous_limit_reached';

const queue: Record<string, unknown>[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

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
