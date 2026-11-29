import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(url && key);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url!, key!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

let revokedSessionHandled = false;

export function isSessionRevokedError(error: unknown): boolean {
  const msg =
    error instanceof Error
      ? error.message
      : String((error as { message?: unknown })?.message ?? error ?? '');
  return msg.includes('session_revoked') || msg.includes('device_revoked');
}

// The server-side session guard (keeper_session_ok / keeper_assert_session)
// rejects requests from revoked or deleted sessions. Local tokens are then
// dead weight — sign out locally so the app drops to anonymous mode and the
// user is forced to sign in again.
export function handleRevokedSession() {
  if (revokedSessionHandled || !supabase) return;
  revokedSessionHandled = true;
  void supabase.auth.signOut({ scope: 'local' }).catch(() => {
    revokedSessionHandled = false;
  });
}

export async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error('supabase_not_configured');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    if (isSessionRevokedError(error)) handleRevokedSession();
    throw error;
  }
  return data as T;
}
