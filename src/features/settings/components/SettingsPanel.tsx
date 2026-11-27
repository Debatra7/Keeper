import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Fragment } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowLeftRight,
  Activity,
  ChevronDown,
  Cloud,
  Database,
  Folder,
  Globe,
  History,
  Image as ImageIcon,
  ListChecks,
  Palette,
  Settings,
  Type,
  User,
  Palette as ThemesIcon,
  type LucideIcon,
} from 'lucide-react';
import { db } from '../../../infrastructure/local-store/db';
import { saveSettings, saveProfile } from '../../../infrastructure/local-store/writes';
import { rpc, isSupabaseConfigured } from '../../../infrastructure/supabase/client';
import { useAuth } from '../../auth/AuthProvider';
import { useToast } from '../../../shared/components/Toast';
import { ColorPicker } from '../../../shared/components/ColorPicker';
import { FONT_FAMILIES } from '../../../shared/constants/config';
import type { UserSettings } from '../../../shared/types/domain';
import { SyncDiagnostics } from '../../sync/components/SyncDiagnostics';
import { CheckpointsPanel } from '../../checkpoints/components/CheckpointsPanel';
import { TransferPanel } from '../../import-export/components/TransferPanel';
import { ActivityPanel } from '../../activity/components/ActivityPanel';
import { ThemesPanel } from '../../themes/components/ThemesPanel';
import { ListsPanel } from '../../lists/components/ListsPanel';
import { useSiteConfig } from '../../admin/service';
import { applyUserSettingsToDom } from '../services/theme';
import { useGsapEnter } from '../../../shared/hooks/useGsap';

type Section = 'appearance' | 'collections' | 'profile' | 'data';
type DataTool = 'sync' | 'checkpoints' | 'transfer' | 'activity' | 'account';

const DATA_TOOLS: { key: DataTool; label: string; icon: LucideIcon }[] = [
  { key: 'sync', label: 'Sync diagnostics', icon: Cloud },
  { key: 'checkpoints', label: 'Checkpoints', icon: History },
  { key: 'transfer', label: 'Import / export', icon: ArrowLeftRight },
  { key: 'activity', label: 'Activity', icon: Activity },
];

const TOOL_HEADINGS: Record<DataTool, { eyebrow: string; title: string; blurb: string }> = {
  sync: {
    eyebrow: 'DATA / SYNC',
    title: 'Sync diagnostics',
    blurb: 'Connection status, pending changes, and sync controls.',
  },
  checkpoints: {
    eyebrow: 'DATA / RECOVERY',
    title: 'Checkpoints',
    blurb: 'Save and restore snapshots of your workspace.',
  },
  transfer: {
    eyebrow: 'DATA / TRANSFER',
    title: 'Import / export',
    blurb: 'Move collections, bookmarks, and settings between devices.',
  },
  activity: {
    eyebrow: 'DATA / HISTORY',
    title: 'Activity',
    blurb: 'Recent changes across your workspace.',
  },
  account: {
    eyebrow: 'DATA / ACCOUNT',
    title: 'Account',
    blurb: 'Account deletion and data controls.',
  },
};

const NAV: { key: Section; label: string; icon: LucideIcon }[] = [
  { key: 'profile', label: 'Profile', icon: User },
  { key: 'appearance', label: 'Appearance', icon: Palette },
  { key: 'collections', label: 'Collections', icon: Folder },
  { key: 'data', label: 'Data', icon: Database },
];

const SUBS: Record<Section, { key: string; label: string; icon: LucideIcon }[]> = {
  profile: [
    { key: 'identity', label: 'Profile', icon: User },
    { key: 'region', label: 'Region', icon: Globe },
  ],
  appearance: [
    { key: 'accent', label: 'Accent color', icon: Palette },
    { key: 'background', label: 'Background', icon: ImageIcon },
    { key: 'font', label: 'Font & size', icon: Type },
  ],
  collections: [
    { key: 'themes', label: 'Themes', icon: ThemesIcon },
    { key: 'lists', label: 'Lists', icon: ListChecks },
  ],
  data: [
    ...DATA_TOOLS,
    { key: 'account', label: 'Account', icon: User },
  ],
};

const HEADINGS: Record<Section, { eyebrow: string; title: string; blurb: string }> = {
  profile: {
    eyebrow: 'YOUR ACCOUNT',
    title: 'Profile',
    blurb: 'Manage your profile, region, and account.',
  },
  appearance: {
    eyebrow: 'PERSONALIZE YOUR SPACE',
    title: 'Appearance',
    blurb: 'Changes take effect when you save.',
  },
  collections: {
    eyebrow: 'ORGANIZE YOUR CONTENT',
    title: 'Collections',
    blurb: 'Themes and lists that shape your workspace.',
  },
  data: {
    eyebrow: 'BACKUP & STORAGE',
    title: 'Data',
    blurb: 'Sync, checkpoints, transfer, and account data.',
  },
};

export function SettingsPanel({
  onClose,
  initialSection = 'appearance',
}: {
  onClose: () => void;
  initialSection?: Section;
}) {
  const { signOut, email, mode } = useAuth();
  const toast = useToast();
  const siteConfig = useSiteConfig();
  const [section, setSection] = useState<Section>(initialSection);
  const [expanded, setExpanded] = useState<Record<Section, boolean>>({
    profile: false,
    appearance: false,
    collections: false,
    data: initialSection === 'data',
  });
  const [subs, setSubs] = useState<Record<Section, string | null>>({
    profile: null,
    appearance: null,
    collections: null,
    data: null,
  });
  const settings = useLiveQuery(async () => {
    const s = await db.settings.get('self');
    return s ? (({ key: _k, ...rest }) => rest)(s) : null;
  }, []);
  const profile = useLiveQuery(() => db.profile.get('self'), []);

  const [accent, setAccent] = useState('');
  const [bgMode, setBgMode] = useState<UserSettings['backgroundMode']>('solid');
  const [c1, setC1] = useState('');
  const [c2, setC2] = useState('');
  const [font, setFont] = useState('');
  const [uiSize, setUiSize] = useState<UserSettings['uiSize']>('medium');
  const [locale, setLocale] = useState('');
  const [timezone, setTimezone] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [hideEmail, setHideEmail] = useState(false);
  const [deletion, setDeletion] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const persistedRef = useRef<Partial<UserSettings> | null | undefined>(settings);
  useEffect(() => {
    persistedRef.current = settings;
  }, [settings]);

  useEffect(() => {
    if (settings === undefined) return;
    setHydrated(true);
    if (!settings) return;
    setAccent(settings.accentColor ?? '');
    setBgMode(settings.backgroundMode ?? 'solid');
    setC1(settings.backgroundColor1 ?? '');
    setC2(settings.backgroundColor2 ?? '');
    setFont(settings.fontFamily ?? '');
    setUiSize(settings.uiSize ?? 'medium');
    setLocale(settings.locale ?? '');
    setTimezone(settings.timezone ?? '');
  }, [settings]);
  useEffect(() => {
    if (!profile) return;
    setDisplayName(profile.displayName ?? '');
    setHideEmail(profile.hideEmail);
  }, [profile]);
  // Live-preview theme changes across the whole UI; restored on close unless saved.
  useEffect(() => {
    if (!hydrated) return;
    applyUserSettingsToDom({
      accentColor: accent || null,
      backgroundMode: bgMode ?? 'solid',
      backgroundColor1: c1 || null,
      backgroundColor2: c2 || null,
      backgroundImage: settings?.backgroundImage ?? null,
      fontFamily: font || null,
      uiSize: uiSize ?? 'medium',
    });
  }, [hydrated, settings, accent, bgMode, c1, c2, font, uiSize]);

  useEffect(
    () => () => applyUserSettingsToDom(persistedRef.current),
    []
  );

  useEffect(() => {
    if (mode !== 'authenticated') return;
    void rpc('keeper_deletion_status')
      .then((d) => {
        if (d && typeof d === 'object' && (d as any).delete_after) {
          setDeletion(String((d as any).delete_after));
        }
      })
      .catch(() => {});
  }, [mode]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    await saveSettings({
      accentColor: accent || null,
      backgroundMode: bgMode ?? 'solid',
      backgroundColor1: c1 || null,
      backgroundColor2: c2 || null,
      fontFamily: font || null,
      uiSize: uiSize ?? 'medium',
      locale: locale || null,
      timezone: timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || null,
    });
    await saveProfile({ displayName: displayName || null, hideEmail });
    persistedRef.current = {
      ...(persistedRef.current ?? {}),
      accentColor: accent || null,
      backgroundMode: bgMode ?? 'solid',
      backgroundColor1: c1 || null,
      backgroundColor2: c2 || null,
      fontFamily: font || null,
      uiSize: uiSize ?? 'medium',
      locale: locale || null,
      timezone: timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || null,
    };
    toast('success', 'Settings saved');
  };

  const requestDeletion = async () => {
    if (!confirm('Schedule account deletion? You can cancel within 14 days.')) return;
    await rpc('keeper_request_deletion');
    toast('warning', 'Account deletion scheduled — 14-day grace period');
    setDeletion(new Date(Date.now() + 14 * 86400_000).toISOString());
  };
  const cancelDeletion = async () => {
    await rpc('keeper_cancel_deletion');
    setDeletion(null);
    toast('success', 'Deletion cancelled');
  };

  const setSub = (sec: Section, key: string | null) => setSubs((prev) => ({ ...prev, [sec]: key }));

  const subFor = (sec: Section) => subs[sec] ?? SUBS[sec][0]?.key ?? null;
  const activeSub = subFor(section);
  const subDef = activeSub ? SUBS[section].find((s) => s.key === activeSub) : undefined;
  const heading = activeSub
    ? section === 'data' && activeSub in TOOL_HEADINGS
      ? TOOL_HEADINGS[activeSub as DataTool]
      : { eyebrow: HEADINGS[section].eyebrow, title: subDef?.label ?? '', blurb: '' }
    : HEADINGS[section];
  const editable = section === 'appearance' || section === 'profile';
  const isPanelSection = section === 'data' || section === 'collections';

  const contentRef = useRef<HTMLDivElement | null>(null);
  useGsapEnter(contentRef, [section, activeSub], { y: 8, duration: 0.22 });

  const dirty =
    accent !== (settings?.accentColor ?? '') ||
    bgMode !== (settings?.backgroundMode ?? 'solid') ||
    c1 !== (settings?.backgroundColor1 ?? '') ||
    c2 !== (settings?.backgroundColor2 ?? '') ||
    font !== (settings?.fontFamily ?? '') ||
    uiSize !== (settings?.uiSize ?? 'medium') ||
    locale !== (settings?.locale ?? '') ||
    timezone !== (settings?.timezone ?? '') ||
    displayName !== (profile?.displayName ?? '') ||
    hideEmail !== (profile?.hideEmail ?? false);

  const accountSection =
    mode === 'authenticated' && isSupabaseConfigured ? (
      <div className="settings-section">
        <div className="settings-title">ACCOUNT</div>
        {deletion ? (
          <div className="flex items-center justify-between rounded-lg border border-amber-400/30 bg-amber-400/10 p-3 text-[12px]">
            <span>Deletion scheduled for {new Date(deletion).toLocaleDateString()}</span>
            <button type="button" className="btn" onClick={() => void cancelDeletion()}>
              Cancel deletion
            </button>
          </div>
        ) : (
          <button type="button" className="btn danger" onClick={() => void requestDeletion()}>
            Delete account
          </button>
        )}
      </div>
    ) : (
      <p className="settings-help">Sign in to manage account deletion and data controls.</p>
    );

  const panelContent = (() => {
    if (section === 'data') {
      switch (activeSub) {
        case 'sync':
          return <SyncDiagnostics onClose={() => setSub('data', null)} />;
        case 'checkpoints':
          return <CheckpointsPanel onClose={() => setSub('data', null)} />;
        case 'transfer':
          return <TransferPanel onClose={() => setSub('data', null)} />;
        case 'activity':
          return <ActivityPanel onClose={() => setSub('data', null)} />;
        case 'account':
          return accountSection;
        default:
          return null;
      }
    }
    if (section === 'collections') {
      if (activeSub === 'themes') return <ThemesPanel />;
      if (activeSub === 'lists') return <ListsPanel />;
    }
    return null;
  })();

  const appearanceAccent = (
    <div className="settings-section">
      <div className="settings-title">ACCENT COLOR</div>
      <ColorPicker
        label="Accent color"
        value={accent}
        onChange={setAccent}
        presets={siteConfig.accentPalette.length ? [...siteConfig.accentPalette] : undefined}
      />
    </div>
  );
  const appearanceBackground = (
    <div className="settings-section">
      <div className="settings-title">BACKGROUND</div>
      <div className="settings-choice">
        {(['solid', 'gradient', 'image'] as const).map((m) => (
          <button
            key={m}
            type="button"
            className={bgMode === m ? 'chosen' : ''}
            onClick={() => setBgMode(m)}
          >
            {m === 'solid' ? 'Solid' : m === 'gradient' ? 'Blend' : 'Image'}
          </button>
        ))}
      </div>
      {bgMode !== 'image' && (
        <div className="background-colors">
          <div>
            <span>Color 1</span>
            <input
              type="color"
              className="field"
              value={c1 || '#0b0d10'}
              onChange={(e) => setC1(e.target.value)}
            />
          </div>
          {bgMode === 'gradient' && (
            <div>
              <span>Color 2</span>
              <input
                type="color"
                className="field"
                value={c2 || '#1c1f26'}
                onChange={(e) => setC2(e.target.value)}
              />
            </div>
          )}
        </div>
      )}
      <small className="settings-help">
        Pick a solid color, a two-tone gradient, or an image background.
      </small>
    </div>
  );
  const appearanceFont = (
    <div className="settings-section">
      <div className="settings-title">FONT &amp; SIZE</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="collection-setting-label">
          Font
          <select
            className="field settings-input"
            value={font}
            onChange={(e) => setFont(e.target.value)}
          >
            <option value="">Default</option>
            {(siteConfig.allowedFonts.length ? siteConfig.allowedFonts : FONT_FAMILIES).map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
        <label className="collection-setting-label">
          UI size
          <select
            className="field settings-input"
            value={uiSize ?? 'medium'}
            onChange={(e) => setUiSize(e.target.value as UserSettings['uiSize'])}
          >
            <option value="small">Small</option>
            <option value="medium">Medium</option>
            <option value="large">Large</option>
          </select>
        </label>
      </div>
    </div>
  );
  const APPEARANCE_BLOCKS: Record<string, ReactNode> = {
    accent: appearanceAccent,
    background: appearanceBackground,
    font: appearanceFont,
  };

  const profileIdentity = (
    <div className="settings-section profile-settings">
      <label className="collection-setting-label">
        Display name
        <input
          className="field settings-input"
          autoComplete="name"
          placeholder="Your name"
          maxLength={200}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
      </label>

      <div className="profile-auth">
        <div className="profile-account-header">
          <div className="profile-account-copy">
            <strong>{email ?? 'Anonymous workspace'}</strong>
            <small>
              {mode === 'authenticated'
                ? 'Signed in with your Keeper account'
                : 'Local-only — sign in to sync across devices'}
            </small>
          </div>
          <div className="profile-account-actions">
            {mode === 'authenticated' ? (
              <button
                type="button"
                className="primary-button profile-auth-button"
                onClick={() => void signOut()}
              >
                Sign out
              </button>
            ) : (
              <button
                type="button"
                className="primary-button profile-auth-button"
                onClick={() => window.dispatchEvent(new Event('keeper:signin'))}
              >
                Sign in / Sign up
              </button>
            )}
          </div>
        </div>
        {mode === 'anonymous' && (
          <ul className="profile-benefits">
            <li>Cloud backup for your collections, websites, and settings</li>
            <li>Access your saved collections from any signed-in device</li>
            <li>Automatic syncing, with sync status and a manual sync option</li>
          </ul>
        )}
      </div>

      <label className="collection-setting-label">
        <span className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={hideEmail}
            onChange={(e) => setHideEmail(e.target.checked)}
          />
          Hide my email on shared surfaces
        </span>
      </label>
      <small className="settings-help">
        Your display name and app data are saved on this device.
      </small>
    </div>
  );
  const profileRegion = (
    <div className="settings-section">
      <div className="settings-title">REGION</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="collection-setting-label">
          Locale
          <input
            className="field settings-input"
            value={locale}
            placeholder={navigator.language}
            onChange={(e) => setLocale(e.target.value)}
            maxLength={20}
          />
        </label>
        <label className="collection-setting-label">
          Timezone
          <input
            className="field settings-input"
            value={timezone}
            placeholder="auto"
            onChange={(e) => setTimezone(e.target.value)}
            maxLength={60}
          />
        </label>
      </div>
    </div>
  );
  const PROFILE_BLOCKS: Record<string, ReactNode> = {
    identity: profileIdentity,
    region: profileRegion,
  };

  const formBlocks =
    section === 'appearance' ? APPEARANCE_BLOCKS : section === 'profile' ? PROFILE_BLOCKS : null;

  const saveActions = editable && dirty ? (
    <div className="settings-actions">
      <button type="button" className="cancel-button" onClick={onClose}>
        Cancel
      </button>
      <button type="submit" className="primary-button">
        Save settings
      </button>
    </div>
  ) : null;

  return (
    <div className="settings-layout">
      <aside className="settings-nav" aria-label="Settings sections">
        <div className="settings-nav-heading">
          <Settings size={17} /> <span>Settings</span>
        </div>
        {NAV.map(({ key, label, icon: Icon }) => {
          const items = SUBS[key];
          const isExpanded = expanded[key];
          return (
            <Fragment key={key}>
              <button
                type="button"
                aria-current={section === key ? 'page' : undefined}
                aria-expanded={items.length > 0 ? isExpanded : undefined}
                className={`settings-nav-item ${section === key ? 'active' : ''}`}
                onClick={() => {
                  setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));
                  setSection(key);
                }}
              >
                <Icon size={16} /> {label}
                {items.length > 0 && (
                  <ChevronDown
                    size={14}
                    className={`ml-auto transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                  />
                )}
              </button>
              {isExpanded && items.length > 0 && (
                <div className="settings-nav-sub">
                  {items.map(({ key: subKey, label: subLabel, icon: SubIcon }) => (
                    <button
                      key={subKey}
                      type="button"
                      aria-current={section === key && subFor(key) === subKey ? 'page' : undefined}
                      className={`settings-nav-subitem ${section === key && subFor(key) === subKey ? 'active' : ''}`}
                      onClick={() => {
                        setSection(key);
                        setSub(key, subKey);
                      }}
                    >
                      <SubIcon size={15} /> {subLabel}
                    </button>
                  ))}
                </div>
              )}
            </Fragment>
          );
        })}
      </aside>

      <section className="settings-main">
        <header className="settings-page-heading">
          <div className="modal-eyebrow">{heading.eyebrow}</div>
          <h2>{heading.title}</h2>
          <p>{heading.blurb}</p>
        </header>

        {isPanelSection ? (
          <div ref={(el) => { contentRef.current = el; }} className="settings-content">
            {panelContent}
          </div>
        ) : formBlocks && activeSub ? (
          <form onSubmit={save} className="contents">
            <div
              ref={(el) => { contentRef.current = el; }}
              className={`settings-content${section === 'profile' ? ' profile-content' : ''}`}
            >
              {formBlocks[activeSub]}
            </div>
            {saveActions}
          </form>
        ) : null}
      </section>
    </div>
  );
}
