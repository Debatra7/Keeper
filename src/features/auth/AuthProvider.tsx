import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured } from '../../infrastructure/supabase/client';
import { kvGet, kvSet, kvDelete, db } from '../../infrastructure/local-store/db';
import { saveProfile } from '../../infrastructure/local-store/writes';
import {
  ensureDeviceRegistered,
  hydrateFromServer,
  initSyncEngine,
  pullChanges,
  syncNow,
} from '../../infrastructure/sync-engine/engine';
import {
  applyMerge,
  buildMergePreview,
  discardLocalWorkspace,
  hasLocalWorkspaceData,
} from '../merge/service';
import { runDueCheckpoint } from '../checkpoints/service';
import { prepareAnonymousStarterWorkspaceForSignIn } from '../workspace/services/starterWorkspace';
import { track } from '../analytics/service';
import { ANON_DATA_MARKER, WORKSPACE_OWNER_KEY } from '../../shared/constants/config';

export type AuthMode = 'loading' | 'anonymous' | 'authenticated';

export interface PendingMerge {
  preview: import('../merge/service').MergePreview;
}

interface AuthCtx {
  mode: AuthMode;
  user: User | null;
  email: string | null;
  pendingMerge: PendingMerge | null;
  signInEmail: (email: string, password: string) => Promise<void>;
  signUpEmail: (
    email: string,
    password: string,
    displayName?: string
  ) => Promise<{ confirmationRequired: boolean }>;
  resendConfirmation: (email: string) => Promise<void>;
  signInOAuth: (provider: 'google' | 'github') => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  updatePassword: (password: string) => Promise<void>;
  signOut: () => Promise<void>;
  completeMerge: (mode: 'merge' | 'replace' | 'discard') => Promise<void>;
  cancelMerge: () => void;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AuthCtx | null>(null);
export function useAuth(): AuthCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside provider');
  return c;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<AuthMode>('loading');
  const [user, setUser] = useState<User | null>(null);
  const [pendingMerge, setPendingMerge] = useState<PendingMerge | null>(null);
  const bootstrappedFor = useRef<string | null>(null);
  const lastTrackedUser = useRef<string | null>(null);

  const email = user?.email ?? null;

  // Seed the profile display name from auth metadata (signup field or OAuth
  // profile) when the workspace doesn't have one yet.
  const seedProfileName = useCallback(async (u: User | null) => {
    if (!u) return;
    const metaName = [
      u.user_metadata?.display_name,
      u.user_metadata?.full_name,
      u.user_metadata?.name,
    ].find((v): v is string => typeof v === 'string' && v.trim().length > 0);
    if (!metaName) return;
    const prof = await db.profile.get('self');
    if (!prof?.displayName?.trim()) {
      await saveProfile({ displayName: metaName.trim().slice(0, 200) });
    }
  }, []);

  const bootstrap = useCallback(
    async (session: Session | null) => {
      if (!isSupabaseConfigured || !supabase) {
        setMode('anonymous');
        return;
      }
      if (!session) {
        await kvDelete('authUserId');
        setUser(null);
        setMode('anonymous');
        return;
      }
      const uid = session.user.id;
      const isNewLogin = lastTrackedUser.current !== uid;
      setUser(session.user);
      await kvSet('authUserId', uid);
      setMode('authenticated');
      if (isNewLogin) {
        lastTrackedUser.current = uid;
        void track('login_completed', {
          provider: String(session.user.app_metadata?.provider ?? 'email'),
        });
      }

      if (bootstrappedFor.current === uid) return;
      bootstrappedFor.current = uid;

      await initSyncEngine();
      await ensureDeviceRegistered();
      // Anonymous starter rows are disposable samples, not user data — remove
      // them before deciding whether a merge prompt is needed. New accounts
      // already received the canonical starter workspace from the DB trigger.
      await prepareAnonymousStarterWorkspaceForSignIn();

      // Only data explicitly marked as anonymous-local may trigger a merge.
      // Hydrated/synced workspace rows must never be mistaken for anonymous data.
      const markedAnonymous = (await kvGet<boolean>(ANON_DATA_MARKER)) === true;
      const hadAnonData = markedAnonymous && (await hasLocalWorkspaceData());
      if (hadAnonData) {
        // spec §3: preview merge before applying anything
        const preview = await buildMergePreview();
        // Only prompt when local data would actually add something new —
        // pure duplicates of cloud content are not a mismatch worth merging.
        const hasAnything =
          preview.bookmarks.import +
            preview.categories.import +
            preview.widgets +
            preview.lists +
            preview.themes >
          0;
        if (hasAnything) {
          setPendingMerge({ preview });
          return; // wait for user decision
        }
      }
      await hydrateFromServer();
      await pullChanges();
      await syncNow();
      await seedProfileName(session.user);
      await kvDelete(ANON_DATA_MARKER);
      await kvSet(WORKSPACE_OWNER_KEY, uid);
    },
    [seedProfileName]
  );

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setMode('anonymous');
      return;
    }
    void supabase.auth.getSession().then(({ data }) => bootstrap(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => {
      void bootstrap(session);
    });
    return () => sub.subscription.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Scheduled checkpoints run while signed in (spec §13 retention caps at 10).
  useEffect(() => {
    if (mode !== 'authenticated') return;
    void runDueCheckpoint();
    const t = setInterval(() => void runDueCheckpoint(), 60_000);
    return () => clearInterval(t);
  }, [mode]);

  const signInEmail = useCallback(async (email: string, password: string) => {
    if (!supabase) throw new Error('supabase_not_configured');
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }, []);

  const signUpEmail = useCallback(async (email: string, password: string, displayName?: string) => {
    if (!supabase) throw new Error('supabase_not_configured');
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: displayName ? { data: { display_name: displayName } } : undefined,
    });
    if (error) throw error;
    // No session means the project requires email confirmation before sign-in.
    return { confirmationRequired: !data.session };
  }, []);

  const resendConfirmation = useCallback(async (email: string) => {
    if (!supabase) throw new Error('supabase_not_configured');
    const { error } = await supabase.auth.resend({ type: 'signup', email });
    if (error) throw error;
  }, []);

  const signInOAuth = useCallback(async (provider: 'google' | 'github') => {
    if (!supabase) throw new Error('supabase_not_configured');
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo: window.location.origin },
    });
    if (error) throw error;
  }, []);

  const requestPasswordReset = useCallback(async (email: string) => {
    if (!supabase) throw new Error('supabase_not_configured');
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/?view=reset-password`,
    });
    if (error) throw error;
  }, []);

  const updatePassword = useCallback(async (password: string) => {
    if (!supabase) throw new Error('supabase_not_configured');
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
  }, []);

  const signOut = useCallback(async () => {
    if (!supabase) return;
    await supabase.auth.signOut({ scope: 'local' });
    bootstrappedFor.current = null;
    lastTrackedUser.current = null;
    // local cache is retained; user returns to anonymous mode (spec §12.1)
    await kvDelete('authUserId');
    setUser(null);
    setMode('anonymous');
  }, []);

  const completeMerge = useCallback(
    async (m: 'merge' | 'replace' | 'discard') => {
      setPendingMerge(null);
      if (m === 'discard') {
        await discardLocalWorkspace();
        await hydrateFromServer();
        await pullChanges();
        await syncNow();
      } else {
        await applyMerge(m);
      }
      if (supabase) {
        const { data } = await supabase.auth.getUser();
        await seedProfileName(data.user);
      }
      await kvDelete(ANON_DATA_MARKER);
      const ownerId = await kvGet<string>('authUserId');
      if (ownerId) await kvSet(WORKSPACE_OWNER_KEY, ownerId);
    },
    [seedProfileName]
  );

  const cancelMerge = useCallback(() => setPendingMerge(null), []);

  const refresh = useCallback(async () => {
    if (supabase) {
      const { data } = await supabase.auth.getSession();
      await bootstrap(data.session);
    }
  }, [bootstrap]);

  return (
    <Ctx.Provider
      value={{
        mode,
        user,
        email,
        pendingMerge,
        signInEmail,
        signUpEmail,
        resendConfirmation,
        signInOAuth,
        requestPasswordReset,
        updatePassword,
        signOut,
        completeMerge,
        cancelMerge,
        refresh,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}
