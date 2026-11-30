import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  BringToFront,
  CalendarDays,
  ClipboardPaste,
  Clock3,
  Cloud,
  Copy,
  ExternalLink,
  Folder,
  FolderPlus,
  Home,
  Image,
  Keyboard,
  Link2,
  List,
  Lock,
  MousePointerClick,
  Pencil,
  PauseCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Scissors,
  Search,
  Settings,
  TextSelect,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDndContext,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core';
import { arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { CategoryGrid, SiteDragPreview } from '../features/categories/components/CategoryGrid';
import { Topbar } from '../shared/components/Topbar';
import type { Category, Site } from '../shared/types/ui';
import { GlobalSearch } from '../shared/components/GlobalSearch';
import { SettingsPanel, type SettingsSection } from '../features/settings/components/SettingsPanel';
import { useKeyboardShortcuts, type ShortcutAction } from '../shared/hooks/useKeyboardShortcuts';
import { useFocusTrap } from '../shared/hooks/useFocusTrap';
import { useGsapEnter, useGsapOverlay } from '../shared/hooks/useGsap';
import { KeyboardHelp } from '../shared/components/KeyboardHelp';
import { DashboardWidgets } from '../features/widgets/components/DashboardWidgets';
import type { DashboardWidget } from '../features/widgets/types';
import { AuthScreen } from '../features/auth/components/AuthScreen';
import { ResetPasswordScreen } from '../features/auth/components/ResetPasswordScreen';
import { AuthProvider, useAuth } from '../features/auth/AuthProvider';
import { WorkspaceProvider, useWorkspace } from '../features/workspace/WorkspaceProvider';
import { ToastProvider, useToast } from '../shared/components/Toast';
import { ConfirmProvider, useConfirm } from '../shared/components/ConfirmDialog';
import { MergeDialog } from '../features/merge/components/MergeDialog';
import { OnboardingModal } from '../shared/components/OnboardingModal';
import { startWithDefaultWorkspace } from '../features/workspace/services/starterWorkspace';
// The admin dashboard is a separate surface — lazy-load it so its charts and
// settings code stay out of the main bundle for regular visitors.
const AdminPage = lazy(() =>
  import('../features/admin/components/AdminPage').then((m) => ({ default: m.AdminPage }))
);
import { applySiteConfigToDocument, useSiteConfig } from '../features/admin/service';
import {
  ContextMenuProvider,
  useContextMenu,
  type ContextMenuEntry,
} from '../shared/components/AppContextMenu';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../infrastructure/local-store/db';
import {
  saveCategory as saveCategoryDB,
  saveBookmark,
  deleteCategory as deleteCategoryDB,
  deleteBookmark as deleteBookmarkDB,
  saveWidget,
  deleteWidget,
  addToCategory,
  removeFromCategory,
  reorderCategories,
  reorderCategoryBookmarks,
  appendWidgetListItem,
} from '../infrastructure/local-store/writes';
import { useSyncEngine } from '../infrastructure/sync-engine/hook';
import {
  syncNow,
  setSyncEnabled,
  setAutomatedSyncEnabled,
} from '../infrastructure/sync-engine/engine';
import { AUTOMATED_SYNC_KEY, DEVICE_ID_KEY, SYNC_ENABLED_KEY } from '../shared/constants/config';
import { CategoryModal } from '../features/categories/components/CategoryModal';
import { SiteModal } from '../features/categories/components/SiteModal';
import type { WidgetRect } from '../features/widgets/components/DashboardWidgets';
import { kvGet, kvSet } from '../infrastructure/local-store/db';
import { track } from '../features/analytics/service';
import { trackFeature } from '../features/analytics/features';
import { ensureHttpUrl, isHttpUrl, systemAccentColor } from '../shared/utilities/core';
import { SIGN_IN_REQUEST_EVENT } from '../shared/utilities/authPrompt';

const menuItem = (
  id: string,
  label: string,
  onSelect: () => void,
  options?: Partial<Extract<ContextMenuEntry, { type: 'item' }>>
): ContextMenuEntry => ({ type: 'item', id, label, onSelect, ...options });
const menuDivider: ContextMenuEntry = { type: 'divider' };

// The home search bar is a permanent dashboard widget. Its rect persists in
// the local kv store — it isn't a synced widget row (the server widget_type
// check doesn't include 'search' and it must not count toward widget limits).
const SEARCH_WIDGET_ID = '__search__';
const SEARCH_WIDGET_KEY = 'searchWidgetRect';

function defaultSearchRect(): WidgetRect {
  const w = Math.min(580, window.innerWidth * 0.87);
  return {
    x: Math.max(8, Math.round((window.innerWidth - w) / 2)),
    y: 230,
    w: Math.round(w),
    h: 58,
  };
}

function defaultWidgetSize(type: 'clock' | 'calendar' | 'list') {
  return type === 'clock'
    ? { width: 170, height: 100 }
    : type === 'calendar'
      ? { width: 228, height: 280 }
      : { width: 220, height: 190 };
}

// Re-measures dnd-kit droppable rects after the category strip slides to a
// new page, so drop targets on the freshly revealed page are accurate.
function CategoryStripMeasure({ page }: { page: number }) {
  const { measureDroppableContainers } = useDndContext();
  const previous = useRef(page);
  useEffect(() => {
    if (previous.current === page) return;
    previous.current = page;
    const raf = requestAnimationFrame(() => measureDroppableContainers([]));
    return () => cancelAnimationFrame(raf);
  }, [page, measureDroppableContainers]);
  return null;
}

function App() {
  const { mode, user } = useAuth();

  // One app_open per browser tab session (StrictMode double-mounts in dev).
  useEffect(() => {
    try {
      if (sessionStorage.getItem('keeper_app_open_tracked')) return;
      sessionStorage.setItem('keeper_app_open_tracked', '1');
    } catch {
      // storage unavailable — still track once per mount
    }
    void track('app_open', { source: 'web' });
  }, []);
  useWorkspace();

  // UI State
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoryPageIndex, setCategoryPageIndex] = useState(0);
  const [active, setActive] = useState<string | null>(null);
  const [modal, setModal] = useState<'category' | 'site' | 'settings' | null>(null);
  const [onboardingOpen, setOnboardingOpen] = useState(() => {
    try {
      return localStorage.getItem('keeper-welcome-seen') !== 'true';
    } catch {
      return true;
    }
  });
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [editing, setEditing] = useState<Site | null>(null);
  const [search, setSearch] = useState('');
  const [searchFocusRequest, setSearchFocusRequest] = useState(0);
  const [queryOpen, setQueryOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [newCategoryColor, setNewCategoryColor] = useState('');
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('appearance');
  const [settingsSub, setSettingsSub] = useState<string | null>(null);
  const [settingsDirty, setSettingsDirty] = useState(false);

  // Dialog refs for focus trapping
  const modalDialogRef = useRef<HTMLDivElement>(null);
  const authDialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(modalDialogRef, modal !== null);
  useFocusTrap(authDialogRef, authModalOpen);

  // GSAP enter animations: modals, auth dialog, and main view swaps
  const modalAnimRef = useGsapOverlay<HTMLDivElement>(modal !== null);
  const authAnimRef = useGsapOverlay<HTMLDivElement>(authModalOpen);

  // Close the auth dialog once the user is signed in (or merge prompt takes over)
  useEffect(() => {
    if (mode === 'authenticated') setAuthModalOpen(false);
  }, [mode]);

  // Any feature can request the sign-in dialog via requestSignIn() — this is
  // the single place that owns authModalOpen.
  useEffect(() => {
    const open = () => setAuthModalOpen(true);
    window.addEventListener(SIGN_IN_REQUEST_EVENT, open);
    return () => window.removeEventListener(SIGN_IN_REQUEST_EVENT, open);
  }, []);

  const authPromptTracked = useRef(false);
  useEffect(() => {
    if (!authModalOpen || mode === 'authenticated' || authPromptTracked.current) return;
    authPromptTracked.current = true;
    void track('login_prompt_shown', { source: 'web' });
  }, [authModalOpen, mode]);
  const viewRef = useRef<HTMLElement | null>(null);
  const widgetPickerRef = useRef<HTMLDivElement | null>(null);
  useGsapEnter(viewRef, [active], { y: 10, duration: 0.3 });

  // Widget state
  const [widgets, setWidgets] = useState<DashboardWidget[]>([]);
  const [widgetPickerOpen, setWidgetPickerOpen] = useState(false);
  // When set, the 'site' modal saves into this list widget instead of a category.
  const [siteModalWidgetId, setSiteModalWidgetId] = useState<string | null>(null);
  const [draggedSite, setDraggedSite] = useState<Site | null>(null);
  const [draggedCategory, setDraggedCategory] = useState<Category | null>(null);
  const [dragGhostSize, setDragGhostSize] = useState<{ width: number; height: number } | null>(
    null
  );

  // Global site config (admin-managed defaults: title, favicon, fonts, palette)
  const siteConfig = useSiteConfig();
  useEffect(() => {
    applySiteConfigToDocument(siteConfig);
  }, [siteConfig]);

  // Live sync engine state for the topbar badge
  const engine = useSyncEngine();
  const syncEnabledFlag = useLiveQuery(() => kvGet<boolean>(SYNC_ENABLED_KEY), []);
  const automatedSyncFlag = useLiveQuery(() => kvGet<boolean>(AUTOMATED_SYNC_KEY), []);
  const deviceId = useLiveQuery(() => kvGet<string>(DEVICE_ID_KEY), []);

  const syncBadgeState = {
    status: (engine.status === 'syncing'
      ? 'syncing'
      : !engine.online || engine.status === 'offline'
        ? 'offline'
        : engine.status === 'error'
          ? 'error'
          : engine.status === 'disabled' || syncEnabledFlag === false
            ? 'paused'
            : 'synced') as 'local' | 'syncing' | 'synced' | 'offline' | 'paused' | 'error',
    cloudBackupEnabled: syncEnabledFlag ?? true,
    automatedSyncEnabled: automatedSyncFlag ?? true,
    pendingCount: engine.pending,
    isOnline: engine.online,
    lastSyncedAt: engine.lastSyncAt,
    deviceId: deviceId ?? '',
    errorDetails: engine.lastError
      ? {
          message: engine.lastError,
          suggestion:
            engine.lastErrors?.[0] ?? 'Open Settings → Sync diagnostics for per-mutation details.',
        }
      : undefined,
  };

  const confirm = useConfirm();

  // Closing settings with unsaved edits asks first — backdrop, X, Escape and
  // the settings shortcut all funnel through here. The panel's own Cancel
  // button discards explicitly and closes directly.
  const requestCloseModal = useCallback(async () => {
    if (modal === 'settings' && settingsDirty) {
      const ok = await confirm({
        title: 'Discard unsaved changes?',
        message: 'Your appearance and profile edits have not been saved.',
        confirmLabel: 'Discard',
        cancelLabel: 'Keep editing',
        tone: 'warning',
      });
      if (!ok) return;
    }
    setModal(null);
    setSettingsDirty(false);
  }, [modal, settingsDirty, confirm]);

  // Keyboard shortcuts
  const hasActiveCategory = active !== null;
  // Let the shortcut that owns the open dialog fire even while a field inside
  // it is focused, so pressing it again dismisses the dialog.
  const allowShortcutWhileTyping = useCallback(
    (action: ShortcutAction) =>
      (modal === 'site' && action === 'add-site') ||
      (modal === 'settings' && action === 'settings'),
    [modal]
  );
  useKeyboardShortcuts({
    allowWhileTyping: allowShortcutWhileTyping,
    onShortcut: useCallback(
      ({ action }) => {
        switch (action) {
          case 'search':
            if (queryOpen) setQueryOpen(false);
            else setSearchFocusRequest((v) => v + 1);
            break;
          case 'dashboard':
            setActive(null);
            break;
          case 'add-site':
            if (modal === 'site') setModal(null);
            else if (hasActiveCategory) openSiteModal();
            break;
          case 'settings':
            if (modal === 'settings') void requestCloseModal();
            else {
              trackFeature('open_settings');
              setSettingsSection('appearance');
              setModal('settings');
            }
            break;
          case 'help':
            setHelpOpen((v) => !v);
            break;
        }
      },
      [hasActiveCategory, modal, queryOpen, requestCloseModal]
    ),
  });

  // Sensors for drag and drop
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  // Load categories from Dexie (exclude tombstoned rows)
  const categoriesData = useLiveQuery(
    () => db.categories.toArray().then((rows) => rows.filter((r) => !r.deletedAt)),
    []
  );
  const bookmarksData = useLiveQuery(
    () => db.bookmarks.toArray().then((rows) => rows.filter((r) => !r.deletedAt)),
    []
  );
  const membershipsData = useLiveQuery(
    () => db.memberships.toArray().then((rows) => rows.filter((r) => !r.deletedAt)),
    []
  );

  useEffect(() => {
    if (!categoriesData || !bookmarksData || !membershipsData) return;
    const categoriesWithSites: Category[] = [...categoriesData]
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt))
      .map((col) => ({
        id: col.id,
        name: col.name,
        color: col.color ?? '',
        background: col.background ?? null,
        font: col.cardFontFamily,
        nameFont: col.nameFontFamily,
        titleFontSize: col.titleFontSize,
        cardFont: col.cardFontFamily,
        cardFontSize: col.cardFontSize,
        sites: membershipsData
          .filter((m) => m.categoryId === col.id)
          .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt))
          .map((m) => {
            const b = bookmarksData.find((bk) => bk.id === m.bookmarkId);
            return b ? { id: b.id, name: b.name, url: b.url } : null;
          })
          .filter((s): s is Site => s !== null),
      }));
    setCategories(categoriesWithSites);
  }, [categoriesData, bookmarksData, membershipsData]);

  // Load widgets from Dexie
  const widgetsData = useLiveQuery(() => db.widgets.toArray(), []);
  useEffect(() => {
    if (!widgetsData) return;
    setWidgets(
      widgetsData
        .filter((w) => !w.deletedAt)
        .map((w) => ({
          id: w.id,
          type: w.widgetType as DashboardWidget['type'],
          x: w.x,
          y: w.y,
          w: w.width,
          h: w.height,
          locked: w.isLocked,
          sortOrder: w.sortOrder,
          config: w.config || {},
        })) as DashboardWidget[]
    );
  }, [widgetsData]);

  // Permanent search widget: merged into the dashboard entries so it drags,
  // snaps, and clamps like every other widget. Position persists via kv.
  const savedSearchRect = useLiveQuery(() => kvGet<WidgetRect>(SEARCH_WIDGET_KEY), []);
  const dashboardEntries = useMemo<DashboardWidget[]>(() => {
    const rect = savedSearchRect ?? defaultSearchRect();
    return [
      ...widgets,
      {
        id: SEARCH_WIDGET_ID,
        type: 'search',
        x: rect.x,
        y: rect.y,
        w: rect.w,
        h: rect.h,
        config: {},
      },
    ];
  }, [widgets, savedSearchRect]);

  const toast = useToast();
  const { open: openContextMenu } = useContextMenu();

  // Toast notification
  const notify = useCallback(
    (message: string, tone: 'success' | 'warning' | 'error' = 'success') => {
      toast(tone, message);
    },
    [toast]
  );

  // Dismissing the sign-in prompt without authenticating is a tracked event.
  const closeAuthPrompt = useCallback(() => {
    if (mode !== 'authenticated') void track('login_prompt_dismissed', { source: 'web' });
    setAuthModalOpen(false);
  }, [mode]);

  // Escape closes the topmost open layer (modals, panels, menus, pickers)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (authModalOpen) closeAuthPrompt();
      else if (modal) void requestCloseModal();
      else if (helpOpen) setHelpOpen(false);
      else if (widgetPickerOpen) setWidgetPickerOpen(false);
      else if (queryOpen) setQueryOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    modal,
    authModalOpen,
    helpOpen,
    widgetPickerOpen,
    queryOpen,
    requestCloseModal,
    closeAuthPrompt,
  ]);

  // Clear the list-widget target whenever the site modal closes
  useEffect(() => {
    if (modal !== 'site') setSiteModalWidgetId(null);
  }, [modal]);

  // The dirty flag only applies while settings is open.
  useEffect(() => {
    if (modal !== 'settings') setSettingsDirty(false);
  }, [modal]);

  // Dismiss the add-widget picker on outside pointer-down
  useEffect(() => {
    if (!widgetPickerOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (widgetPickerRef.current && !widgetPickerRef.current.contains(e.target as Node)) {
        setWidgetPickerOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [widgetPickerOpen]);

  // Category pagination — the "New" tab counts as a slot and lives at the
  // end of the strip, so it slides to the next page when a page is full.
  // Compact viewports show fewer, wider tabs per page.
  const [compactCategories, setCompactCategories] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 440px)').matches
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 440px)');
    const onChange = () => setCompactCategories(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const CATEGORIES_PER_PAGE = compactCategories ? 4 : 7;
  const showAddCategory = categories.length < 18;
  const pagedItemCount = categories.length + (showAddCategory ? 1 : 0);
  const categoryPageCount = Math.max(1, Math.ceil(pagedItemCount / CATEGORIES_PER_PAGE));

  // Keep the page index in range when categories are deleted
  useEffect(() => {
    if (categoryPageCount === 0) {
      if (categoryPageIndex !== 0) setCategoryPageIndex(0);
    } else if (categoryPageIndex >= categoryPageCount) {
      setCategoryPageIndex(categoryPageCount - 1);
    }
  }, [categoryPageCount, categoryPageIndex]);

  useEffect(() => {
    if (active) trackFeature('open_category');
  }, [active]);

  const current = categories.find((c) => c.id === active);
  const allSites = categories.flatMap((c) => c.sites.map((s) => ({ ...s, category: c.name })));

  // Handlers
  const openSiteModal = (site?: Site) => {
    setEditing(site ?? null);
    setNewName(site?.name ?? '');
    setNewUrl(site?.url ?? '');
    setSiteModalWidgetId(null);
    setModal('site');
  };

  const openWidgetSiteModal = (widgetId: string) => {
    setEditing(null);
    setNewName('');
    setNewUrl('');
    setSiteModalWidgetId(widgetId);
    setModal('site');
  };

  const openCategoryModal = (category?: Category) => {
    setEditingCategory(category ?? null);
    setNewCategory(category?.name ?? '');
    setNewCategoryColor(category?.color ?? '');
    setModal('category');
  };

  const saveSite = async () => {
    const url = ensureHttpUrl(newUrl);
    if (!newName.trim() || !isHttpUrl(url)) {
      notify('Enter a name and a valid website address', 'warning');
      return;
    }
    if (siteModalWidgetId) {
      await appendWidgetListItem(siteModalWidgetId, {
        name: newName.trim(),
        url,
      });
      notify('Site added to list');
    } else if (editing) {
      await saveBookmark({ name: newName.trim(), url }, editing.id);
      notify('Shortcut updated');
    } else if (current) {
      const bookmark = await saveBookmark({ name: newName.trim(), url });
      await addToCategory(bookmark.id, current.id);
      void track('bookmark_created', { source: 'app' });
      notify('Shortcut added');
    }
    setModal(null);
  };

  const saveCategory = async () => {
    if (!newCategory.trim()) {
      notify('Give the category a name', 'warning');
      return;
    }
    if (editingCategory) {
      await saveCategoryDB({ name: newCategory, color: newCategoryColor }, editingCategory.id);
      notify('Category renamed');
    } else {
      await saveCategoryDB({
        name: newCategory,
        color: newCategoryColor,
        sortOrder: categories.length,
      });
      void track('category_created', { source: 'app' });
      notify('Category created');
    }
    setModal(null);
  };

  const deleteCategory = async (category: Category) => {
    const ok = await confirm({
      title: 'Delete category?',
      message: `This will permanently delete "${category.name}" and all its shortcuts.`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    await deleteCategoryDB(category.id);
    notify('Category deleted');
    if (active === category.id) setActive(null);
  };

  const removeSite = async (site: Site) => {
    await deleteBookmarkDB(site.id);
    notify('Shortcut removed');
  };

  const moveSite = async (siteId: string, targetColId: string) => {
    const sourceColId =
      current?.id ?? membershipsData?.find((m) => m.bookmarkId === siteId)?.categoryId;
    if (sourceColId && sourceColId !== targetColId) {
      await removeFromCategory(siteId, sourceColId);
    }
    await addToCategory(siteId, targetColId);
    notify('Shortcut moved');
  };

  const addWidget = async (type: 'clock' | 'calendar' | 'list') => {
    if (widgets.some((w) => w.type === type)) {
      setWidgetPickerOpen(false);
      return;
    }
    await saveWidget({
      widgetType: type,
      x: 100,
      y: 100,
      ...defaultWidgetSize(type),
    });
    trackFeature(`widget_${type}`);
    void track('widget_added', { widget_type: type });
    setWidgetPickerOpen(false);
  };

  const updateWidget = async (id: string, rect: WidgetRect) => {
    await saveWidget({ x: rect.x, y: rect.y, width: rect.w, height: rect.h }, id);
  };

  const removeWidget = async (id: string) => {
    const widget = widgets.find((w) => w.id === id);
    if (widget?.type === 'list') {
      const ok = await confirm({
        title: 'Delete list?',
        message: 'This will permanently delete the list and all the websites saved in it.',
        confirmLabel: 'Delete',
        tone: 'danger',
      });
      if (!ok) return;
    }
    await deleteWidget(id);
  };

  const toggleWidgetLock = async (id: string, locked: boolean) => {
    await saveWidget({ isLocked: locked }, id);
  };

  const updateDashboardWidget = async (id: string, rect: WidgetRect) => {
    if (id === SEARCH_WIDGET_ID) {
      await kvSet(SEARCH_WIDGET_KEY, rect);
      return;
    }
    await updateWidget(id, rect);
  };

  const dismissOnboarding = () => {
    try {
      localStorage.setItem('keeper-welcome-seen', 'true');
    } catch {
      // ignore
    }
    void track('onboarding_completed', { source: 'web' });
    setOnboardingOpen(false);
  };

  // Seed the starter workspace (admin-configured, or built-in defaults) and
  // close the welcome modal — works for anonymous and signed-in workspaces.
  const startWorkspace = () => {
    void startWithDefaultWorkspace(siteConfig).finally(dismissOnboarding);
  };

  const openUserGuide = () => {
    dismissOnboarding();
    setSettingsSection('help');
    setModal('settings');
  };

  // Drag start: show the site-card drag preview
  const handleDragStart = (event: DragStartEvent) => {
    const data = event.active.data.current;
    if (data?.type === 'site') {
      const col = categories.find((c) => c.id === data.categoryId);
      setDraggedSite(col?.sites.find((s) => s.id === event.active.id) ?? null);
      setDraggedCategory(null);
    } else if (data?.type === 'category') {
      setDraggedSite(null);
      const col = categories.find((c) => c.id === data.categoryId) ?? null;
      setDraggedCategory(col);
      const el = col ? document.querySelector<HTMLElement>(`[data-category-id="${col.id}"]`) : null;
      const rect = el?.getBoundingClientRect();
      setDragGhostSize(rect ? { width: rect.width, height: rect.height } : null);
    } else {
      setDraggedSite(null);
      setDraggedCategory(null);
      setDragGhostSize(null);
    }
  };

  // Drag end handler
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setDraggedSite(null);
    setDraggedCategory(null);
    setDragGhostSize(null);

    if (!over) return;

    const activeId = active.id as string;
    const overId = over.id as string;
    const activeType = active.data.current?.type as string | undefined;
    const overType = over.data.current?.type as string | undefined;

    // Site card: reorder within its category or drop on another grid
    if (activeType === 'site') {
      const siteCol = categories.find((c) => c.sites.some((s) => s.id === activeId));
      const targetColId =
        overType === 'site' || overType === 'category'
          ? (over.data.current?.categoryId as string | undefined)
          : overId.startsWith('category-grid:')
            ? overId.slice('category-grid:'.length)
            : undefined;
      if (!siteCol || !targetColId) return;
      if (targetColId === siteCol.id) {
        if (overType !== 'site') return;
        const ids = siteCol.sites.map((s) => s.id);
        const oldIndex = ids.indexOf(activeId);
        const newIndex = ids.indexOf(overId);
        if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) return;
        void reorderCategoryBookmarks(siteCol.id, arrayMove(ids, oldIndex, newIndex));
      } else {
        void moveSite(activeId, targetColId);
      }
      return;
    }

    if (activeId.startsWith('category-tab:')) {
      const activeColId = activeId.slice('category-tab:'.length);
      const oldIndex = categories.findIndex((c) => c.id === activeColId);
      if (oldIndex === -1) return;

      // Drop on a page arrow: move the tab one page over from its current
      // position — first slot when moving forward, last slot when moving
      // back — then show that page. Using the tab's own page (not the view)
      // keeps this correct after arrow-hover page flips.
      if (overId === 'category-page-prev' || overId === 'category-page-next') {
        const dir = overId === 'category-page-prev' ? -1 : 1;
        const originPage = Math.floor(oldIndex / CATEGORIES_PER_PAGE);
        const targetPage = originPage + dir;
        if (targetPage < 0 || targetPage > categoryPageCount - 1) return;
        const finalIndex =
          dir === 1
            ? targetPage * CATEGORIES_PER_PAGE
            : targetPage * CATEGORIES_PER_PAGE + CATEGORIES_PER_PAGE - 1;
        const next = categories.filter((_, i) => i !== oldIndex);
        next.splice(Math.min(finalIndex, next.length), 0, categories[oldIndex]);
        setCategories(next);
        void reorderCategories(next.map((c) => c.id));
        setCategoryPageIndex(targetPage);
        return;
      }

      if (!overId.startsWith('category-tab:')) return;
      const newIndex = categories.findIndex((c) => `category-tab:${c.id}` === overId);
      if (newIndex !== -1 && oldIndex !== newIndex) {
        const next = arrayMove(categories, oldIndex, newIndex);
        setCategories(next);
        void reorderCategories(next.map((c) => c.id));
        setCategoryPageIndex(
          Math.min(categoryPageCount - 1, Math.floor(newIndex / CATEGORIES_PER_PAGE))
        );
      }
    }
  };

  const copyText = async (text: string, message = 'Copied to clipboard') => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        area.remove();
      }
      notify(message, 'success');
    } catch {
      notify('Could not copy to clipboard', 'warning');
    }
  };

  const openExternal = (url: string) => {
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const findSiteEntry = (siteId: string) => {
    for (const category of categories) {
      const site = category.sites.find((item) => item.id === siteId);
      if (site) return { site, category };
    }
    return null;
  };

  const openSiteMenu = (site: Site, x: number, y: number) => {
    const entry = findSiteEntry(site.id);
    const source = entry?.category;
    const items: ContextMenuEntry[] = [
      menuItem('open', 'Open website', () => openExternal(ensureHttpUrl(site.url)), {
        icon: ExternalLink,
      }),
      menuItem('edit', 'Edit shortcut', () => openSiteModal(site), { icon: Pencil }),
      menuDivider,
      menuItem('copy-name', 'Copy shortcut name', () => void copyText(site.name), {
        icon: Copy,
      }),
      menuItem('copy-url', 'Copy website URL', () => void copyText(ensureHttpUrl(site.url)), {
        icon: Link2,
      }),
    ];
    items.push(
      menuDivider,
      menuItem('remove', 'Remove shortcut', () => void removeSite(site), {
        icon: Trash2,
        danger: true,
      })
    );
    openContextMenu({
      x,
      y,
      title: site.name,
      font: source?.cardFont ?? source?.font ?? undefined,
      items,
    });
  };

  const openCategoryMenu = (category: Category, x: number, y: number) => {
    const isActive = active === category.id;
    openContextMenu({
      x,
      y,
      title: category.name,
      font: category.nameFont ?? category.font ?? undefined,
      items: [
        menuItem(
          'open',
          isActive ? 'Close category' : 'Open category',
          () => setActive(isActive ? null : category.id),
          { icon: Folder }
        ),
        menuItem('rename', 'Rename category', () => openCategoryModal(category), {
          icon: Pencil,
        }),
        menuItem(
          'settings',
          'Category settings',
          () => {
            setSettingsSection('categories');
            setModal('settings');
          },
          { icon: Settings }
        ),
        menuDivider,
        menuItem('copy-name', 'Copy category name', () => void copyText(category.name), {
          icon: Copy,
        }),
        menuDivider,
        menuItem('delete', 'Delete category', () => void deleteCategory(category), {
          icon: Trash2,
          danger: true,
        }),
      ],
    });
  };

  const openWidgetMenu = (widget: DashboardWidget, x: number, y: number) => {
    const maxOrder = Math.max(-1, ...widgets.map((item) => item.sortOrder ?? 0));
    openContextMenu({
      x,
      y,
      title: `${widget.type} widget`,
      items: [
        menuItem(
          'lock',
          widget.locked ? 'Unlock widget' : 'Lock widget',
          () => void toggleWidgetLock(widget.id, !widget.locked),
          { icon: widget.locked ? Unlock : Lock }
        ),
        menuItem(
          'front',
          'Bring to front',
          () => {
            void saveWidget({ sortOrder: maxOrder + 1 }, widget.id);
          },
          { icon: BringToFront }
        ),
        ...(widget.type === 'clock' || widget.type === 'calendar' || widget.type === 'list'
          ? [
              menuItem(
                'settings',
                'Widget settings',
                () => {
                  setSettingsSection('widgets');
                  setSettingsSub(widget.type);
                  setModal('settings');
                },
                { icon: Settings }
              ),
            ]
          : []),
        menuItem(
          'reset',
          'Reset position & size',
          () => {
            void saveWidget(
              {
                x: 40,
                y: 40,
                ...defaultWidgetSize(
                  widget.type === 'clock' || widget.type === 'calendar' || widget.type === 'list'
                    ? widget.type
                    : 'calendar'
                ),
              },
              widget.id
            );
          },
          { icon: RotateCcw }
        ),
        menuDivider,
        menuItem('remove', 'Remove widget', () => void removeWidget(widget.id), {
          icon: Trash2,
          danger: true,
        }),
      ],
    });
  };

  const openSyncMenu = (x: number, y: number) => {
    if (!user?.id) {
      openContextMenu({
        x,
        y,
        title: 'Cloud sync',
        items: [
          menuItem('signin', 'Sign in to sync', () => setAuthModalOpen(true), {
            icon: Lock,
          }),
          menuItem(
            'settings',
            'Open settings',
            () => {
              setSettingsSection('profile');
              setModal('settings');
            },
            { icon: Settings }
          ),
        ],
      });
      return;
    }
    const enabled = syncBadgeState.cloudBackupEnabled;
    const automated = syncBadgeState.automatedSyncEnabled;
    openContextMenu({
      x,
      y,
      title: 'Sync & backup',
      items: [
        menuItem('sync-now', 'Sync now', () => void syncNow(), {
          icon: RefreshCw,
          disabled: !enabled || syncBadgeState.status === 'syncing',
        }),
        menuItem(
          'settings',
          'Sync settings',
          () => {
            setSettingsSection('data');
            setModal('settings');
          },
          { icon: Settings }
        ),
        menuDivider,
        menuItem(
          'cloud',
          enabled ? 'Pause cloud backup' : 'Resume cloud backup',
          () => void setSyncEnabled(!enabled),
          { icon: enabled ? PauseCircle : Cloud }
        ),
        menuItem(
          'auto',
          automated ? 'Disable automated sync' : 'Enable automated sync',
          () => {
            if (!automated && !enabled) {
              notify('Turn on Cloud backup to enable automated sync.', 'warning');
              return;
            }
            void setAutomatedSyncEnabled(!automated);
          },
          { icon: RefreshCw, disabled: !enabled }
        ),
      ],
    });
  };

  const openSearchMenu = (x: number, y: number) => {
    const query = search.trim();
    openContextMenu({
      x,
      y,
      title: 'Search',
      items: [
        menuItem(
          'web',
          `Search the web for “${query || '…'}”`,
          () => {
            if (!query) return;
            window.open(
              `https://www.google.com/search?q=${encodeURIComponent(query)}`,
              '_blank',
              'noopener,noreferrer'
            );
          },
          { icon: Search, disabled: !query }
        ),
        menuItem('copy', 'Copy search query', () => void copyText(query), {
          icon: Copy,
          disabled: !query,
        }),
        menuItem('focus', 'Focus search field', () => setSearchFocusRequest((value) => value + 1), {
          icon: Search,
        }),
        menuItem(
          'clear',
          'Clear search',
          () => {
            setSearch('');
            setQueryOpen(false);
          },
          { icon: Trash2 }
        ),
      ],
    });
  };

  const setNativeValue = (element: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    const prototype =
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  };

  const pasteText = async (element: HTMLElement) => {
    try {
      const text = await navigator.clipboard.readText();
      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
        const start = element.selectionStart ?? element.value.length;
        const end = element.selectionEnd ?? start;
        setNativeValue(element, element.value.slice(0, start) + text + element.value.slice(end));
        const position = start + text.length;
        element.setSelectionRange(position, position);
      } else if (element.isContentEditable) {
        document.execCommand('insertText', false, text);
      }
      notify('Pasted', 'success');
    } catch {
      notify('Clipboard paste is unavailable', 'warning');
    }
  };

  const openEditableMenu = (element: HTMLElement, x: number, y: number) => {
    if (element instanceof HTMLSelectElement) {
      const dispatchChange = () => element.dispatchEvent(new Event('change', { bubbles: true }));
      openContextMenu({
        x,
        y,
        title: 'Select field',
        items: [
          menuItem('focus', 'Focus field', () => element.focus(), { icon: TextSelect }),
          menuItem('first', 'Select first option', () => {
            element.selectedIndex = 0;
            dispatchChange();
          }),
          menuItem('last', 'Select last option', () => {
            element.selectedIndex = element.options.length - 1;
            dispatchChange();
          }),
          menuDivider,
          menuItem(
            'clear',
            'Clear selection',
            () => {
              for (const option of Array.from(element.options)) option.selected = false;
              dispatchChange();
            },
            { disabled: !element.multiple }
          ),
        ],
      });
      return;
    }

    if (element instanceof HTMLInputElement) {
      if (element.type === 'checkbox' || element.type === 'radio') {
        const label = (
          element.closest('label')?.textContent ||
          element.getAttribute('aria-label') ||
          element.name ||
          element.type
        )
          .trim()
          .replace(/\s+/g, ' ')
          .slice(0, 80);
        openContextMenu({
          x,
          y,
          title: label,
          items: [
            menuItem('toggle', element.checked ? 'Uncheck' : 'Check', () => {
              const checked = !element.checked;
              Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked')?.set?.call(
                element,
                checked
              );
              element.dispatchEvent(new Event('click', { bubbles: true }));
            }),
            menuItem('copy-label', 'Copy label', () => void copyText(label), { icon: Copy }),
          ],
        });
        return;
      }
      if (element.type === 'color') {
        openContextMenu({
          x,
          y,
          title: 'Color picker',
          items: [
            menuItem('pick', 'Pick color', () => element.click(), { icon: Image }),
            menuItem('copy', 'Copy color value', () => void copyText(element.value), {
              icon: Copy,
            }),
          ],
        });
        return;
      }
      if (['date', 'time', 'datetime-local', 'month', 'week'].includes(element.type)) {
        openContextMenu({
          x,
          y,
          title: 'Date field',
          items: [
            menuItem('copy', 'Copy value', () => void copyText(element.value), {
              icon: Copy,
              disabled: !element.value,
            }),
            menuItem('clear', 'Clear value', () => setNativeValue(element, ''), {
              icon: X,
              disabled: !element.value,
            }),
          ],
        });
        return;
      }
    }

    const isTextField =
      element instanceof HTMLTextAreaElement ||
      element instanceof HTMLInputElement ||
      element.isContentEditable;
    const isTextInput =
      !(element instanceof HTMLInputElement) ||
      ['', 'text', 'search', 'url', 'email', 'password', 'tel', 'number'].includes(element.type);
    if (!isTextField || !isTextInput) {
      openWorkspaceMenu(x, y);
      return;
    }

    const hasSelection =
      element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
        ? (element.selectionStart ?? -1) !== (element.selectionEnd ?? -1)
        : Boolean(window.getSelection()?.toString());
    const selectAll = () => {
      element.focus();
      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
        element.select();
      } else if (element.isContentEditable) {
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(element);
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
    };

    openContextMenu({
      x,
      y,
      title: 'Text field',
      items: [
        menuItem(
          'cut',
          'Cut',
          () => {
            element.focus();
            document.execCommand('cut');
          },
          { icon: Scissors, disabled: !hasSelection }
        ),
        menuItem(
          'copy',
          'Copy',
          () => {
            element.focus();
            document.execCommand('copy');
          },
          { icon: Copy, disabled: !hasSelection }
        ),
        menuItem('paste', 'Paste', () => void pasteText(element), { icon: ClipboardPaste }),
        menuDivider,
        menuItem('select-all', 'Select all', selectAll, { icon: TextSelect }),
      ],
    });
  };

  const openLinkMenu = (link: HTMLAnchorElement, x: number, y: number) => {
    const url = new URL(link.href, window.location.href).href;
    const canOpen = /^(https?:|mailto:|tel:)/i.test(url);
    const label = link.textContent?.trim().replace(/\s+/g, ' ') || url;
    openContextMenu({
      x,
      y,
      title: label.slice(0, 80),
      items: [
        menuItem('open', 'Open link', () => openExternal(url), {
          icon: ExternalLink,
          disabled: !canOpen,
        }),
        menuItem('copy-url', 'Copy link URL', () => void copyText(url), { icon: Link2 }),
        menuItem('copy-text', 'Copy link text', () => void copyText(label), {
          icon: Copy,
          disabled: label === url,
        }),
      ],
    });
  };

  const openImageMenu = (image: HTMLImageElement, x: number, y: number) => {
    const source = image.currentSrc || image.src;
    if (!source) {
      openWorkspaceMenu(x, y);
      return;
    }
    let url: string;
    try {
      url = new URL(source, window.location.href).href;
    } catch {
      openWorkspaceMenu(x, y);
      return;
    }
    openContextMenu({
      x,
      y,
      title: image.alt?.trim() || 'Image',
      items: [
        menuItem('open', 'Open image', () => openExternal(url), { icon: Image }),
        menuItem('copy-url', 'Copy image address', () => void copyText(url), { icon: Copy }),
      ],
    });
  };

  const openButtonMenu = (button: HTMLElement, x: number, y: number) => {
    const label = (
      button.getAttribute('aria-label') ||
      button.textContent ||
      button.getAttribute('title') ||
      'Control'
    )
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 80);
    const disabled =
      button instanceof HTMLButtonElement
        ? button.disabled
        : button.getAttribute('aria-disabled') === 'true';
    openContextMenu({
      x,
      y,
      title: label,
      items: [
        menuItem('activate', 'Activate control', () => button.click(), {
          icon: MousePointerClick,
          disabled,
        }),
        menuItem('copy-label', 'Copy control label', () => void copyText(label), {
          icon: Copy,
          disabled: label === 'Control',
        }),
      ],
    });
  };

  const openDialogMenu = (element: HTMLElement, x: number, y: number) => {
    const dialog = element.closest<HTMLElement>('[role="dialog"], .overlay');
    const title =
      dialog?.getAttribute('aria-label') ||
      dialog?.querySelector('h1, h2, h3')?.textContent?.trim() ||
      'Dialog';
    openContextMenu({
      x,
      y,
      title,
      items: [
        menuItem(
          'close',
          'Close dialog',
          () => {
            const closeButton = dialog?.querySelector<HTMLElement>(
              '.modal-close, .sync-popover-close, [aria-label*="close" i]'
            );
            if (closeButton) closeButton.click();
            else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
          },
          { icon: X }
        ),
        menuItem(
          'copy-text',
          'Copy dialog text',
          () => {
            void copyText((dialog?.innerText ?? '').trim().slice(0, 4000));
          },
          { icon: Copy }
        ),
      ],
    });
  };

  const openWorkspaceMenu = (x: number, y: number) => {
    const items: ContextMenuEntry[] = [];
    if (active && current) {
      items.push(
        menuItem('add-site', 'Add website', () => openSiteModal(), { icon: Plus }),
        menuItem(
          'category-settings',
          'Category settings',
          () => {
            setSettingsSection('categories');
            setModal('settings');
          },
          { icon: Settings }
        )
      );
    } else {
      items.push(
        menuItem('add-widget', 'Add widget', () => setWidgetPickerOpen(true), { icon: Plus }),
        menuItem('new-category', 'New category', () => openCategoryModal(), {
          icon: FolderPlus,
        })
      );
    }
    items.push(
      menuDivider,
      menuItem(
        'settings',
        'Settings',
        () => {
          setSettingsSection('appearance');
          setModal('settings');
        },
        { icon: Settings }
      ),
      menuItem('shortcuts', 'Keyboard shortcuts', () => setHelpOpen(true), {
        icon: Keyboard,
      })
    );
    if (!user?.id) {
      items.push(menuItem('signin', 'Sign in', () => setAuthModalOpen(true), { icon: Lock }));
    }
    openContextMenu({ x, y, title: 'Keeper', items });
  };

  const contextMenuDeps = {
    categories,
    widgets,
    active,
    current,
    search,
    isAuthenticated: !!user?.id,
    syncState: syncBadgeState,
    openSiteModal,
    openCategoryModal,
    openSiteMenu,
    openCategoryMenu,
    openWidgetMenu,
    openSyncMenu,
    openSearchMenu,
    openEditableMenu,
    openLinkMenu,
    openImageMenu,
    openButtonMenu,
    openDialogMenu,
    openWorkspaceMenu,
    setActive,
    setSettingsSection,
    setModal,
  };
  const contextMenuDepsRef = useRef(contextMenuDeps);
  useEffect(() => {
    contextMenuDepsRef.current = contextMenuDeps;
  });

  useEffect(() => {
    const handleContextMenu = (event: MouseEvent) => {
      const deps = contextMenuDepsRef.current;
      const target = event.target;
      if (!(target instanceof Element)) return;
      event.preventDefault();
      if (target.closest('.context-menu')) return;

      const x = event.clientX;
      const y = event.clientY;
      const editable = target.closest<HTMLElement>('input, textarea, select, [contenteditable]');
      if (editable) {
        deps.openEditableMenu(editable, x, y);
        return;
      }

      const marked = target.closest<HTMLElement>('[data-context-menu]');
      if (marked) {
        const kind = marked.dataset.contextMenu;
        const siteId = marked.dataset.siteId;
        const categoryId = marked.dataset.categoryId;
        const widgetId = marked.dataset.widgetId;
        if (kind === 'site' || kind === 'search-result') {
          const entry = siteId
            ? deps.categories
                .map((category) => ({
                  category,
                  site: category.sites.find((site) => site.id === siteId),
                }))
                .find((item) => item.site)
            : null;
          if (entry?.site) {
            deps.openSiteMenu(entry.site, x, y);
            return;
          }
        } else if (kind === 'category') {
          const category = deps.categories.find((item) => item.id === categoryId);
          if (category) {
            deps.openCategoryMenu(category, x, y);
            return;
          }
        } else if (kind === 'dashboard-widget') {
          const widget = deps.widgets.find((item) => item.id === widgetId);
          if (widget) {
            deps.openWidgetMenu(widget, x, y);
            return;
          }
        } else if (kind === 'add-category') {
          openContextMenu({
            x,
            y,
            title: 'New category',
            items: [
              menuItem('new', 'New category', () => deps.openCategoryModal(), {
                icon: FolderPlus,
              }),
            ],
          });
          return;
        } else if (kind === 'add-site') {
          openContextMenu({
            x,
            y,
            title: deps.current?.name ?? 'Category',
            items: [
              menuItem('add', 'Add website', () => deps.openSiteModal(), { icon: Plus }),
              menuItem(
                'settings',
                'Category settings',
                () => {
                  deps.setSettingsSection('categories');
                  deps.setModal('settings');
                },
                { icon: Settings }
              ),
            ],
          });
          return;
        } else if (kind === 'home') {
          openContextMenu({
            x,
            y,
            title: 'Home',
            items: [
              menuItem('dashboard', 'Go to dashboard', () => deps.setActive(null), {
                icon: Home,
              }),
              menuItem('new', 'New category', () => deps.openCategoryModal(), {
                icon: FolderPlus,
              }),
              menuItem(
                'settings',
                'Settings',
                () => {
                  deps.setSettingsSection('appearance');
                  deps.setModal('settings');
                },
                { icon: Settings }
              ),
            ],
          });
          return;
        } else if (kind === 'sync') {
          deps.openSyncMenu(x, y);
          return;
        } else if (kind === 'search') {
          deps.openSearchMenu(x, y);
          return;
        }
      }

      const link = target.closest<HTMLAnchorElement>('a[href]');
      if (link) {
        deps.openLinkMenu(link, x, y);
        return;
      }
      const image = target.closest<HTMLImageElement>('img');
      if (image) {
        deps.openImageMenu(image, x, y);
        return;
      }
      const button = target.closest<HTMLElement>('button, [role="button"]');
      if (button && !button.classList.contains('category-scroll-button')) {
        deps.openButtonMenu(button, x, y);
        return;
      }
      const dialog = target.closest<HTMLElement>('[role="dialog"], .overlay');
      if (dialog) {
        deps.openDialogMenu(dialog, x, y);
        return;
      }
      deps.openWorkspaceMenu(x, y);
    };
    document.addEventListener('contextmenu', handleContextMenu);
    return () => document.removeEventListener('contextmenu', handleContextMenu);
  }, [openContextMenu]);

  if (mode === 'loading') {
    return (
      <div className="grid min-h-screen place-items-center text-[var(--muted)]">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 animate-pulse place-items-center rounded-xl bg-[var(--accent)] text-lg font-bold text-[#101116]">
            K
          </span>
          Loading Keeper…
        </div>
      </div>
    );
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <main className="app-root relative flex h-dvh w-full flex-col overflow-hidden text-[var(--text)]">
        <CategoryStripMeasure page={categoryPageIndex} />
        <Topbar
          categories={categories}
          categoriesPerPage={CATEGORIES_PER_PAGE}
          categoryPage={categoryPageIndex}
          categoryPageCount={categoryPageCount}
          showAddCategory={showAddCategory}
          activeCategoryId={active}
          accentColor="var(--accent)"
          isAuthenticated={!!user?.id}
          syncState={syncBadgeState}
          onPageChange={setCategoryPageIndex}
          onSelectCategory={setActive}
          onAddCategory={() => openCategoryModal()}
          onOpenDataSettings={() => {
            setSettingsSection('data');
            setModal('settings');
          }}
          onRequireAuth={() => setAuthModalOpen(true)}
          onManualSync={() => void syncNow()}
          onToggleCloudBackup={(enabled) => void setSyncEnabled(enabled)}
          onToggleAutomatedSync={(enabled) => void setAutomatedSyncEnabled(enabled)}
        />

        <GlobalSearch
          variant="palette"
          value={search}
          setValue={setSearch}
          sites={allSites}
          open={!!current && queryOpen}
          setOpen={setQueryOpen}
          focusRequest={searchFocusRequest}
        />

        {!current ? (
          <section
            ref={viewRef}
            className="home dashboard-home relative grid min-h-[570px] flex-1 place-items-center px-6 pt-[70px] pb-[100px] max-[760px]:min-h-[calc(100vh-111px)] max-[760px]:pt-[50px]"
          >
            <DashboardWidgets
              widgets={dashboardEntries}
              searchContent={
                <GlobalSearch
                  variant="home"
                  value={search}
                  setValue={setSearch}
                  sites={allSites}
                  open={queryOpen}
                  setOpen={setQueryOpen}
                  focusRequest={searchFocusRequest}
                />
              }
              onAddListSite={openWidgetSiteModal}
              onUpdate={updateDashboardWidget}
              onRemove={removeWidget}
              onToggleLock={toggleWidgetLock}
            />
            <div className="dashboard-footer-controls">
              <div
                ref={widgetPickerRef}
                className="dashboard-add-controls"
                onClick={(event) => event.stopPropagation()}
              >
                <button
                  className="settings-fab dashboard-add-fab"
                  aria-label="Add widget"
                  title="Add widget"
                  aria-expanded={widgetPickerOpen}
                  onClick={() => setWidgetPickerOpen((open) => !open)}
                >
                  <Plus size={19} />
                </button>
                {widgetPickerOpen && (
                  <div className="widget-picker">
                    <div className="widget-picker-heading">ADD A WIDGET</div>
                    {!widgets.some((w) => w.type === 'clock') && (
                      <button onClick={() => void addWidget('clock')}>
                        <Clock3 size={16} /> Clock
                      </button>
                    )}
                    {!widgets.some((w) => w.type === 'calendar') && (
                      <button onClick={() => void addWidget('calendar')}>
                        <CalendarDays size={16} /> Calendar
                      </button>
                    )}
                    {!widgets.some((w) => w.type === 'list') && (
                      <button onClick={() => void addWidget('list')}>
                        <List size={16} /> List
                      </button>
                    )}
                    {['clock', 'calendar', 'list'].every((t) =>
                      widgets.some((w) => w.type === t)
                    ) && (
                      <div className="px-2.5 py-2 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
                        All widgets added
                      </div>
                    )}
                  </div>
                )}
              </div>
              <button
                className="dashboard-shortcuts-link"
                title="Open keyboard shortcuts"
                onClick={() => setHelpOpen(true)}
              >
                <span>Keyboard shortcuts</span>
                <kbd>Ctrl</kbd>
                <span className="shortcuts-plus">+</span>
                <kbd>/</kbd>
              </button>
              <button
                className="settings-fab dashboard-settings-fab"
                aria-label="Open settings"
                title="Settings"
                onClick={() => {
                  setSettingsSection('appearance');
                  setModal('settings');
                }}
              >
                <Settings size={18} />
              </button>
            </div>
          </section>
        ) : (
          <section
            ref={viewRef}
            className="category-page mx-auto flex min-h-[calc(100vh-122px)] w-[calc(100%-64px)] flex-1 flex-col pt-6 pb-4 max-[760px]:min-h-[calc(100vh-111px)] max-[760px]:w-[calc(100%-32px)] max-[760px]:pt-4 max-[760px]:pb-[10px] max-[430px]:w-[calc(100%-24px)] max-[430px]:pt-3"
            style={
              {
                '--category-color': current.color || 'var(--accent)',
                '--category-font': current.cardFont
                  ? `'${current.cardFont}', sans-serif`
                  : current.font
                    ? `'${current.font}', sans-serif`
                    : 'var(--ui-font)',
                '--card-font-size': `${current.cardFontSize ?? 16}px`,
              } as CSSProperties
            }
          >
            {current.background?.type === 'url' && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0"
                style={{
                  backgroundImage: `linear-gradient(rgba(8, 9, 11, 0.55), rgba(8, 9, 11, 0.55)), url(${current.background.url})`,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                }}
              />
            )}
            <CategoryGrid
              category={current}
              onMenu={(site, rect) => openSiteMenu(site, rect.right, rect.bottom)}
              onAdd={() => openSiteModal()}
            />
            <button
              className="settings-fab category-settings-fab"
              aria-label="Open settings"
              title="Settings"
              onClick={() => {
                setSettingsSection('appearance');
                setModal('settings');
              }}
            >
              <Settings size={18} />
            </button>
          </section>
        )}

        {modal && (
          <div
            ref={modalAnimRef}
            className="overlay"
            onMouseDown={(e) => e.target === e.currentTarget && void requestCloseModal()}
          >
            <div
              ref={modalDialogRef}
              tabIndex={-1}
              className={`modal ${modal === 'settings' ? 'settings-modal' : ''}`}
              role="dialog"
              aria-modal="true"
              aria-label={
                modal === 'category'
                  ? 'Category'
                  : modal === 'site'
                    ? 'Website shortcut'
                    : 'Settings'
              }
            >
              <button
                className="modal-close"
                onClick={() => void requestCloseModal()}
                aria-label="Close"
              >
                <X size={17} />
              </button>
              {modal === 'category' && (
                <CategoryModal
                  isEditing={!!editingCategory}
                  categoryName={newCategory}
                  categoryColor={newCategoryColor}
                  defaultAccent={systemAccentColor()}
                  accentPalette={siteConfig.accentPalette}
                  onNameChange={setNewCategory}
                  onColorChange={setNewCategoryColor}
                  onSave={() => void saveCategory()}
                  onCancel={() => setModal(null)}
                />
              )}
              {modal === 'site' && (
                <SiteModal
                  isEditing={!!editing && !siteModalWidgetId}
                  categoryName={siteModalWidgetId ? 'LIST' : current?.name}
                  siteName={newName}
                  siteUrl={newUrl}
                  onNameChange={setNewName}
                  onUrlChange={setNewUrl}
                  onSave={() => void saveSite()}
                  onCancel={() => setModal(null)}
                />
              )}
              {modal === 'settings' && (
                <SettingsPanel
                  onSignIn={() => setAuthModalOpen(true)}
                  initialSection={settingsSection}
                  initialSub={settingsSub}
                  onDirtyChange={setSettingsDirty}
                />
              )}
            </div>
          </div>
        )}

        {onboardingOpen && (
          <OnboardingModal
            onDismiss={dismissOnboarding}
            onOpenGuide={openUserGuide}
            onStart={startWorkspace}
          />
        )}
        {authModalOpen && (
          <div
            ref={authAnimRef}
            className="overlay auth-overlay"
            onMouseDown={(e) => e.target === e.currentTarget && closeAuthPrompt()}
          >
            <div
              ref={authDialogRef}
              tabIndex={-1}
              className="optional-auth-modal"
              role="dialog"
              aria-modal="true"
              aria-label="Sign in"
            >
              <button className="modal-close" onClick={closeAuthPrompt} aria-label="Close">
                <X size={17} />
              </button>
              <AuthScreen />
            </div>
          </div>
        )}
        <DragOverlay
          dropAnimation={{
            duration: 260,
            easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
          }}
        >
          {draggedSite ? (
            <SiteDragPreview site={draggedSite} />
          ) : draggedCategory ? (
            <button
              type="button"
              className={`category-tab category-drag-ghost ${active === draggedCategory.id ? 'selected' : ''}`}
              style={
                {
                  width: dragGhostSize?.width,
                  height: dragGhostSize?.height,
                  pointerEvents: 'none',
                  '--category-tab-color': draggedCategory.color || 'var(--accent)',
                  '--category-name-font': draggedCategory.nameFont
                    ? `'${draggedCategory.nameFont}', sans-serif`
                    : draggedCategory.font
                      ? `'${draggedCategory.font}', sans-serif'`
                      : 'var(--ui-font)',
                  '--category-title-size': `${draggedCategory.titleFontSize ?? 16}px`,
                } as React.CSSProperties
              }
              title={draggedCategory.name}
              tabIndex={-1}
            >
              <span className="tab-name">{draggedCategory.name}</span>
            </button>
          ) : null}
        </DragOverlay>
        {helpOpen && <KeyboardHelp onClose={() => setHelpOpen(false)} />}
        <MergeDialog />
      </main>
    </DndContext>
  );
}

// Admin dashboard is reachable at /admin, #/admin, or ?view=admin (same
// entry points as V1). It manages global site defaults via the admin-*
// edge functions; regular users just consume the public site config.
function isAdminRoute() {
  return (
    window.location.pathname.startsWith('/admin') ||
    window.location.hash.startsWith('#/admin') ||
    new URLSearchParams(window.location.search).get('view') === 'admin'
  );
}

// Password-reset landing: our resetPasswordForEmail redirectTo carries
// ?view=reset-password; Supabase may also deliver tokens as #type=recovery.
function isResetRoute() {
  return (
    new URLSearchParams(window.location.search).get('view') === 'reset-password' ||
    window.location.hash.includes('type=recovery')
  );
}

export default function AppRoot() {
  const [adminOpen, setAdminOpen] = useState(isAdminRoute);
  const [resetOpen, setResetOpen] = useState(isResetRoute);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        !event.repeat &&
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        event.altKey &&
        event.key.toLowerCase() === 'a'
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setAdminOpen(true);
        if (!isAdminRoute()) window.history.pushState({}, '', '/?view=admin');
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  useEffect(() => {
    const onNav = () => {
      setAdminOpen(isAdminRoute());
      setResetOpen(isResetRoute());
    };
    window.addEventListener('popstate', onNav);
    window.addEventListener('hashchange', onNav);
    return () => {
      window.removeEventListener('popstate', onNav);
      window.removeEventListener('hashchange', onNav);
    };
  }, []);

  if (resetOpen) {
    return (
      <AuthProvider>
        <ResetPasswordScreen />
      </AuthProvider>
    );
  }

  if (adminOpen) {
    return (
      <ConfirmProvider>
        <ToastProvider>
          <Suspense
            fallback={
              <div className="grid min-h-screen place-items-center text-[var(--muted)]">
                Loading admin…
              </div>
            }
          >
            <AdminPage
              onExit={() => {
                setAdminOpen(false);
                if (window.location.pathname.startsWith('/admin')) {
                  window.history.pushState({}, '', '/');
                } else if (window.location.hash.startsWith('#/admin')) {
                  window.location.hash = '';
                } else {
                  const url = new URL(window.location.href);
                  url.searchParams.delete('view');
                  window.history.replaceState({}, '', url);
                }
              }}
            />
          </Suspense>
        </ToastProvider>
      </ConfirmProvider>
    );
  }

  return (
    <ContextMenuProvider>
      <ConfirmProvider>
        <ToastProvider>
          <AuthProvider>
            <WorkspaceProvider>
              <App />
            </WorkspaceProvider>
          </AuthProvider>
        </ToastProvider>
      </ConfirmProvider>
    </ContextMenuProvider>
  );
}
