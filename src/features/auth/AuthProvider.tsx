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
import { kvGet, kvSet, kvDelete } from '../../infrastructure/local-store/db';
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
import { ANON_DATA_MARKER } from '../../shared/constants/config';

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
  signUpEmail: (email: string, password: string) => Promise<void>;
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

  const email = user?.email ?? null;

  const bootstrap = useCallback(async (session: Session | null) => {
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
    setUser(session.user);
    await kvSet('authUserId', uid);
    setMode('authenticated');

    if (bootstrappedFor.current === uid) return;
    bootstrappedFor.current = uid;

    await initSyncEngine();
    await ensureDeviceRegistered();

    const hadAnonData = (await kvGet<boolean>(ANON_DATA_MARKER)) || (await hasLocalWorkspaceData());
    if (hadAnonData) {
      // spec §3: preview merge before applying anything
      const preview = await buildMergePreview();
      const hasAnything =
        preview.bookmarks.import +
          preview.bookmarks.duplicates +
          preview.collections.import +
          preview.collections.duplicates +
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
    await kvSet('syncCursor', 0);
    await pullChanges();
    await syncNow();
    await kvDelete(ANON_DATA_MARKER);
  }, []);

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

  const signInEmail = useCallback(async (email: string, password: string) => {
    if (!supabase) throw new Error('supabase_not_configured');
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }, []);

  const signUpEmail = useCallback(async (email: string, password: string) => {
    if (!supabase) throw new Error('supabase_not_configured');
    const { error } = await supabase.auth.signUp({ email, password });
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
    await supabase.auth.signOut();
    bootstrappedFor.current = null;
    // local cache is retained; user returns to anonymous mode (spec §12.1)
    await kvDelete('authUserId');
    setUser(null);
    setMode('anonymous');
  }, []);

  const completeMerge = useCallback(async (m: 'merge' | 'replace' | 'discard') => {
    setPendingMerge(null);
    if (m === 'discard') {
      await discardLocalWorkspace();
      await hydrateFromServer();
      await kvSet('syncCursor', 0);
      await pullChanges();
      await syncNow();
    } else {
      await applyMerge(m);
    }
    await kvDelete(ANON_DATA_MARKER);
  }, []);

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
