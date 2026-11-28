import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  Globe,
  GripVertical,
  ImageIcon,
  Loader2,
  LogOut,
  Palette,
  Pipette,
  Plus,
  Save,
  ShieldAlert,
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
  saveRemoteSiteConfig,
  uploadFavicon,
} from '../service';
import { parseGoogleFontLink, syncGoogleFontsToDocument } from '../fontUtils';
import { Select } from '../../../shared/components/Select';
import { AdminAnalyticsPanel } from './AdminAnalyticsPanel';
import { useConfirm } from '../../../shared/components/ConfirmDialog';
import { Tabs, TabsContent } from '../../../shared/components/ui/tabs';
import type { SiteConfig, SiteFontSize } from '../types';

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

function SortableColorChip({ color, onRemove }: { color: string; onRemove: (c: string) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: color,
  });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--surface-soft)] px-3 py-1.5 ${isDragging ? 'opacity-75' : ''}`}
    >
      <div
        {...attributes}
        {...listeners}
        className="flex cursor-grab items-center gap-2 select-none active:cursor-grabbing"
        title="Drag to reorder"
      >
        <GripVertical size={13} className="text-[var(--muted)]" />
        <span
          className="h-4 w-4 rounded-full border border-white/20"
          style={{ background: color }}
        />
        <span className="font-mono text-[calc(11px_*_var(--font-scale,_1))] uppercase">
          {color}
        </span>
      </div>
      <button
        type="button"
        onClick={() => onRemove(color)}
        title={`Remove ${color}`}
        aria-label={`Remove ${color}`}
        className="admin-remove-button ml-1"
      >
        <Trash2 size={13} />
      </button>
    </div>
  );
}

const FONT_SIZES: { label: string; value: SiteFontSize }[] = [
  { label: 'Small (14px)', value: 14 },
  { label: 'Medium (16px)', value: 16 },
  { label: 'Large (20px)', value: 20 },
  { label: 'Extra large (24px)', value: 24 },
];

const COLOR_INPUT_CLS =
  'h-[43px] w-11 shrink-0 cursor-pointer rounded border border-[var(--line)] bg-transparent p-1';

const CUSTOM_ACCENT = '__custom__';

type AdminTab = 'settings' | 'analytics';

const ADMIN_TABS: { id: AdminTab; label: string; icon: typeof Globe }[] = [
  { id: 'settings', label: 'Website settings', icon: Globe },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
];

function SectionHeader({
  icon: Icon,
  title,
  description,
}: {
  icon?: typeof Globe;
  title: string;
  description: string;
}) {
  return (
    <div className="mb-5">
      <h2 className="flex items-center gap-2 text-[calc(15px_*_var(--font-scale,_1))] font-semibold">
        {Icon ? <Icon size={16} className="text-[var(--accent)]" /> : null}
        {title}
      </h2>
      <p className="mt-1 text-[calc(12px_*_var(--font-scale,_1))] leading-5 text-[var(--muted)]">
        {description}
      </p>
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
  const [status, setStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [newFontInput, setNewFontInput] = useState('');
  const [fontInputError, setFontInputError] = useState<string | null>(null);
  const [newColorInput, setNewColorInput] = useState('');
  const [colorInputError, setColorInputError] = useState<string | null>(null);
  const [customAccent, setCustomAccent] = useState(false);
  const [faviconUploading, setFaviconUploading] = useState(false);
  const faviconFileRef = useRef<HTMLInputElement>(null);
  const confirm = useConfirm();

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  useEffect(() => {
    syncGoogleFontsToDocument(config.allowedFonts);
  }, [config.allowedFonts]);

  useEffect(() => {
    let active = true;
    if (hasPendingRemoteSiteConfigSync()) return;
    void fetchRemoteSiteConfig().then((remote) => {
      if (active && remote && !hasPendingRemoteSiteConfigSync()) {
        setConfig(remote);
        setSavedConfig(remote);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const hasChanges = JSON.stringify(config) !== JSON.stringify(savedConfig);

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

  const flashStatus = (type: 'success' | 'error', text: string) => {
    setStatus({ type, text });
    window.setTimeout(() => setStatus(null), 5000);
  };

  const handleFaviconUpload = async (file: File) => {
    setFaviconUploading(true);
    setStatus(null);
    const result = await uploadFavicon(file);
    setFaviconUploading(false);
    if (faviconFileRef.current) faviconFileRef.current.value = '';
    if (result.ok) {
      setConfig((prev) => ({ ...prev, faviconUrl: result.url }));
      flashStatus('success', 'Favicon uploaded successfully!');
    } else {
      flashStatus('error', result.error);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setStatus(null);
    try {
      const ok = await saveRemoteSiteConfig(config);
      applySiteConfigToDocument(config);
      if (ok) {
        setSavedConfig(config);
        flashStatus('success', 'Developer settings saved successfully!');
      } else {
        flashStatus(
          'error',
          'Saved to this browser only — the remote update failed. Check your admin session.'
        );
      }
    } catch {
      flashStatus('error', 'Error saving settings.');
    } finally {
      setSaving(false);
    }
  };

  const addFont = () => {
    const parsed = parseGoogleFontLink(newFontInput);
    if (!parsed) {
      setFontInputError(
        'Please enter a valid Google Fonts link (e.g. https://fonts.google.com/specimen/Agrave+Pro).'
      );
      return;
    }
    if (config.allowedFonts.some((f) => f.toLowerCase() === parsed.family.toLowerCase())) {
      setFontInputError(`"${parsed.family}" is already in the font list.`);
      return;
    }
    if (config.allowedFonts.length >= 50) {
      setFontInputError('Font list is full (max 50). Remove one first.');
      return;
    }
    setFontInputError(null);
    setConfig((prev) => ({ ...prev, allowedFonts: [...prev.allowedFonts, parsed.family] }));
    setNewFontInput('');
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
      flashStatus('error', 'At least one font must remain available.');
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

  const addColor = () => {
    const val = newColorInput.trim().toLowerCase();
    if (!/^#[\da-f]{6}$/i.test(val)) {
      setColorInputError('Please enter a valid 6-character hex color (e.g. #6366f1).');
      return;
    }
    if (config.accentPalette.some((c) => c.toLowerCase() === val)) {
      setColorInputError(`"${val.toUpperCase()}" is already in the color palette.`);
      return;
    }
    if (config.accentPalette.length >= 50) {
      setColorInputError('Palette is full (max 50). Remove one first.');
      return;
    }
    setColorInputError(null);
    setConfig((prev) => ({ ...prev, accentPalette: [...prev.accentPalette, val] }));
    setNewColorInput('');
  };

  const handleColorDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setConfig((prev) => {
      const oldIndex = prev.accentPalette.indexOf(String(active.id));
      const newIndex = prev.accentPalette.indexOf(String(over.id));
      if (oldIndex === -1 || newIndex === -1) return prev;
      return { ...prev, accentPalette: arrayMove(prev.accentPalette, oldIndex, newIndex) };
    });
  };

  const removeColor = (colorToRemove: string) => {
    if (config.accentPalette.length <= 1) {
      flashStatus('error', 'At least one color option must remain.');
      return;
    }
    setConfig((prev) => ({
      ...prev,
      accentPalette: prev.accentPalette.filter((c) => c !== colorToRemove),
    }));
  };

  const colorField = (label: string, value: string, onChange: (v: string) => void) => (
    <div>
      <label className="label-text">{label}</label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          className={COLOR_INPUT_CLS}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <input
          className="field min-w-0 flex-1 uppercase"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          maxLength={7}
        />
      </div>
    </div>
  );

  const paletteAccent = config.accentPalette.find(
    (c) => c.toLowerCase() === config.defaultAccent.trim().toLowerCase()
  );
  const accentIsCustom = customAccent || !paletteAccent;

  const selectTab = (next: AdminTab) => {
    setTab(next);
    if (next === 'analytics') setAnalyticsMounted(true);
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-30 border-b border-[var(--line)] bg-[var(--bg)]/80 backdrop-blur-[22px]">
        <div className="relative mx-auto flex h-[68px] max-w-6xl items-center justify-between gap-4 px-6">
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
          <div className="mx-auto max-w-6xl p-6 pb-24">
            <TabsContent value="settings" className="space-y-5">
              {status && (
                <div
                  className={`flex items-center gap-2 rounded-lg border p-3 text-[calc(12.5px_*_var(--font-scale,_1))] ${
                    status.type === 'success'
                      ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300'
                      : 'border-[var(--danger)]/40 bg-[var(--danger)]/10 text-[var(--danger)]'
                  }`}
                  role="status"
                >
                  {status.type === 'success' ? (
                    <CheckCircle2 size={15} />
                  ) : (
                    <ShieldAlert size={15} />
                  )}
                  {status.text}
                </div>
              )}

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
                      className="field settings-input"
                      value={config.faviconUrl}
                      onChange={(e) => setConfig({ ...config, faviconUrl: e.target.value })}
                      placeholder="https://example.com/favicon.png or upload below"
                    />
                    {config.faviconUrl && (
                      <div className="mt-2 flex items-center gap-3 rounded-lg border border-[var(--line)] bg-[var(--surface-soft)] p-3">
                        <div className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--bg)]">
                          <img
                            src={config.faviconUrl}
                            alt="Favicon preview"
                            className="h-9 w-9 object-contain"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
                            <span className="h-3.5 w-3.5 overflow-hidden rounded-sm border border-[var(--line)]">
                              <img
                                src={config.faviconUrl}
                                alt=""
                                className="h-full w-full object-contain"
                              />
                            </span>
                            <span className="truncate">{config.siteTitle || 'Keeper'}</span>
                          </div>
                          <button
                            type="button"
                            className="mt-1 flex items-center gap-1 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--danger)] hover:underline"
                            onClick={() => setConfig({ ...config, faviconUrl: '' })}
                          >
                            <Trash2 size={12} /> Remove favicon
                          </button>
                        </div>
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

              {/* Default looks */}
              <section className="panel p-5 sm:p-6">
                <SectionHeader
                  icon={Palette}
                  title="Default app looks"
                  description="Theme defaults applied for visitors."
                />
                <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
                  <div className="panel-soft min-w-0 p-4">
                    <h3 className="text-[calc(12px_*_var(--font-scale,_1))] font-semibold uppercase tracking-wide text-[var(--muted)]">
                      Color &amp; background
                    </h3>
                    <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="min-w-0">
                        <label className="label-text">DEFAULT ACCENT</label>
                        <Select
                          value={
                            accentIsCustom ? CUSTOM_ACCENT : (paletteAccent ?? config.defaultAccent)
                          }
                          onChange={(v) => {
                            if (v === CUSTOM_ACCENT) {
                              setCustomAccent(true);
                              setConfig((prev) =>
                                /^#[\da-f]{6}$/i.test(prev.defaultAccent)
                                  ? prev
                                  : {
                                      ...prev,
                                      defaultAccent: prev.accentPalette[0] ?? '#6366f1',
                                    }
                              );
                              return;
                            }
                            setCustomAccent(false);
                            setConfig((prev) => ({ ...prev, defaultAccent: v }));
                          }}
                          aria-label="Default accent color"
                          options={[
                            ...config.accentPalette.map((color) => ({
                              value: color,
                              label: (
                                <span className="flex items-center gap-2">
                                  <span
                                    className="h-4 w-4 rounded-full border border-white/20"
                                    style={{ background: color }}
                                  />
                                  <span className="font-mono text-[calc(11px_*_var(--font-scale,_1))] uppercase">
                                    {color}
                                  </span>
                                </span>
                              ),
                            })),
                            {
                              value: CUSTOM_ACCENT,
                              label: 'Custom color…',
                              icon: Pipette,
                            },
                          ]}
                        />
                        {accentIsCustom && (
                          <div className="mt-3">
                            {colorField('CUSTOM COLOR', config.defaultAccent, (v) =>
                              setConfig({ ...config, defaultAccent: v })
                            )}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <label className="label-text">BACKGROUND MODE</label>
                        <Select
                          value={config.defaultBackground}
                          onChange={(v) =>
                            setConfig({
                              ...config,
                              defaultBackground: v as SiteConfig['defaultBackground'],
                            })
                          }
                          aria-label="Default background mode"
                          options={[
                            { value: 'solid', label: 'Solid color' },
                            { value: 'gradient', label: 'Gradient blend' },
                            { value: 'image', label: 'Wallpaper image' },
                          ]}
                        />
                      </div>
                    </div>

                    {config.defaultBackground === 'image' ? (
                      <div className="mt-4 rounded-lg border border-[var(--accent)]/30 bg-[var(--accent)]/5 p-3.5">
                        <label className="label-text flex items-center gap-1.5">
                          <ImageIcon size={13} /> WALLPAPER IMAGE URL
                        </label>
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                          <input
                            className="field min-w-0 sm:flex-1"
                            value={config.defaultImage}
                            onChange={(e) => setConfig({ ...config, defaultImage: e.target.value })}
                            placeholder="https://images.unsplash.com/photo-…"
                          />
                          {config.defaultImage && (
                            <div className="h-11 w-11 shrink-0 overflow-hidden rounded border border-[var(--line)]">
                              <img
                                src={config.defaultImage}
                                alt="Wallpaper preview"
                                className="h-full w-full object-cover"
                                onError={(e) => {
                                  e.currentTarget.style.display = 'none';
                                }}
                              />
                            </div>
                          )}
                        </div>
                        <p className="mt-2 text-[calc(11px_*_var(--font-scale,_1))] leading-5 text-[var(--muted)]">
                          HTTPS image URL shown as the default background.
                        </p>
                      </div>
                    ) : (
                      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                        {colorField(
                          config.defaultBackground === 'gradient'
                            ? 'PRIMARY COLOR'
                            : 'BACKGROUND COLOR',
                          config.defaultColor1,
                          (v) => setConfig({ ...config, defaultColor1: v })
                        )}
                        {config.defaultBackground === 'gradient' ? (
                          colorField('SECONDARY COLOR', config.defaultColor2, (v) =>
                            setConfig({ ...config, defaultColor2: v })
                          )
                        ) : (
                          <p className="self-end pb-2 text-[calc(11px_*_var(--font-scale,_1))] leading-5 text-[var(--muted)]">
                            Solid background uses the primary color.
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="panel-soft min-w-0 p-4">
                    <h3 className="text-[calc(12px_*_var(--font-scale,_1))] font-semibold uppercase tracking-wide text-[var(--muted)]">
                      Typography
                    </h3>
                    <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="min-w-0">
                        <label className="label-text flex items-center gap-1.5">
                          <Type size={13} /> DEFAULT FONT
                        </label>
                        <Select
                          value={config.defaultFont}
                          onChange={(v) => setConfig({ ...config, defaultFont: v })}
                          aria-label="Default font"
                          options={config.allowedFonts.map((font) => ({
                            value: font,
                            label: (
                              <span style={{ fontFamily: `'${font}', sans-serif` }}>{font}</span>
                            ),
                          }))}
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="label-text">DEFAULT SIZE</label>
                        <Select
                          value={String(config.defaultFontSize)}
                          onChange={(v) =>
                            setConfig({ ...config, defaultFontSize: Number(v) as SiteFontSize })
                          }
                          aria-label="Default font size"
                          options={FONT_SIZES.map((s) => ({
                            value: String(s.value),
                            label: s.label,
                          }))}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              {/* Accent palette */}
              <section className="panel p-5 sm:p-6">
                <SectionHeader
                  icon={Pipette}
                  title="Accent palette options"
                  description="Drag swatches to reorder how they appear in user settings, or add a new color."
                />
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={handleColorDragEnd}
                >
                  <SortableContext items={config.accentPalette} strategy={rectSortingStrategy}>
                    <div className="flex flex-wrap items-center gap-2.5">
                      {config.accentPalette.map((color) => (
                        <SortableColorChip key={color} color={color} onRemove={removeColor} />
                      ))}
                    </div>
                  </SortableContext>
                </DndContext>
                <div className="mt-5 max-w-2xl space-y-1.5">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <input
                      type="color"
                      className={COLOR_INPUT_CLS}
                      value={/^#[\da-f]{6}$/i.test(newColorInput) ? newColorInput : '#6366f1'}
                      onChange={(e) => {
                        setNewColorInput(e.target.value);
                        if (colorInputError) setColorInputError(null);
                      }}
                    />
                    <input
                      className="field min-w-0 uppercase sm:flex-1"
                      value={newColorInput}
                      onChange={(e) => {
                        setNewColorInput(e.target.value);
                        if (colorInputError) setColorInputError(null);
                      }}
                      onKeyDown={(e) => e.key === 'Enter' && addColor()}
                      placeholder="#6366f1"
                      maxLength={7}
                    />
                    <button type="button" className="btn shrink-0 !min-h-[43px]" onClick={addColor}>
                      <Plus size={14} /> Add swatch
                    </button>
                  </div>
                  {colorInputError && (
                    <p className="text-[calc(11px_*_var(--font-scale,_1))] text-[var(--danger)]">
                      {colorInputError}
                    </p>
                  )}
                </div>
              </section>

              {/* Font options */}
              <section className="panel p-5 sm:p-6">
                <SectionHeader
                  icon={Type}
                  title="Font options"
                  description="Drag fonts to reorder how they appear in user settings, or paste a Google Fonts link to add one."
                />
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={handleFontDragEnd}
                >
                  <SortableContext items={config.allowedFonts} strategy={rectSortingStrategy}>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                      {config.allowedFonts.map((font) => (
                        <SortableFontCard key={font} font={font} onRemove={removeFont} />
                      ))}
                    </div>
                  </SortableContext>
                </DndContext>
                <div className="mt-5 max-w-2xl space-y-1.5">
                  <label className="label-text">GOOGLE FONTS LINK</label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      className="field min-w-0 sm:flex-1"
                      value={newFontInput}
                      onChange={(e) => {
                        setNewFontInput(e.target.value);
                        if (fontInputError) setFontInputError(null);
                      }}
                      onKeyDown={(e) => e.key === 'Enter' && addFont()}
                      placeholder="https://fonts.google.com/specimen/Agrave+Pro"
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
                      Paste a Google Fonts specimen or stylesheet link — the font name is extracted
                      automatically.
                    </p>
                  )}
                </div>
              </section>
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
