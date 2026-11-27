import { supabase } from '../../infrastructure/supabase/client';

// Activity history (spec §15): user-visible events, distinct from the sync
// change log. Minimized payloads; never stores bookmark contents/URLs.

export interface ActivityEvent {
  id: string;
  type: string;
  entityType: string | null;
  summary: string;
  createdAt: string;
}

export async function logActivity(
  type: string,
  summary: string,
  entityType?: string,
  entityId?: string
) {
  if (!supabase) return;
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return;
  await supabase.from('keeper_activity_log').insert({
    user_id: u.user.id,
    event_type: type,
    entity_type: entityType ?? null,
    entity_id: entityId ?? null,
    summary: summary.slice(0, 500),
  });
}

export async function listActivity(limit = 100): Promise<ActivityEvent[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('keeper_activity_log')
    .select('id, event_type, entity_type, summary, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) return [];
  return (data ?? []).map((r: any) => ({
    id: r.id,
    type: r.event_type,
    entityType: r.entity_type,
    summary: r.summary,
    createdAt: r.created_at,
  }));
}
