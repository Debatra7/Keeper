import { supabase } from '../../infrastructure/supabase/client';

// Notifications (spec §15): server-persisted, user-scoped, minimized payloads.

export interface Notification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  data: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
}

export async function listNotifications(limit = 50): Promise<Notification[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('keeper_notifications')
    .select('id, notification_type, title, body, data, read_at, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) return [];
  return (data ?? []).map((r: any) => ({
    id: r.id,
    type: r.notification_type,
    title: r.title,
    body: r.body,
    data: r.data ?? {},
    readAt: r.read_at,
    createdAt: r.created_at,
  }));
}

export async function markNotificationRead(id: string) {
  if (!supabase) return;
  await supabase
    .from('keeper_notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('id', id);
}

export async function notifySelf(
  type: string,
  title: string,
  body?: string,
  data: Record<string, unknown> = {}
) {
  if (!supabase) return;
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return;
  await supabase.from('keeper_notifications').insert({
    user_id: u.user.id,
    notification_type: type,
    title,
    body: body ?? null,
    data,
  });
}
