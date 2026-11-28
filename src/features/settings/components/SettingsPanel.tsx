import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Fragment } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowLeftRight,
  Activity,
  ChevronDown,
  Cloud,
  Database,
  EyeOff,
  Folder,
  Globe,
  History,
  Image as ImageIcon,
  ListChecks,
  Monitor,
  Palette,
  Settings,
  Type,
  Trash2,
  User,
  Palette as ThemesIcon,
  type LucideIcon,
} from 'lucide-react';
import { db } from '../../../infrastructure/local-store/db';
import { saveSettings, saveProfile } from '../../../infrastructure/local-store/writes';
import { rpc, isSupabaseConfigured } from '../../../infrastructure/supabase/client';
import { useAuth } from '../../auth/AuthProvider';
import { maskEmail } from '../../auth/hooks/useDisplayEmail';
import { useToast } from '../../../shared/components/Toast';
import { useConfirm, useAlert } from '../../../shared/components/ConfirmDialog';
import { ToggleRow } from '../../../shared/components/ToggleRow';
import { ColorPicker } from '../../../shared/components/ColorPicker';
import { FontSelector } from '../../../shared/components/FontSelector';
import { Select } from '../../../shared/components/Select';
import { FONT_FAMILIES } from '../../../shared/constants/config';
import type { ImageRef, UserSettings } from '../../../shared/types/domain';
import { SyncDiagnostics } from '../../sync/components/SyncDiagnostics';
import { CheckpointsPanel } from '../../checkpoints/components/CheckpointsPanel';
import { TransferPanel } from '../../import-export/components/TransferPanel';
import { ActivityPanel } from '../../activity/components/ActivityPanel';
import { ThemesPanel } from '../../themes/components/ThemesPanel';
import { ListsPanel } from '../../lists/components/ListsPanel';
import { CollectionStylePanel } from '../../collections/components/CollectionStylePanel';
import { useSiteConfig } from '../../admin/service';
import {
  applyUserSettingsToDom,
  resolveBackgroundImageUrl,
} from '../services/theme';
import { BackgroundImagePicker } from './BackgroundImagePicker';
import {
  regionPrefsFromSettings,
  setRegionPrefs,
  useFormatters,
} from '../../../shared/utilities/region';
import { factoryReset, type ResetScope } from '../services/reset';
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

const SYSTEM_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
const TIMEZONES =
  typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];

const LOCALE_OPTIONS = [
  { value: '', label: 'System default' },
  { value: 'en-US', label: 'English (United States)' },
  { value: 'en-GB', label: 'English (United Kingdom)' },
  { value: 'de-DE', label: 'Deutsch' },
  { value: 'fr-FR', label: 'Français' },
  { value: 'es-ES', label: 'Español' },
  { value: 'it-IT', label: 'Italiano' },
  { value: 'pt-BR', label: 'Português (Brasil)' },
  { value: 'nl-NL', label: 'Nederlands' },
  { value: 'pl-PL', label: 'Polski' },
  { value: 'ja-JP', label: '' },
  { value: 'ko-KR', label: '한국어' },
  { value: 'zh-CN', label: '' },
  { value: 'hi-IN', label: 'हिन्दी' },
  { value: 'ar-SA', label: 'العربية' },
];

const TIME_FORMAT_OPTIONS = [
  { value: '', label: 'System default', description: 'Follows your language preference' },
  { value: '12', label: '12-hour', description: '3:45 PM' },
  { value: '24', label: '24-hour', description: '15:45' },
];

const DATE_STYLE_OPTIONS = [
  { value: '', label: 'System default', description: 'Follows your language preference' },
  { value: 'short', label: 'Short', description: '11/28/2026' },
  { value: 'medium', label: 'Medium', description: 'Nov 28, 2026' },
  { value: 'long', label: 'Long', description: 'November 28, 2026' },
  { value: 'full', label: 'Full', description: 'Saturday, November 28, 2026' },
];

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
    { key: 'themes', label: 'Themes', icon: ThemesIcon },
  ],
  collections: [
    { key: 'style', label: 'Styling', icon: Palette },
    { key: 'lists', label: 'Lists', icon: ListChecks },
  ],
  data: [...DATA_TOOLS, { key: 'account', label: 'Account', icon: User }],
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
  onSignIn,
  initialSection = 'appearance',
}: {
  onClose: () => void;
  onSignIn: () => void;
  initialSection?: Section;
}) {
  const { signOut, email, mode } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const alert = useAlert();
  const siteConfig = useSiteConfig();
  const fmt = useFormatters();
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
  const [bgImage, setBgImage] = useState<ImageRef>(null);
  const [wallpaperUrls, setWallpaperUrls] = useState<string[]>([]);
  const [font, setFont] = useState('');
  const [uiSize, setUiSize] = useState<UserSettings['uiSize']>('medium');
  const [locale, setLocale] = useState('');
  const [timezone, setTimezone] = useState('');
  const [timeFormat, setTimeFormat] = useState('');
  const [dateStyle, setDateStyle] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [hideEmail, setHideEmail] = useState(false);
  const [deletion, setDeletion] = useState<string | null>(null);
  const [resetting, setResetting] = useState<ResetScope | null>(null);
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
    setBgImage(settings.backgroundImage ?? null);
    setWallpaperUrls(settings.wallpaperUrls ?? []);
    setFont(settings.fontFamily ?? '');
    setUiSize(settings.uiSize ?? 'medium');
    setLocale(settings.locale ?? '');
    setTimezone(settings.timezone ?? '');
    setTimeFormat(settings.timeFormat ?? '');
    setDateStyle(settings.dateStyle ?? '');
  }, [settings]);
  useEffect(() => {
    if (!profile) return;
    setDisplayName(profile.displayName ?? '');
    setHideEmail(profile.hideEmail);
  }, [profile]);
  // Live-preview theme changes across the whole UI; restored on close unless saved.
  // Uploaded wallpapers resolve to signed URLs asynchronously.
  useEffect(() => {
    if (!hydrated) return;
    let cancelled = false;
    void (async () => {
      const bgUrl = await resolveBackgroundImageUrl({
        backgroundMode: bgMode,
        backgroundImage: bgImage,
      });
      if (cancelled) return;
      applyUserSettingsToDom(
        {
          accentColor: accent || null,
          backgroundMode: bgMode ?? 'solid',
          backgroundColor1: c1 || null,
          backgroundColor2: c2 || null,
          backgroundImage: bgImage,
          fontFamily: font || null,
          uiSize: uiSize ?? 'medium',
        },
        bgUrl
      );
      setRegionPrefs(
        regionPrefsFromSettings({
          locale: locale || null,
          timezone: timezone || null,
          timeFormat: (timeFormat || null) as UserSettings['timeFormat'],
          dateStyle: (dateStyle || null) as UserSettings['dateStyle'],
        })
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [
    hydrated,
    settings,
    accent,
    bgMode,
    c1,
    c2,
    bgImage,
    font,
    uiSize,
    locale,
    timezone,
    timeFormat,
    dateStyle,
  ]);

  useEffect(
    () => () => {
      const persisted = persistedRef.current;
      void (async () => {
        applyUserSettingsToDom(persisted, await resolveBackgroundImageUrl(persisted));
        setRegionPrefs(regionPrefsFromSettings(persisted));
      })();
    },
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
      backgroundImage: bgImage,
      wallpaperUrls: wallpaperUrls.length ? wallpaperUrls : null,
      fontFamily: font || null,
      uiSize: uiSize ?? 'medium',
      locale: locale || null,
      timezone: timezone || null,
      timeFormat: (timeFormat || null) as UserSettings['timeFormat'],
      dateStyle: (dateStyle || null) as UserSettings['dateStyle'],
    });
    await saveProfile({ displayName: displayName || null, hideEmail });
    persistedRef.current = {
      ...(persistedRef.current ?? {}),
      accentColor: accent || null,
      backgroundMode: bgMode ?? 'solid',
      backgroundColor1: c1 || null,
      backgroundColor2: c2 || null,
      backgroundImage: bgImage,
      wallpaperUrls: wallpaperUrls.length ? wallpaperUrls : null,
      fontFamily: font || null,
      uiSize: uiSize ?? 'medium',
      locale: locale || null,
      timezone: timezone || null,
      timeFormat: (timeFormat || null) as UserSettings['timeFormat'],
      dateStyle: (dateStyle || null) as UserSettings['dateStyle'],
    };
    toast('success', 'Settings saved');
  };

  const requestDeletion = async () => {
    const ok = await confirm({
      title: 'Delete account?',
      message: 'Schedule account deletion? You can cancel within 14 days.',
      confirmLabel: 'Schedule deletion',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await rpc('keeper_request_deletion');
      toast('warning', 'Account deletion scheduled — 14-day grace period');
      setDeletion(new Date(Date.now() + 14 * 86400_000).toISOString());
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Could not schedule deletion');
    }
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
  const themesActive = activeSub === 'themes';
  const editable = (section === 'appearance' || section === 'profile') && !themesActive;
  const isPanelSection = section === 'data' || section === 'collections' || themesActive;

  const contentRef = useRef<HTMLDivElement | null>(null);
  useGsapEnter(contentRef, [section, activeSub], { y: 8, duration: 0.22 });

  const dirty =
    accent !== (settings?.accentColor ?? '') ||
    bgMode !== (settings?.backgroundMode ?? 'solid') ||
    c1 !== (settings?.backgroundColor1 ?? '') ||
    c2 !== (settings?.backgroundColor2 ?? '') ||
    JSON.stringify(bgImage) !== JSON.stringify(settings?.backgroundImage ?? null) ||
    JSON.stringify(wallpaperUrls) !== JSON.stringify(settings?.wallpaperUrls ?? []) ||
    font !== (settings?.fontFamily ?? '') ||
    uiSize !== (settings?.uiSize ?? 'medium') ||
    locale !== (settings?.locale ?? '') ||
    timezone !== (settings?.timezone ?? '') ||
    timeFormat !== (settings?.timeFormat ?? '') ||
    dateStyle !== (settings?.dateStyle ?? '') ||
    displayName !== (profile?.displayName ?? '') ||
    hideEmail !== (profile?.hideEmail ?? false);

  const RESET_OPTIONS: {
    scope: ResetScope;
    label: string;
    hint: string;
    icon: LucideIcon;
    danger?: boolean;
  }[] = [
    {
      scope: 'local',
      label: 'Delete local data',
      hint: 'This device only — signs you out; cloud data returns on sign-in.',
      icon: Monitor,
    },
    {
      scope: 'cloud',
      label: 'Delete cloud data',
      hint: 'Backups and synced workspace on the server; requires sign-in.',
      icon: Cloud,
    },
    {
      scope: 'both',
      label: 'Delete local + cloud',
      hint: 'Everything — full factory reset. Cannot be undone.',
      icon: Trash2,
      danger: true,
    },
  ];

  const runFactoryReset = async (scope: ResetScope) => {
    const opt = RESET_OPTIONS.find((o) => o.scope === scope);
    // Weight of the decision: a stark "cannot be undone" warning first, then
    // a slide-to-delete gate so a stray click can never fire it.
    await alert({
      title: 'This cannot be undone',
      message: `${opt?.label ?? 'Delete data'} will permanently remove:\n\n${scope === 'local' ? '• All collections, bookmarks, widgets, lists, themes, and settings stored on this device\n• You will be signed out; cloud data is kept' : scope === 'cloud' ? '• All checkpoints and uploaded files in the cloud\n• The entire synced workspace (collections, bookmarks, widgets, lists, themes)\n• Your account and profile are kept' : '• All local data on this device\n• All cloud data — backups and the synced workspace\n\nThe app will be restored to factory defaults.'}`,
      okLabel: 'I understand',
      tone: 'danger',
    });
    const ok = await confirm({
      title: opt?.label ?? 'Delete data',
      message: 'Slide all the way to confirm.',
      confirmLabel: 'Slide to delete',
      cancelLabel: 'Keep my data',
      slideToConfirm: true,
      tone: 'danger',
    });
    if (!ok) return;
    setResetting(scope);
    try {
      await factoryReset(scope); // reloads the app on success
    } catch (e) {
      setResetting(null);
      toast('error', e instanceof Error ? e.message : 'reset failed');
    }
  };

  const accountSection = (
    <div>
      {mode === 'authenticated' && isSupabaseConfigured ? (
        <div className="settings-section">
          <div className="settings-title">ACCOUNT</div>
          {deletion ? (
            <div className="flex items-center justify-between rounded-lg border border-amber-400/30 bg-amber-400/10 p-3 text-[12px]">
              <span>Deletion scheduled for {fmt.date(deletion)}</span>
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
      )}
      <div className="settings-section">
        <div className="settings-title">DELETE DATA</div>
        <Select
          value=""
          onChange={(v) => void runFactoryReset(v as ResetScope)}
          disabled={resetting !== null}
          aria-label="Data to delete"
          placeholder={
            <span className="flex items-center gap-2">
              <Trash2 size={14} className="shrink-0 text-[var(--danger)]" />
              <span className="truncate">{resetting ? 'Deleting…' : 'Choose what to delete…'}</span>
            </span>
          }
          options={RESET_OPTIONS.map((opt) => ({
            value: opt.scope,
            label: opt.label,
            description: opt.hint,
            icon: opt.icon,
            tone: opt.danger ? 'danger' : 'default',
          }))}
        />
        <p className="settings-help mt-3">
          Resets the app to factory defaults. Your account login and profile are always kept — use
          Delete account above to remove those.
        </p>
      </div>
    </div>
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
    if (themesActive) return <ThemesPanel />;
    if (section === 'collections') {
      if (activeSub === 'style') return <CollectionStylePanel />;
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
      {bgMode === 'image' && (
        <BackgroundImagePicker
          urls={wallpaperUrls}
          image={bgImage}
          authenticated={mode === 'authenticated'}
          onUrlsChange={setWallpaperUrls}
          onSelect={setBgImage}
        />
      )}
      <small className="settings-help">
        Pick a solid color, a two-tone gradient, or an image background.
      </small>
    </div>
  );
  const appearanceFont = (
    <div className="settings-section">
      <div className="settings-title">FONT &amp; SIZE</div>
      <div className="flex flex-col gap-3">
        <div className="collection-setting-label w-full">
          Font
          <FontSelector
            value={font}
            options={siteConfig.allowedFonts.length ? siteConfig.allowedFonts : FONT_FAMILIES}
            onChange={setFont}
            defaultOption={{
              value: '',
              label: 'Default',
              previewFontFamily: `'DM Sans', sans-serif`,
            }}
          />
        </div>
        <label className="collection-setting-label">
          Font size
          <Select
            value={uiSize ?? 'medium'}
            onChange={(v) => setUiSize(v as UserSettings['uiSize'])}
            aria-label="Font size"
            options={[
              { value: 'small', label: 'Small' },
              { value: 'medium', label: 'Medium' },
              { value: 'large', label: 'Large' },
            ]}
          />
        </label>
      </div>
    </div>
  );
  const APPEARANCE_BLOCKS: Record<string, ReactNode> = {
    accent: appearanceAccent,
    background: appearanceBackground,
    font: appearanceFont,
  };

  // Live preview: the header masks the address as soon as the toggle flips,
  // before the change is saved (or discarded via Cancel).
  const emailHidden = hideEmail || (profile?.hideEmail ?? false);
  const shownEmail = email && emailHidden ? maskEmail(email) : email;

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
            <strong>{shownEmail ?? 'Anonymous workspace'}</strong>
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
                onClick={onSignIn}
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

      <ToggleRow
        icon={EyeOff}
        title="Hide my email address"
        tone="info"
        className="mt-4"
        checked={hideEmail}
        description="Masks your sign-in email everywhere it appears in the app. Flip it to preview, then keep or discard with Save / Cancel."
        onChange={setHideEmail}
      />
    </div>
  );
  const localeOptions =
    locale && !LOCALE_OPTIONS.some((o) => o.value === locale)
      ? [...LOCALE_OPTIONS, { value: locale, label: locale }]
      : LOCALE_OPTIONS;

  const timezoneOptions = [
    {
      value: '',
      label: `System default${SYSTEM_TZ ? ` (${SYSTEM_TZ})` : ''}`,
      description: 'Uses your device time zone',
    },
    ...(timezone && !TIMEZONES.includes(timezone) ? [{ value: timezone, label: timezone }] : []),
    ...TIMEZONES.map((tz) => ({ value: tz, label: tz })),
  ];

  const profileRegion = (
    <div className="settings-section">
      <div className="settings-title">REGION</div>
      <div className="grid gap-x-3 sm:grid-cols-2">
        <label className="collection-setting-label">
          Language
          <Select
            className="mt-2"
            value={locale}
            onChange={setLocale}
            aria-label="Language"
            options={localeOptions}
          />
        </label>
        <label className="collection-setting-label">
          Time zone
          <Select
            className="mt-2"
            value={timezone}
            onChange={setTimezone}
            aria-label="Time zone"
            options={timezoneOptions}
          />
        </label>
        <label className="collection-setting-label">
          Time format
          <Select
            className="mt-2"
            value={timeFormat}
            onChange={setTimeFormat}
            aria-label="Time format"
            options={TIME_FORMAT_OPTIONS}
          />
        </label>
        <label className="collection-setting-label">
          Date format
          <Select
            className="mt-2"
            value={dateStyle}
            onChange={setDateStyle}
            aria-label="Date format"
            options={DATE_STYLE_OPTIONS}
          />
        </label>
      </div>
      <small className="settings-help">
        Controls clocks, calendars, and dates across the app — including the widgets on your
        dashboard. Changes preview live and apply everywhere after you save.
      </small>
    </div>
  );
  const PROFILE_BLOCKS: Record<string, ReactNode> = {
    identity: profileIdentity,
    region: profileRegion,
  };

  const formBlocks =
    section === 'appearance' ? APPEARANCE_BLOCKS : section === 'profile' ? PROFILE_BLOCKS : null;

  const saveActions =
    editable && dirty ? (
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
          <div
            ref={(el) => {
              contentRef.current = el;
            }}
            className="settings-content"
          >
            {panelContent}
          </div>
        ) : formBlocks && activeSub ? (
          <form onSubmit={save} className="contents">
            <div
              ref={(el) => {
                contentRef.current = el;
              }}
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
