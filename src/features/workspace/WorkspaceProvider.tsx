import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, kvGet, kvSet } from '../../infrastructure/local-store/db';
import { useAuth } from '../auth/AuthProvider';
import { getLimits, shouldPromptLogin, type Limits } from '../entitlements/service';
import { useSiteConfigState } from '../admin/service';
import { ensureAnonymousStarterWorkspace } from './services/starterWorkspace';
import {
  applyUserSettingsToDom,
  resolveBackgroundImageUrl,
  userSettingsWithSiteDefaults,
} from '../settings/services/theme';
import { regionPrefsFromSettings, setRegionPrefs } from '../../shared/utilities/region';
import { ANON_DATA_MARKER, WORKSPACE_OWNER_KEY } from '../../shared/constants/config';
import { initActivityLogging } from '../activity/service';

// Workspace shell state: navigation, live settings application, limits,
// proactive anonymous login prompt (spec §2.1, §25).

export type View =
  | { type: 'dashboard' }
  | { type: 'category'; id: string }
  | {
      type: 'panel';
      panel: 'settings' | 'sync' | 'checkpoints' | 'transfer' | 'themes' | 'lists' | 'activity';
    };

interface WS {
  view: View;
  navigate: (v: View) => void;
  settings: import('../../shared/types/domain').UserSettings | null;
  limits: Limits | null;
  isAnonymous: boolean;
  loginPrompt: { show: boolean; reason: string };
  dismissLoginPrompt: () => void;
  refreshLimits: () => Promise<void>;
}

const Ctx = createContext<WS | null>(null);
export function useWorkspace(): WS {
  const c = useContext(Ctx);
  if (!c) throw new Error('useWorkspace outside provider');
  return c;
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { mode } = useAuth();
  const isAnonymous = mode !== 'authenticated';
  const [view, setView] = useState<View>({ type: 'dashboard' });
  const [limits, setLimits] = useState<Limits | null>(null);
  const [loginPrompt, setLoginPrompt] = useState({ show: false, reason: '' });
  const [promptDismissed, setPromptDismissed] = useState(false);

  const { config: siteConfig, ready: siteConfigReady } = useSiteConfigState();
  const persistedSettings =
    useLiveQuery(async () => {
      const s = await db.settings.get('self');
      return s ? (({ key: _k, ...rest }) => rest)(s) : null;
    }, []) ?? null;
  const settings = useMemo(
    () => userSettingsWithSiteDefaults(persistedSettings, siteConfig),
    [persistedSettings, siteConfig]
  );

  const navigate = useCallback((v: View) => setView(v), []);

  // Feed local mutations + sync failures into the activity history (spec §15).
  useEffect(() => {
    initActivityLogging();
  }, []);

  // Anonymous visitors get the admin-managed starter categories once the
  // public site config has loaded. Registered accounts are seeded by the
  // database trigger instead, so hydration remains the source of truth.
  useEffect(() => {
    if (mode !== 'anonymous' || !siteConfigReady) return;
    void ensureAnonymousStarterWorkspace(siteConfig);
  }, [mode, siteConfigReady, siteConfig]);

  // apply theme/settings to CSS variables (spec §8) and publish region
  // preferences so every date/time in the app formats consistently.
  // Uploaded wallpapers resolve to signed URLs asynchronously.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const bgUrl = await resolveBackgroundImageUrl(settings);
      if (cancelled) return;
      applyUserSettingsToDom(settings, bgUrl);
      setRegionPrefs(regionPrefsFromSettings(settings));
    })();
    return () => {
      cancelled = true;
    };
  }, [settings]);

  const refreshLimits = useCallback(async () => {
    setLimits(await getLimits(isAnonymous));
    if (isAnonymous && !promptDismissed) {
      setLoginPrompt(await shouldPromptLogin(true));
    } else {
      setLoginPrompt({ show: false, reason: '' });
    }
  }, [isAnonymous, promptDismissed]);

  useEffect(() => {
    void refreshLimits();
    const t = setInterval(() => void refreshLimits(), 30_000);
    return () => clearInterval(t);
  }, [refreshLimits]);

  // Mark genuinely anonymous local data for the login merge flow. Data whose
  // owner is a known account is signed-out cache, not anonymous workspace.
  useEffect(() => {
    void (async () => {
      if (!isAnonymous) return;
      const owner = await kvGet<string>(WORKSPACE_OWNER_KEY);
      if (owner && owner !== 'anonymous') return;
      const counts = await Promise.all([
        db.categories.count(),
        db.bookmarks.count(),
        db.widgets.count(),
      ]);
      if (counts.some((n) => n > 0)) await kvSet(ANON_DATA_MARKER, true);
    })();
  }, [isAnonymous]);

  const dismissLoginPrompt = useCallback(() => {
    setPromptDismissed(true);
    setLoginPrompt({ show: false, reason: '' });
  }, []);

  return (
    <Ctx.Provider
      value={{
        view,
        navigate,
        settings,
        limits,
        isAnonymous,
        loginPrompt,
        dismissLoginPrompt,
        refreshLimits,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}
