import { useRef, useState, type MouseEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../../infrastructure/local-store/db';
import { saveTheme, deleteTheme, saveSettings } from '../../../infrastructure/local-store/writes';
import {
  exportTheme,
  readJsonFile,
  importManifest,
  type TransferManifest,
} from '../../import-export/service';
import { useWorkspace } from '../../workspace/WorkspaceProvider';
import { track } from '../../analytics/service';
import { useToast } from '../../../shared/components/Toast';
import { requestSignIn } from '../../../shared/utilities/authPrompt';
import { canCreate } from '../../entitlements/service';
import { Download, Plus, Trash2, Upload, Copy, Palette } from 'lucide-react';
import {
  contextMenuDivider,
  contextMenuItem,
  useContextMenu,
} from '../../../shared/components/AppContextMenu';
import type { Theme } from '../../../shared/types/domain';
import { useFormatters } from '../../../shared/utilities/region';

// Saved themes (spec §8): versioned snapshots of customization, portable
// via validated JSON files.

const THEME_KEYS = [
  'accentColor',
  'backgroundMode',
  'backgroundColor1',
  'backgroundColor2',
  'backgroundColors',
  'backgroundImage',
  'fontFamily',
  'uiSize',
  'searchPosition',
  'wallpaperUrls',
  'locale',
  'timezone',
  'timeFormat',
  'dateStyle',
] as const;

export function ThemesPanel() {
  const { settings, isAnonymous, refreshLimits } = useWorkspace();
  const fmt = useFormatters();
  const toast = useToast();
  const contextMenu = useContextMenu();
  const themes = useLiveQuery(() => db.themes.filter((t) => !t.deletedAt).sortBy('updatedAt'), []);
  const [name, setName] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const capture = () => {
    const data: Record<string, unknown> = {};
    for (const k of THEME_KEYS) data[k] = (settings as Record<string, unknown> | null)?.[k] ?? null;
    return data;
  };

  const saveCurrent = async () => {
    if (!name.trim()) return;
    const check = await canCreate('themes', isAnonymous);
    if (!check.ok) {
      toast('warning', `${check.reason}. Sign in to save more themes.`, {
        label: 'Sign in',
        onClick: requestSignIn,
      });
      return;
    }
    await saveTheme({ name: name.trim(), themeData: capture() });
    setName('');
    await refreshLimits();
    toast('success', 'Theme saved');
  };

  const apply = async (t: Theme) => {
    const d = t.themeData as Record<string, any>;
    await saveSettings({
      accentColor: d.accentColor ?? null,
      backgroundMode: d.backgroundMode ?? null,
      backgroundColor1: d.backgroundColor1 ?? null,
      backgroundColor2: d.backgroundColor2 ?? null,
      backgroundColors: d.backgroundColors ?? null,
      backgroundImage: d.backgroundImage ?? null,
      fontFamily: d.fontFamily ?? null,
      uiSize: d.uiSize ?? null,
      searchPosition: d.searchPosition ?? null,
      wallpaperUrls: d.wallpaperUrls ?? null,
      locale: d.locale ?? null,
      timezone: d.timezone ?? null,
      timeFormat: d.timeFormat ?? null,
      dateStyle: d.dateStyle ?? null,
    });
    void track('theme_applied', { source: 'themes' });
    toast('success', `Applied "${t.name}"`);
  };

  const importTheme = async (file: File) => {
    try {
      const m = (await readJsonFile(file)) as TransferManifest;
      if (m.kind !== 'theme') throw new Error('not a theme file');
      const res = await importManifest(m);
      toast('success', `Imported ${res.themes} theme(s)`);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'import failed');
    }
  };

  const copyName = async (name: string) => {
    try {
      await navigator.clipboard.writeText(name);
      toast('success', 'Copied');
    } catch {
      toast('warning', 'Could not copy to clipboard');
    }
  };

  const openThemeMenu = (event: MouseEvent, theme: Theme) => {
    event.preventDefault();
    event.stopPropagation();
    contextMenu.open({
      x: event.clientX,
      y: event.clientY,
      title: theme.name,
      items: [
        contextMenuItem('apply', 'Apply theme', () => void apply(theme), { icon: Palette }),
        contextMenuItem('copy', 'Copy theme name', () => void copyName(theme.name), {
          icon: Copy,
        }),
        contextMenuItem(
          'export',
          'Export theme',
          () => {
            void exportTheme(theme.id).catch((e) => toast('error', String(e)));
          },
          { icon: Download }
        ),
        contextMenuDivider,
        contextMenuItem('delete', 'Delete theme', () => void deleteTheme(theme.id), {
          icon: Trash2,
          danger: true,
        }),
      ],
    });
  };

  return (
    <div className="mx-auto max-w-2xl p-2">
      <div className="mb-5 flex gap-2">
        <input
          className="input-field flex-1"
          placeholder="Theme name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={200}
        />
        <button className="btn primary" onClick={() => void saveCurrent()} disabled={!name.trim()}>
          <Plus size={15} /> Save current
        </button>
        <button className="btn" onClick={() => fileRef.current?.click()}>
          <Upload size={15} /> Import
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void importTheme(f);
            e.target.value = '';
          }}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {(themes ?? []).map((t) => (
          <div
            key={t.id}
            className="panel flex items-center gap-3 p-3.5"
            onContextMenu={(event) => openThemeMenu(event, t)}
          >
            <div className="min-w-0 flex-1">
              <div className="truncate text-[calc(13.5px_*_var(--font-scale,_1))] font-semibold">
                {t.name}
              </div>
              <div className="text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
                v{t.themeVersion} · {fmt.date(t.updatedAt)}
              </div>
            </div>
            <button
              className="btn !min-h-8 !px-2.5 !text-[calc(12px_*_var(--font-scale,_1))]"
              onClick={() => void apply(t)}
            >
              Apply
            </button>
            <button
              className="btn ghost !min-h-8 !px-2"
              title="Export"
              onClick={() => void exportTheme(t.id).catch((e) => toast('error', String(e)))}
            >
              <Download size={14} />
            </button>
            <button
              className="btn ghost !min-h-8 !px-2 text-[var(--danger)]"
              title="Delete"
              onClick={() => void deleteTheme(t.id)}
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
        {(themes ?? []).length === 0 && (
          <p className="col-span-full rounded-xl border border-dashed border-[var(--line)] p-8 text-center text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
            No saved themes yet — customize your workspace, then save it here.
          </p>
        )}
      </div>
    </div>
  );
}
