import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Fragment } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowLeftRight,
  Activity,
  BookOpen,
  CalendarDays,
  ChevronDown,
  Clock3,
  Cloud,
  Database,
  EyeOff,
  Folder,
  Globe,
  History,
  Image as ImageIcon,
  Info,
  LayoutDashboard,
  List,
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
import { track } from '../../analytics/service';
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
import { AuthRequired } from '../../../shared/components/AuthRequired';
import { DeviceManager } from '../../sync/components/DeviceManager';
import { CheckpointsPanel } from '../../checkpoints/components/CheckpointsPanel';
import { TransferPanel } from '../../import-export/components/TransferPanel';
import { ActivityPanel } from '../../activity/components/ActivityPanel';
import { ThemesPanel } from '../../themes/components/ThemesPanel';
import { CategoryStylePanel } from '../../categories/components/CategoryStylePanel';
import { WidgetSettingsPanel } from '../../widgets/components/WidgetSettingsPanel';
import type { WidgetSettingsKind } from '../../widgets/services/widgetConfig';
import type { SettingsFooterAction } from '../footer';
import { useSiteConfig } from '../../admin/service';
import { logActivity } from '../../activity/service';
import {
  applyUserSettingsToDom,
  resolveBackgroundImageUrl,
  userSettingsWithSiteDefaults,
} from '../services/theme';
import { BackgroundImagePicker } from './BackgroundImagePicker';
import { UserBlendEditor } from './UserBlendEditor';
import { ManualPanel } from './ManualPanel';
import { AboutPanel } from './AboutPanel';
import {
  regionPrefsFromSettings,
  setRegionPrefs,
  useFormatters,
} from '../../../shared/utilities/region';
import { factoryReset, type ResetScope } from '../services/reset';
import { useGsapEnter } from '../../../shared/hooks/useGsap';

export type SettingsSection =
  'appearance' | 'categories' | 'profile' | 'data' | 'widgets' | 'help' | 'about';
type Section = SettingsSection;
type DataTool = 'sync' | 'checkpoints' | 'transfer' | 'activity' | 'account';
type WidgetSub = WidgetSettingsKind;

const DATA_TOOLS: { key: DataTool; label: string; icon: LucideIcon }[] = [
  { key: 'sync', label: 'Sync', icon: Cloud },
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
    blurb: 'Move categories, bookmarks, and settings between devices.',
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

const WIDGET_HEADINGS: Record<WidgetSub, { eyebrow: string; title: string; blurb: string }> = {
  clock: {
    eyebrow: 'WIDGETS / CLOCK',
    title: 'Clock',
    blurb: 'Time display, date details, accent, and text size.',
  },
  calendar: {
    eyebrow: 'WIDGETS / CALENDAR',
    title: 'Calendar',
    blurb: 'Week layout, labels, today highlight, and text size.',
  },
  list: {
    eyebrow: 'WIDGETS / LIST',
    title: 'List',
    blurb: 'Visible items, ordering, links, and widget controls.',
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
  { value: 'ja-JP', label: '日本語' },
  { value: 'ko-KR', label: '한국어' },
  { value: 'zh-CN', label: '中文（简体）' },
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
  { key: 'categories', label: 'Categories', icon: Folder },
  { key: 'widgets', label: 'Widgets', icon: LayoutDashboard },
  { key: 'data', label: 'Data', icon: Database },
  { key: 'help', label: 'Guide', icon: BookOpen },
  { key: 'about', label: 'About', icon: Info },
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
  categories: [{ key: 'style', label: 'Styling', icon: Palette }],
  widgets: [
    { key: 'clock', label: 'Clock', icon: Clock3 },
    { key: 'calendar', label: 'Calendar', icon: CalendarDays },
    { key: 'list', label: 'List', icon: List },
  ],
  data: [...DATA_TOOLS, { key: 'account', label: 'Account', icon: User }],
  help: [],
  about: [],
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
  categories: {
    eyebrow: 'ORGANIZE YOUR CONTENT',
    title: 'Categories',
    blurb: 'Styling for your categories.',
  },
  widgets: {
    eyebrow: 'PERSONALIZE YOUR DASHBOARD',
    title: 'Widgets',
    blurb: 'Customize the clock, calendar, and list on your dashboard.',
  },
  data: {
    eyebrow: 'BACKUP & STORAGE',
    title: 'Data',
    blurb: 'Sync, checkpoints, transfer, and account data.',
  },
  help: {
    eyebrow: 'USER MANUAL',
    title: 'Guide',
    blurb: 'A plain-language tour of everything Keeper can do.',
  },
  about: {
    eyebrow: 'KEEPER',
    title: 'About',
    blurb: 'App info, version, and credits.',
  },
};

export function SettingsPanel({
  onSignIn,
  initialSection = 'appearance',
  initialSub = null,
  onDirtyChange,
}: {
  onSignIn: () => void;
  initialSection?: Section;
  /** Optional sub-page key within initialSection (e.g. a widget kind). */
  initialSub?: string | null;
  /** Reports whether appearance/profile edits are unsaved, so the host can
   *  guard backdrop/Escape closes against silent data loss. */
  onDirtyChange?: (dirty: boolean) => void;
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
    categories: false,
    widgets: initialSection === 'widgets',
    data: initialSection === 'data',
    help: false,
    about: false,
  });
  const [subs, setSubs] = useState<Record<Section, string | null>>(() => ({
    profile: null,
    appearance: null,
    categories: null,
    widgets: null,
    data: null,
    help: null,
    about: null,
    [initialSection]: SUBS[initialSection].some((s) => s.key === initialSub) ? initialSub : null,
  }));
  const settings = useLiveQuery(async () => {
    const s = await db.settings.get('self');
    return s ? (({ key: _k, ...rest }) => rest)(s) : null;
  }, []);
  const effectiveSettings = useMemo(
    () => userSettingsWithSiteDefaults(settings ?? null, siteConfig),
    [settings, siteConfig]
  );
  const profile = useLiveQuery(() => db.profile.get('self'), []);

  const [accent, setAccent] = useState('');
  const [bgMode, setBgMode] = useState<UserSettings['backgroundMode']>(null);
  const [c1, setC1] = useState('');
  const [c2, setC2] = useState('');
  // Gradient stops beyond the first two (Blend mode supports up to 7).
  const [extraColors, setExtraColors] = useState<string[]>([]);
  const [bgImage, setBgImage] = useState<ImageRef>(null);
  const [wallpaperUrls, setWallpaperUrls] = useState<string[]>([]);
  const [font, setFont] = useState('');
  const [uiSize, setUiSize] = useState<UserSettings['uiSize']>(null);
  const [locale, setLocale] = useState('');
  const [timezone, setTimezone] = useState('');
  const [timeFormat, setTimeFormat] = useState('');
  const [dateStyle, setDateStyle] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [hideEmail, setHideEmail] = useState(false);
  const [deletion, setDeletion] = useState<string | null>(null);
  const [resetting, setResetting] = useState<ResetScope | null>(null);
  const [saving, setSaving] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  // Unsaved-change report from editable sub-panels (widget/category style);
  // rendered as the shared footer Save button at the bottom of the modal.
  const [panelFooter, setPanelFooter] = useState<SettingsFooterAction | null>(null);
  const reportFooter = useCallback(
    (action: SettingsFooterAction | null) => setPanelFooter(action),
    []
  );
  const persistedRef = useRef<Partial<UserSettings> | null | undefined>(effectiveSettings);
  useEffect(() => {
    persistedRef.current = effectiveSettings;
  }, [effectiveSettings]);

  useEffect(() => {
    if (settings === undefined) return;
    setHydrated(true);
    // Form state holds the user's explicit overrides only — null/'' means
    // "follow the admin site default", which is merged in via
    // userSettingsWithSiteDefaults for display and preview.
    setAccent(settings?.accentColor ?? '');
    setBgMode(settings?.backgroundMode ?? null);
    setC1(settings?.backgroundColor1 ?? settings?.backgroundColors?.[0] ?? '');
    setC2(settings?.backgroundColor2 ?? settings?.backgroundColors?.[1] ?? '');
    setExtraColors(settings?.backgroundColors?.slice(2) ?? []);
    setBgImage(settings?.backgroundImage ?? null);
    setWallpaperUrls(settings?.wallpaperUrls ?? []);
    setFont(settings?.fontFamily ?? '');
    setUiSize(settings?.uiSize ?? null);
    setLocale(settings?.locale ?? '');
    setTimezone(settings?.timezone ?? '');
    setTimeFormat(settings?.timeFormat ?? '');
    setDateStyle(settings?.dateStyle ?? '');
  }, [settings]);
  useEffect(() => {
    if (!profile) return;
    setDisplayName(profile.displayName ?? '');
    setHideEmail(profile.hideEmail);
  }, [profile]);

  // Resolved gradient stops for Blend mode: '' entries follow the site
  // defaults, extras are always concrete picks. backgroundColors is only
  // persisted when the user added stops beyond the first two — a plain
  // two-color gradient keeps flowing through backgroundColor1/2 so admin
  // default changes still propagate.
  const bgModeView = bgMode === 'upload' ? 'image' : bgMode;
  const gradientStops = useMemo(
    () =>
      [c1, c2, ...extraColors].map(
        (c, i) =>
          c ||
          (i === 0 ? siteConfig.defaultColor1 || '#0b0d10' : siteConfig.defaultColor2 || '#1c1f26')
      ),
    [c1, c2, extraColors, siteConfig]
  );
  const gradientColors = bgModeView === 'gradient' && extraColors.length > 0 ? gradientStops : null;

  // Live-preview theme changes across the whole UI; restored on close unless saved.
  // Uploaded wallpapers resolve to signed URLs asynchronously.
  useEffect(() => {
    if (!hydrated) return;
    let cancelled = false;
    void (async () => {
      const effective = userSettingsWithSiteDefaults(
        {
          accentColor: accent || null,
          backgroundMode: bgMode,
          backgroundColor1: c1 || null,
          backgroundColor2: c2 || null,
          backgroundColors: gradientColors,
          backgroundImage: bgImage,
          fontFamily: font || null,
          uiSize,
        },
        siteConfig
      );
      const bgUrl = await resolveBackgroundImageUrl(effective);
      if (cancelled) return;
      applyUserSettingsToDom(effective, bgUrl);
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
    siteConfig,
    accent,
    bgMode,
    c1,
    c2,
    extraColors,
    gradientColors,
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

  const save = async () => {
    setSaving(true);
    try {
      // Persist explicit overrides only — null means "follow the admin site
      // default", so admin changes keep propagating until the user pins a value.
      const overrides = {
        accentColor: accent || null,
        backgroundMode: bgMode,
        backgroundColor1: c1 || null,
        backgroundColor2: c2 || null,
        backgroundColors: gradientColors,
        backgroundImage: bgImage,
        wallpaperUrls: wallpaperUrls.length ? wallpaperUrls : null,
        fontFamily: font || null,
        uiSize,
        locale: locale || null,
        timezone: timezone || null,
        timeFormat: (timeFormat || null) as UserSettings['timeFormat'],
        dateStyle: (dateStyle || null) as UserSettings['dateStyle'],
      };
      await saveSettings(overrides);
      await saveProfile({ displayName: displayName || null, hideEmail });
      persistedRef.current = userSettingsWithSiteDefaults(overrides, siteConfig);
      void track('settings_changed', { source: 'settings' });
      toast('success', 'Settings saved');
    } finally {
      setSaving(false);
    }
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
      void track('deletion_requested', { source: 'settings' });
      toast('warning', 'Account deletion scheduled — 14-day grace period');
      setDeletion(new Date(Date.now() + 14 * 86400_000).toISOString());
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Could not schedule deletion');
    }
  };
  const cancelDeletion = async () => {
    await rpc('keeper_cancel_deletion');
    void track('deletion_cancelled', { source: 'settings' });
    setDeletion(null);
    toast('success', 'Deletion cancelled');
  };

  const setSub = (sec: Section, key: string | null) => setSubs((prev) => ({ ...prev, [sec]: key }));

  // Every section lands on its first sub-page — Data opens Sync diagnostics
  // directly (the tool-picker overview was removed).
  const subFor = (sec: Section) => subs[sec] ?? SUBS[sec][0]?.key ?? null;
  const activeSub = subFor(section);
  const subDef = activeSub ? SUBS[section].find((s) => s.key === activeSub) : undefined;
  const heading = activeSub
    ? section === 'data' && activeSub in TOOL_HEADINGS
      ? TOOL_HEADINGS[activeSub as DataTool]
      : section === 'widgets' && activeSub in WIDGET_HEADINGS
        ? WIDGET_HEADINGS[activeSub as WidgetSub]
        : { eyebrow: HEADINGS[section].eyebrow, title: subDef?.label ?? '', blurb: '' }
    : HEADINGS[section];
  const themesActive = activeSub === 'themes';
  const editable = (section === 'appearance' || section === 'profile') && !themesActive;
  const isPanelSection =
    section === 'data' ||
    section === 'categories' ||
    section === 'widgets' ||
    section === 'help' ||
    section === 'about' ||
    themesActive;

  const contentRef = useRef<HTMLDivElement | null>(null);
  useGsapEnter(contentRef, [section, activeSub], { y: 8, duration: 0.22 });

  const persisted = settings ?? null;
  const dirty =
    accent !== (persisted?.accentColor ?? '') ||
    bgMode !== (persisted?.backgroundMode ?? null) ||
    c1 !== (persisted?.backgroundColor1 ?? '') ||
    c2 !== (persisted?.backgroundColor2 ?? '') ||
    JSON.stringify(extraColors) !== JSON.stringify((persisted?.backgroundColors ?? []).slice(2)) ||
    JSON.stringify(bgImage) !== JSON.stringify(persisted?.backgroundImage ?? null) ||
    JSON.stringify(wallpaperUrls) !== JSON.stringify(persisted?.wallpaperUrls ?? []) ||
    font !== (persisted?.fontFamily ?? '') ||
    uiSize !== (persisted?.uiSize ?? null) ||
    locale !== (persisted?.locale ?? '') ||
    timezone !== (persisted?.timezone ?? '') ||
    timeFormat !== (persisted?.timeFormat ?? '') ||
    dateStyle !== (persisted?.dateStyle ?? '') ||
    displayName !== (profile?.displayName ?? '') ||
    hideEmail !== (profile?.hideEmail ?? false);

  // Cancel discards edits: reset every form field back to the persisted values.
  const discardChanges = () => {
    setAccent(persisted?.accentColor ?? '');
    setBgMode(persisted?.backgroundMode ?? null);
    setC1(persisted?.backgroundColor1 ?? '');
    setC2(persisted?.backgroundColor2 ?? '');
    setExtraColors((persisted?.backgroundColors ?? []).slice(2));
    setBgImage(persisted?.backgroundImage ?? null);
    setWallpaperUrls(persisted?.wallpaperUrls ?? []);
    setFont(persisted?.fontFamily ?? '');
    setUiSize(persisted?.uiSize ?? null);
    setLocale(persisted?.locale ?? '');
    setTimezone(persisted?.timezone ?? '');
    setTimeFormat(persisted?.timeFormat ?? '');
    setDateStyle(persisted?.dateStyle ?? '');
    setDisplayName(profile?.displayName ?? '');
    setHideEmail(profile?.hideEmail ?? false);
  };

  // Let the host know when closing would silently discard edits.
  useEffect(() => {
    onDirtyChange?.(editable && dirty);
    return () => onDirtyChange?.(false);
  }, [onDirtyChange, editable, dirty]);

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

  // Cloud scopes require an account — anonymous users only get the local wipe.
  const resetOptions =
    mode === 'authenticated' ? RESET_OPTIONS : RESET_OPTIONS.filter((o) => o.scope === 'local');

  const runFactoryReset = async (scope: ResetScope) => {
    const opt = RESET_OPTIONS.find((o) => o.scope === scope);
    // Weight of the decision: a stark "cannot be undone" warning first, then
    // a slide-to-delete gate so a stray click can never fire it.
    await alert({
      title: 'This cannot be undone',
      message: `${opt?.label ?? 'Delete data'} will permanently remove:\n\n${scope === 'local' ? '• All categories, bookmarks, widgets, lists, themes, and settings stored on this device\n• You will be signed out; cloud data is kept' : scope === 'cloud' ? '• All checkpoints and uploaded files in the cloud\n• The entire synced workspace (categories, bookmarks, widgets, lists, themes)\n• Your account and profile are kept' : '• All local data on this device\n• All cloud data — backups and the synced workspace\n\nThe app will be restored to factory defaults.'}`,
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
            <div className="flex items-center justify-between rounded-lg border border-amber-400/30 bg-amber-400/10 p-3 text-[calc(12px_*_var(--font-scale,_1))]">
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
        <AuthRequired message="Sign in to manage account deletion and data controls." />
      )}
      {mode === 'authenticated' && isSupabaseConfigured && <DeviceManager />}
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
          options={resetOptions.map((opt) => ({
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
    if (section === 'help') return <ManualPanel />;
    if (section === 'about') return <AboutPanel onOpenGuide={() => setSection('help')} />;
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
    if (section === 'widgets') {
      if (activeSub === 'clock' || activeSub === 'calendar' || activeSub === 'list') {
        return <WidgetSettingsPanel widgetType={activeSub} onFooterChange={reportFooter} />;
      }
    }
    if (themesActive) return <ThemesPanel />;
    if (section === 'categories') {
      if (activeSub === 'style') return <CategoryStylePanel onFooterChange={reportFooter} />;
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
        systemDefault
        fallbackColor={effectiveSettings.accentColor ?? '#a8b5ff'}
        presets={siteConfig.accentPalette.length ? [...siteConfig.accentPalette] : undefined}
      />
      {!accent && (
        <small className="settings-help">
          Default follows the site accent set by your admin — pick a color to keep your own.
        </small>
      )}
    </div>
  );
  // 'upload' is a legacy/synced mode that renders like 'image' — surface it
  // as the Image option so the picker stays reachable. A null bgMode means
  // "follow the admin default" and hides the sub-controls entirely.
  const appearanceBackground = (
    <div className="settings-section">
      <div className="settings-title">BACKGROUND</div>
      <div className="settings-choice">
        {(
          [
            { v: null, label: 'Default' },
            { v: 'solid', label: 'Solid' },
            { v: 'gradient', label: 'Blend' },
            { v: 'image', label: 'Image' },
          ] as const
        ).map(({ v, label }) => {
          const chosen = v === null ? bgMode == null : bgModeView === v;
          return (
            <button
              key={label}
              type="button"
              className={chosen ? 'chosen' : ''}
              aria-pressed={chosen}
              onClick={() => setBgMode(v)}
            >
              {label}
            </button>
          );
        })}
      </div>
      {bgMode != null && bgModeView === 'solid' && (
        <div className="background-colors">
          <div>
            <span>Color</span>
            <ColorPicker
              label="Background color"
              value={c1}
              onChange={setC1}
              systemDefault
              fallbackColor={siteConfig.defaultColor1 || '#0b0d10'}
            />
          </div>
        </div>
      )}
      {bgModeView === 'gradient' && (
        <UserBlendEditor
          stops={[c1, c2, ...extraColors]}
          onStopsChange={(stops) => {
            setC1(stops[0] ?? '');
            setC2(stops[1] ?? '');
            setExtraColors(stops.slice(2));
          }}
          defaults={[siteConfig.defaultColor1 || '#0b0d10', siteConfig.defaultColor2 || '#1c1f26']}
        />
      )}
      {bgMode != null && bgModeView === 'image' && (
        <BackgroundImagePicker
          urls={wallpaperUrls}
          image={bgImage}
          authenticated={mode === 'authenticated'}
          onUrlsChange={setWallpaperUrls}
          onSelect={setBgImage}
        />
      )}
      {bgMode == null && (
        <small className="settings-help">
          Default follows the site background set by your admin — pick a mode to customize it.
        </small>
      )}
      {bgMode != null && bgModeView === 'image' && !bgImage && siteConfig.defaultImage && (
        <small className="settings-help">
          Using the site default image — pick or upload one to use your own.
        </small>
      )}
      <small className="settings-help">
        Pick a solid color, a multi-color gradient blend, or an image background.
      </small>
    </div>
  );
  const appearanceFont = (
    <div className="settings-section">
      <div className="settings-title">FONT &amp; SIZE</div>
      <div className="flex flex-col gap-3">
        <div className="category-setting-label w-full">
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
        <label className="category-setting-label">
          Font size
          <Select
            value={uiSize ?? 'default'}
            onChange={(v) =>
              setUiSize(v === 'default' ? null : (v as NonNullable<UserSettings['uiSize']>))
            }
            aria-label="Font size"
            options={[
              { value: 'default', label: 'Default' },
              { value: 'small', label: 'Small' },
              { value: 'medium', label: 'Medium' },
              { value: 'large', label: 'Large' },
              { value: 'xlarge', label: 'Extra large' },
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
      <label className="category-setting-label">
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
                onClick={() => {
                  void logActivity('account_sign_out', 'Signed out');
                  void signOut();
                }}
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
            <li>Cloud backup for your categories, websites, and settings</li>
            <li>Access your saved categories from any signed-in device</li>
            <li>Automatic syncing, with sync status and a manual sync option</li>
          </ul>
        )}
      </div>

      {mode === 'authenticated' && (
        <ToggleRow
          icon={EyeOff}
          title="Hide my email address"
          tone="info"
          className="mt-4"
          checked={hideEmail}
          description="Masks your sign-in email everywhere it appears in the app. Flip it to preview, then keep or discard with Save / Cancel."
          onChange={setHideEmail}
        />
      )}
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
        <label className="category-setting-label">
          Language
          <Select
            className="mt-2"
            value={locale}
            onChange={setLocale}
            aria-label="Language"
            options={localeOptions}
          />
        </label>
        <label className="category-setting-label">
          Time zone
          <Select
            className="mt-2"
            value={timezone}
            onChange={setTimezone}
            aria-label="Time zone"
            options={timezoneOptions}
          />
        </label>
        <label className="category-setting-label">
          Time format
          <Select
            className="mt-2"
            value={timeFormat}
            onChange={setTimeFormat}
            aria-label="Time format"
            options={TIME_FORMAT_OPTIONS}
          />
        </label>
        <label className="category-setting-label">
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

  // Shared footer: editable sub-panels (widget/category style) report their
  // own save action via panelFooter; the appearance/profile form falls back to
  // the built-in Save/Cancel rendered inline below.

  return (
    <div className="settings-layout">
      <aside className="settings-nav" aria-label="Settings sections">
        <div className="settings-nav-scroll">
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
                        aria-current={
                          section === key && subFor(key) === subKey ? 'page' : undefined
                        }
                        className={`settings-nav-subitem ${section === key && subFor(key) === subKey ? 'active' : ''}`}
                        onClick={() => {
                          setSection(key);
                          setSub(key, subKey);
                        }}
                      >
                        <SubIcon size={15} />{' '}
                        <span className="min-w-0 flex-1 truncate">{subLabel}</span>
                      </button>
                    ))}
                  </div>
                )}
              </Fragment>
            );
          })}
        </div>
      </aside>

      <section className="settings-main">
        <header className="settings-page-heading">
          <div className="modal-eyebrow">{heading.eyebrow}</div>
          <h2>{heading.title}</h2>
          <p>{heading.blurb}</p>
          {editable && dirty && (
            <p className="mt-3">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-[calc(10px_*_var(--font-scale,_1))] font-semibold uppercase tracking-wide text-amber-200">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-300" />
                Unsaved changes
              </span>
            </p>
          )}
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
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
            className="contents"
          >
            <div
              ref={(el) => {
                contentRef.current = el;
              }}
              className={`settings-content${section === 'profile' ? ' profile-content' : ''}`}
            >
              {formBlocks[activeSub]}
            </div>
          </form>
        ) : null}

        <footer className="settings-footer">
          {panelFooter?.dirty ? (
            <>
              {panelFooter.onCancel && (
                <button
                  type="button"
                  className="cancel-button"
                  disabled={panelFooter.saving}
                  onClick={panelFooter.onCancel}
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                className="primary-button"
                disabled={panelFooter.saving}
                onClick={() => void panelFooter.onSave()}
              >
                {panelFooter.saving ? 'Saving…' : 'Save'}
              </button>
            </>
          ) : editable && dirty ? (
            <>
              <button
                type="button"
                className="cancel-button"
                disabled={saving}
                onClick={discardChanges}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={saving}
                onClick={() => void save()}
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            </>
          ) : null}
        </footer>
      </section>
    </div>
  );
}
