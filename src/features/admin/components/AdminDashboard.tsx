import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Globe,
  GripVertical,
  Layers,
  Loader2,
  LogOut,
  Palette,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  applySiteConfigToDocument,
  fetchRemoteSiteConfig,
  hasPendingRemoteSiteConfigSync,
  readLocalSiteConfig,
  readStoredStarterWorkspace,
  saveRemoteSiteConfig,
  uploadFavicon,
} from '../service';
import { parseGoogleFontLink, syncGoogleFontsToDocument } from '../fontUtils';
import { FontSelector } from '../../../shared/components/FontSelector';
import { AdminColorField } from './AdminColorField';
import { ColorPaletteEditor } from './ColorPaletteEditor';
import { BlendBackgroundEditor } from '../../../shared/components/BlendBackgroundEditor';
import { ImageBackgroundEditor } from './background/ImageBackgroundEditor';
import { SolidBackgroundEditor } from './background/SolidBackgroundEditor';
import { AdminAnalyticsPanel } from './AdminAnalyticsPanel';
import { StarterWorkspaceEditor } from './StarterWorkspaceEditor';
import { sanitizeStarterWorkspace } from '../starterWorkspace';
import { useConfirm } from '../../../shared/components/ConfirmDialog';
import { useToast } from '../../../shared/components/Toast';
import { Button } from '../../../shared/components/ui/button';
import { Tabs, TabsContent } from '../../../shared/components/ui/tabs';
import { INITIAL_SITE_CONFIG, type SiteConfig } from '../types';

function SortableFontCard({ font, onRemove }: { font: string; onRemove: (f: string) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: font,
  });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--surface-soft)] p-2.5 ${isDragging ? 'opacity-75' : ''}`}
    >
      <div
        {...attributes}
        {...listeners}
        className="flex min-w-0 flex-1 cursor-grab items-center gap-2 select-none active:cursor-grabbing"
        title="Drag to reorder"
      >
        <GripVertical size={14} className="shrink-0 text-[var(--muted)]" />
        <div className="min-w-0">
          <p className="truncate text-[calc(12px_*_var(--font-scale,_1))] font-medium">{font}</p>
          <p
            className="truncate text-[calc(10px_*_var(--font-scale,_1))] text-[var(--muted)]"
            style={{ fontFamily: `'${font}', sans-serif` }}
          >
            Quick brown fox
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={() => onRemove(font)}
        title={`Remove ${font}`}
        aria-label={`Remove ${font}`}
        className="admin-remove-button shrink-0"
      >
        <Trash2 size={14} />
      </button>
    </div>
  );
}

type AdminTab = 'settings' | 'analytics';

const ADMIN_TABS: { id: AdminTab; label: string; icon: typeof Globe }[] = [
  { id: 'settings', label: 'Website settings', icon: Globe },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
];

function SectionHeader({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon?: typeof Globe;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-5 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 text-[calc(15px_*_var(--font-scale,_1))] font-semibold">
          {Icon ? <Icon size={16} className="text-[var(--accent)]" /> : null}
          {title}
        </h2>
        <p className="mt-1 text-[calc(12px_*_var(--font-scale,_1))] leading-5 text-[var(--muted)]">
          {description}
        </p>
      </div>
      {action}
    </div>
  );
}

export function AdminDashboard({
  onExit,
  onSessionEnd,
}: {
  onExit: () => void;
  onSessionEnd: () => void;
}) {
  const [tab, setTab] = useState<AdminTab>('settings');
  const [analyticsMounted, setAnalyticsMounted] = useState(false);
  const [config, setConfig] = useState<SiteConfig>(readLocalSiteConfig);
  const [savedConfig, setSavedConfig] = useState<SiteConfig>(readLocalSiteConfig);
  const [saving, setSaving] = useState(false);
  const [newFontInput, setNewFontInput] = useState('');
  const [fontInputError, setFontInputError] = useState<string | null>(null);
  const [quickFontError, setQuickFontError] = useState<string | null>(null);
  const [faviconUploading, setFaviconUploading] = useState(false);
  const faviconFileRef = useRef<HTMLInputElement>(null);
  const confirm = useConfirm();
  const toast = useToast();

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  useEffect(() => {
    syncGoogleFontsToDocument([...config.allowedFonts, config.defaultFont]);
  }, [config.allowedFonts, config.defaultFont]);

  useEffect(() => {
    let active = true;
    if (hasPendingRemoteSiteConfigSync()) return;
    void fetchRemoteSiteConfig().then((remote) => {
      if (active && remote && !hasPendingRemoteSiteConfigSync()) {
        // starterWorkspace is fetch-once per device: keep the locally stored
        // copy once it exists so remote merges can't wipe saved edits.
        const merged = {
          ...remote,
          starterWorkspace: readStoredStarterWorkspace() ?? remote.starterWorkspace,
        };
        setConfig(merged);
        setSavedConfig(merged);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const hasChanges = JSON.stringify(config) !== JSON.stringify(savedConfig);

  // Favicons uploaded through admin-favicon-upload live at a fixed public
  // storage path — lock the URL field so it can't be edited out from under
  // the stored asset.
  const faviconIsUploaded = config.faviconUrl.includes('site-assets/favicon');
  const accentPreview = /^#[0-9a-f]{6}$/i.test(config.defaultAccent)
    ? config.defaultAccent
    : (config.accentPalette[0] ?? '#a8b5ff');

  const handleEndSession = async () => {
    if (hasChanges) {
      const ok = await confirm({
        title: 'End admin session?',
        message:
          'You have unsaved developer dashboard changes. Ending the session will discard them and require the admin key again.',
        confirmLabel: 'End session',
        cancelLabel: 'Keep editing',
        tone: 'warning',
      });
      if (!ok) return;
    }
    onSessionEnd();
  };

  const handleFaviconUpload = async (file: File) => {
    setFaviconUploading(true);
    const result = await uploadFavicon(file);
    setFaviconUploading(false);
    if (faviconFileRef.current) faviconFileRef.current.value = '';
    if (result.ok) {
      setConfig((prev) => ({ ...prev, faviconUrl: result.url }));
      toast('success', 'Favicon uploaded successfully!');
    } else {
      toast('error', result.error);
    }
  };

  const handleSave = async () => {
    // Drop incomplete starter-workspace rows (unnamed categories, sites
    // missing a name or valid URL) before anything is persisted.
    const cleaned = { ...config, starterWorkspace: sanitizeStarterWorkspace(config.starterWorkspace) };
    setSaving(true);
    setConfig(cleaned);
    try {
      const ok = await saveRemoteSiteConfig(cleaned);
      applySiteConfigToDocument(cleaned);
      if (ok) {
        setSavedConfig(cleaned);
        toast('success', 'Developer settings saved successfully!');
      } else {
        toast(
          'error',
          'Saved to this browser only — the remote update failed. Check your admin session.'
        );
      }
    } catch {
      toast('error', 'Error saving settings.');
    } finally {
      setSaving(false);
    }
  };

  const addFontFamily = (family: string): string | null => {
    if (config.allowedFonts.some((f) => f.toLowerCase() === family.toLowerCase())) {
      return `"${family}" is already in the font list.`;
    }
    if (config.allowedFonts.length >= 50) {
      return 'Font list is full (max 50). Remove one first.';
    }
    setConfig((prev) => ({ ...prev, allowedFonts: [...prev.allowedFonts, family] }));
    return null;
  };

  const addFont = () => {
    const trimmed = newFontInput.trim();
    const parsed = parseGoogleFontLink(trimmed);
    const family =
      parsed?.family ??
      (/^[A-Za-z0-9][A-Za-z0-9 '&+.,-]{0,58}$/.test(trimmed) ? trimmed : null);
    if (!family) {
      setFontInputError(
        'Enter a font name or a Google Fonts link (e.g. https://fonts.google.com/specimen/Agrave+Pro).'
      );
      return;
    }
    const err = addFontFamily(family);
    setFontInputError(err);
    if (!err) setNewFontInput('');
  };

  // Quick-add from the default-font picker: accepts a Google Fonts link or a
  // plain family name, registers it and makes it the site default.
  const addFontFromSelector = (raw: string): boolean => {
    const trimmed = raw.trim();
    if (!trimmed) return false;
    const parsed = parseGoogleFontLink(trimmed);
    const family =
      parsed?.family ??
      (/^[A-Za-z0-9][A-Za-z0-9 '&+.,-]{0,58}$/.test(trimmed) ? trimmed : null);
    if (!family) {
      setQuickFontError('Enter a font name or a Google Fonts link.');
      return false;
    }
    const err = addFontFamily(family);
    setQuickFontError(err);
    if (err) return false;
    setConfig((prev) => ({ ...prev, defaultFont: family }));
    return true;
  };

  const handleFontDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setConfig((prev) => {
      const oldIndex = prev.allowedFonts.indexOf(String(active.id));
      const newIndex = prev.allowedFonts.indexOf(String(over.id));
      if (oldIndex === -1 || newIndex === -1) return prev;
      return { ...prev, allowedFonts: arrayMove(prev.allowedFonts, oldIndex, newIndex) };
    });
  };

  const removeFont = (fontToRemove: string) => {
    if (config.allowedFonts.length <= 1) {
      toast('error', 'At least one font must remain available.');
      return;
    }
    setConfig((prev) => {
      const remaining = prev.allowedFonts.filter((f) => f !== fontToRemove);
      return {
        ...prev,
        allowedFonts: remaining,
        defaultFont: prev.defaultFont === fontToRemove ? remaining[0] : prev.defaultFont,
      };
    });
  };

  const resetPalette = () =>
    setConfig((prev) => ({ ...prev, accentPalette: [...INITIAL_SITE_CONFIG.accentPalette] }));

  const resetFonts = () =>
    setConfig((prev) => {
      const fonts = [...INITIAL_SITE_CONFIG.allowedFonts];
      return {
        ...prev,
        allowedFonts: fonts,
        defaultFont: fonts.includes(prev.defaultFont) ? prev.defaultFont : fonts[0],
      };
    });

  const confirmReset = async (what: string, apply: () => void) => {
    const ok = await confirm({
      title: `Reset ${what}?`,
      message: `This replaces the current ${what} with the built-in defaults. Save changes afterwards to keep the reset.`,
      confirmLabel: 'Reset',
      tone: 'warning',
    });
    if (ok) apply();
  };

  const selectTab = (next: AdminTab) => {
    setTab(next);
    if (next === 'analytics') setAnalyticsMounted(true);
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-30 border-b border-[var(--line)] bg-[var(--bg)]/80 backdrop-blur-[22px]">
        <div className="relative flex h-[68px] w-full items-center justify-between gap-4 px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              className="btn ghost !min-h-8"
              onClick={onExit}
              aria-label="Back to app"
              title="Back to app"
            >
              <ArrowLeft size={15} />
              <span className="hidden md:inline">Back to app</span>
            </button>
          </div>
          <nav
            className="absolute left-1/2 top-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-xl border border-[var(--line)] bg-white/[0.04] p-1"
            aria-label="Admin dashboard sections"
          >
            {ADMIN_TABS.map(({ id, label, icon: Icon }) => {
              const activeTab = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => selectTab(id)}
                  aria-label={label}
                  aria-pressed={activeTab}
                  title={label}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[calc(12px_*_var(--font-scale,_1))] font-medium transition-colors ${
                    activeTab
                      ? 'bg-white/10 text-[var(--text)]'
                      : 'text-[var(--muted)] hover:bg-white/5 hover:text-[var(--text)]'
                  }`}
                >
                  <Icon size={14} />
                  <span className="hidden lg:inline">{label}</span>
                </button>
              );
            })}
          </nav>
          <div className="flex shrink-0 items-center gap-2">
            {tab === 'settings' && hasChanges && (
              <button
                type="button"
                className="btn primary"
                onClick={() => void handleSave()}
                disabled={saving}
                aria-label={saving ? 'Saving changes' : 'Save changes'}
                title={saving ? 'Saving changes' : 'Save changes'}
              >
                <Save size={14} />
                <span className="hidden sm:inline">{saving ? 'Saving…' : 'Save changes'}</span>
              </button>
            )}
            <button
              type="button"
              className="btn danger !min-h-8"
              onClick={() => void handleEndSession()}
              disabled={saving}
              title="End admin session and return to sign-in"
              aria-label="End admin session and return to sign-in"
            >
              <LogOut size={14} />
              <span className="hidden sm:inline">End admin session</span>
            </button>
          </div>
        </div>
      </header>

      <Tabs
        value={tab}
        onValueChange={(v) => selectTab(v as AdminTab)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <main className="flex-1 overflow-y-auto">
          <div className="w-full p-6 pb-24">
            <TabsContent value="settings" className="space-y-5">
              {/* Branding & meta */}
              <section className="panel p-5 sm:p-6">
                <SectionHeader
                  icon={Globe}
                  title="Branding & meta"
                  description="Website title and browser favicon for all visitors."
                />
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                  <div>
                    <label className="label-text">WEBSITE TITLE</label>
                    <input
                      className="field settings-input"
                      value={config.siteTitle}
                      onChange={(e) => setConfig({ ...config, siteTitle: e.target.value })}
                      placeholder="e.g. Keeper"
                      maxLength={80}
                    />
                  </div>
                  <div>
                    <label className="label-text">FAVICON</label>
                    <input
                      className={`field settings-input ${faviconIsUploaded ? 'opacity-60' : ''}`}
                      value={config.faviconUrl}
                      onChange={(e) => setConfig({ ...config, faviconUrl: e.target.value })}
                      placeholder="https://example.com/favicon.png or upload below"
                      readOnly={faviconIsUploaded}
                      aria-readonly={faviconIsUploaded}
                      title={
                        faviconIsUploaded
                          ? 'Uploaded favicon — remove it to paste a custom URL'
                          : undefined
                      }
                    />
                    {faviconIsUploaded && (
                      <p className="mt-1.5 text-[calc(11px_*_var(--font-scale,_1))] leading-5 text-[var(--muted)]">
                        This favicon was uploaded — the URL is managed automatically. Remove it
                        above to paste a custom URL instead.
                      </p>
                    )}
                    {config.faviconUrl && (
                      <div className="group relative mt-2 flex items-center gap-3 rounded-lg border border-[var(--line)] bg-[var(--surface-soft)] p-3 pr-2 transition-colors hover:border-[var(--danger)]/40">
                        <div className="relative grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--bg)]">
                          <Globe size={18} className="text-[var(--muted)]" aria-hidden="true" />
                          <img
                            src={config.faviconUrl}
                            alt="Favicon preview"
                            className="absolute inset-0 h-full w-full bg-[var(--bg)] object-contain"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[calc(12px_*_var(--font-scale,_1))] font-medium">
                            {config.siteTitle || 'Keeper'}
                          </p>
                          <p className="mt-0.5 text-[calc(10px_*_var(--font-scale,_1))] text-[var(--muted)]">
                            Shown in browser tabs for all visitors
                          </p>
                        </div>
                        <button
                          type="button"
                          className="admin-remove-button shrink-0"
                          onClick={() => setConfig({ ...config, faviconUrl: '' })}
                          title="Remove favicon"
                          aria-label="Remove favicon"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    )}
                    <input
                      ref={faviconFileRef}
                      type="file"
                      accept=".ico,.png,.jpg,.jpeg,.webp,.svg"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleFaviconUpload(file);
                      }}
                    />
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className="btn shrink-0"
                        onClick={() => faviconFileRef.current?.click()}
                        disabled={faviconUploading}
                      >
                        {faviconUploading ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <Upload size={14} />
                        )}
                        {faviconUploading ? 'Uploading…' : 'Upload favicon'}
                      </button>
                      <span className="min-w-0 flex-1 basis-44 text-[calc(11px_*_var(--font-scale,_1))] leading-5 text-[var(--muted)]">
                        PNG, ICO, SVG, WebP, or JPEG — max 2 MB
                      </span>
                    </div>
                  </div>
                </div>
              </section>

              {/* Default accent */}
              <section className="panel p-5 sm:p-6">
                <SectionHeader
                  icon={Palette}
                  title="Default accent"
                  description="Accent color applied for visitors — buttons, links, and highlights."
                />
                <div>
                  <AdminColorField
                    label="ACCENT COLOR"
                    value={config.defaultAccent}
                    onChange={(v) => setConfig({ ...config, defaultAccent: v })}
                    presets={config.accentPalette}
                    fallbackColor={config.accentPalette[0] ?? '#a8b5ff'}
                  />
                  <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-lg border border-[var(--line)] bg-[var(--surface-soft)] p-3">
                    <Button
                      type="button"
                      size="sm"
                      className="shrink-0"
                      style={{ background: accentPreview }}
                    >
                      Preview
                    </Button>
                    <p className="min-w-0 flex-1 basis-48 text-[calc(12px_*_var(--font-scale,_1))] leading-5 text-[var(--text)]">
                      This is how the{' '}
                      <span className="font-medium" style={{ color: accentPreview }}>
                        accent color
                      </span>{' '}
                      appears in plain text — visitors will see it on buttons, links, and
                      highlights across the app.
                    </p>
                  </div>
                </div>
                <div className="mt-5 border-t border-[var(--line)] pt-5">
                  <div className="mb-4 flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-[calc(13px_*_var(--font-scale,_1))] font-semibold">
                        Accent color palette
                      </h3>
                      <p className="mt-1 text-[calc(12px_*_var(--font-scale,_1))] leading-5 text-[var(--muted)]">
                        Drag swatches to reorder how they appear in user settings, or add a new
                        color.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn ghost !min-h-8 shrink-0"
                      onClick={() => void confirmReset('accent palette', resetPalette)}
                      title="Restore the built-in palette"
                    >
                      <RotateCcw size={13} />
                      <span className="hidden sm:inline">Reset</span>
                    </button>
                  </div>
                  <ColorPaletteEditor
                    colors={config.accentPalette}
                    onChange={(accentPalette) =>
                      setConfig((prev) => ({ ...prev, accentPalette }))
                    }
                  />
                </div>
              </section>

              {/* Default background */}
              <section className="panel p-5 sm:p-6">
                <SectionHeader
                  icon={Layers}
                  title="Default background"
                  description="Background mode and colors applied for visitors."
                />
                <div>
                  <span className="label-text">BACKGROUND MODE</span>
                  <div
                    className="settings-choice"
                    role="group"
                    aria-label="Default background mode"
                  >
                    {(
                      [
                        { v: 'solid', label: 'Solid' },
                        { v: 'gradient', label: 'Blend' },
                        { v: 'image', label: 'Image' },
                      ] as const
                    ).map(({ v, label }) => {
                      const chosen = config.defaultBackground === v;
                      return (
                        <button
                          key={v}
                          type="button"
                          className={chosen ? 'chosen' : ''}
                          aria-pressed={chosen}
                          onClick={() => setConfig({ ...config, defaultBackground: v })}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-5">
                  {config.defaultBackground === 'image' ? (
                    <ImageBackgroundEditor
                      value={config.defaultImage}
                      onChange={(url) =>
                        setConfig((prev) => ({ ...prev, defaultImage: url }))
                      }
                    />
                  ) : config.defaultBackground === 'gradient' ? (
                    <BlendBackgroundEditor
                      stops={config.defaultColors}
                      onStopsChange={(stops) =>
                        setConfig((prev) => ({
                          ...prev,
                          defaultColors: stops,
                          defaultColor1: stops[0] ?? prev.defaultColor1,
                          defaultColor2: stops[1] ?? prev.defaultColor2,
                        }))
                      }
                      presets={config.gradientPresets}
                      onPresetsChange={(gradientPresets) =>
                        setConfig((prev) => ({ ...prev, gradientPresets }))
                      }
                      colorPresets={config.accentPalette}
                      defaults={[config.defaultColor1, config.defaultColor2]}
                    />
                  ) : (
                    <SolidBackgroundEditor
                      value={config.defaultColor1}
                      onChange={(v) => setConfig({ ...config, defaultColor1: v })}
                      presets={config.backgroundPalette}
                      onPresetsChange={(backgroundPalette) =>
                        setConfig((prev) => ({ ...prev, backgroundPalette }))
                      }
                      fallbackColor="#0b0d10"
                    />
                  )}
                </div>
              </section>

              {/* Default typography */}
              <section className="panel p-5 sm:p-6">
                <SectionHeader
                  icon={Type}
                  title="Default typography"
                  description="Font, size, and quick-add defaults applied for visitors."
                />
                <div>
                  <span className="label-text flex items-center gap-1.5">
                    <Type size={13} /> DEFAULT FONT &amp; SIZE
                  </span>
                  <FontSelector
                    value={config.defaultFont}
                    options={config.allowedFonts}
                    onChange={(font) => setConfig({ ...config, defaultFont: font })}
                    size={config.defaultFontSize}
                    onSizeChange={(size) =>
                      setConfig({ ...config, defaultFontSize: size })
                    }
                    addFont={{
                      onAdd: addFontFromSelector,
                      error: quickFontError,
                      placeholder: 'Font name or Google Fonts link',
                    }}
                  />
                  <p className="mt-2 text-[calc(11px_*_var(--font-scale,_1))] leading-5 text-[var(--muted)]">
                    Visitors get this font and size unless they pick their own. The add row in
                    the picker registers a new Google Font and selects it right away.
                  </p>
                </div>
              </section>

              {/* Font options */}
              <section className="panel p-5 sm:p-6">
                <SectionHeader
                  icon={Type}
                  title="Font options"
                  description="Drag fonts to reorder how they appear in user settings, or add a font by name or Google Fonts link."
                  action={
                    <button
                      type="button"
                      className="btn ghost !min-h-8 shrink-0"
                      onClick={() => void confirmReset('font list', resetFonts)}
                      title="Restore the built-in font list"
                    >
                      <RotateCcw size={13} />
                      <span className="hidden sm:inline">Reset</span>
                    </button>
                  }
                />
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={handleFontDragEnd}
                >
                  <SortableContext items={config.allowedFonts} strategy={rectSortingStrategy}>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                      {config.allowedFonts.map((font) => (
                        <SortableFontCard key={font} font={font} onRemove={removeFont} />
                      ))}
                    </div>
                  </SortableContext>
                </DndContext>
                <div className="mt-5 space-y-1.5">
                  <label className="label-text">ADD FONT</label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      className="field min-w-0 sm:flex-1"
                      value={newFontInput}
                      onChange={(e) => {
                        setNewFontInput(e.target.value);
                        if (fontInputError) setFontInputError(null);
                      }}
                      onKeyDown={(e) => e.key === 'Enter' && addFont()}
                      placeholder="Font name or https://fonts.google.com/specimen/Agrave+Pro"
                    />
                    <button type="button" className="btn shrink-0 !min-h-[43px]" onClick={addFont}>
                      <Plus size={14} /> Add font
                    </button>
                  </div>
                  {fontInputError ? (
                    <p className="text-[calc(11px_*_var(--font-scale,_1))] text-[var(--danger)]">
                      {fontInputError}
                    </p>
                  ) : (
                    <p className="text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
                      Type a Google Fonts family name directly, or paste a specimen/stylesheet
                      link — the font name is extracted automatically.
                    </p>
                  )}
                </div>
              </section>

              <StarterWorkspaceEditor
                categories={config.starterWorkspace}
                onChange={(starterWorkspace) => setConfig({ ...config, starterWorkspace })}
                colorPresets={config.accentPalette}
              />
            </TabsContent>
            <TabsContent value="analytics">
              {analyticsMounted && <AdminAnalyticsPanel />}
            </TabsContent>
          </div>
        </main>
      </Tabs>
    </div>
  );
}
