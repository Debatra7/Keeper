import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../../infrastructure/local-store/db';
import {
  exportWorkspace,
  exportCollections,
  importManifest,
  importBrowserHtml,
  readJsonFile,
  selectManifestCollections,
  MAX_FILE_BYTES,
  type ImportResult,
  type TransferManifest,
} from '../service';
import { parseNetscape } from '../netscape';
import { useToast } from '../../../shared/components/Toast';
import { Select, dropdownMenuSurfaceClass } from '../../../shared/components/Select';
import { track } from '../../analytics/service';
import { Check, CheckCheck, ChevronDown, Download, FileUp, Folder, Upload, X } from 'lucide-react';

// Import/export panel (spec §11): workspace/collection/theme files + browser
// bookmark HTML import with preview, dedupe and result reporting.

const colKey = (raw: unknown) => {
  const c = raw as Record<string, any>;
  return String(c.id ?? c.name ?? '');
};
const colLabel = (raw: unknown) => {
  const c = raw as Record<string, any>;
  return String(c.name ?? c.id ?? 'Unnamed collection');
};

const EXPORT_OPTIONS = [
  {
    value: 'workspace',
    label: 'Full workspace backup',
    description: 'Collections, bookmarks, widgets, lists, themes',
    icon: Download,
  },
  {
    value: 'collections',
    label: 'Selected collections',
    description: 'Pick collections to bundle into one file',
    icon: Folder,
  },
];

const IMPORT_OPTIONS = [
  {
    value: 'json',
    label: 'Keeper transfer file',
    description: 'JSON workspace / collection / theme file',
    icon: Upload,
  },
  {
    value: 'html',
    label: 'Browser bookmarks',
    description: 'Netscape HTML from Chrome, Firefox, Edge, Safari…',
    icon: FileUp,
  },
];

export function TransferPanel({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const collections = useLiveQuery(
    () => db.collections.filter((c) => !c.deletedAt).sortBy('name'),
    []
  );
  const bookmarkCounts = useLiveQuery(async () => {
    const ms = await db.memberships.filter((m) => !m.deletedAt).toArray();
    const map = new Map<string, number>();
    for (const m of ms) map.set(m.collectionId, (map.get(m.collectionId) ?? 0) + 1);
    return map;
  }, []);
  const fileRef = useRef<HTMLInputElement>(null);
  const htmlRef = useRef<HTMLInputElement>(null);
  const [htmlPreview, setHtmlPreview] = useState<ReturnType<typeof parseNetscape> | null>(null);
  const [htmlFile, setHtmlFile] = useState<File | null>(null);
  const [lastResult, setLastResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);

  const [exportOpen, setExportOpen] = useState(false);
  const [exportPickerOpen, setExportPickerOpen] = useState(false);
  const [exportSel, setExportSel] = useState<Set<string>>(new Set());
  const [exportConfirmed, setExportConfirmed] = useState(false);
  const exportWrapRef = useRef<HTMLDivElement>(null);

  // Dismiss the export picker on outside pointer-down or Escape. A fixed
  // backdrop can't be used here: .panel's backdrop-filter makes it the
  // containing block, trapping the backdrop inside the card.
  useEffect(() => {
    if (!exportOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (exportWrapRef.current && !exportWrapRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setExportOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [exportOpen]);
  const [pendingImport, setPendingImport] = useState<{
    manifest: TransferManifest;
    selected: Set<string>;
  } | null>(null);

  const toggleSet = (set: Set<string>, key: string) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  };

  const runImport = async (manifest: TransferManifest) => {
    setBusy(true);
    try {
      const res = await importManifest(manifest);
      setLastResult(res);
      toast(
        'success',
        `Imported: ${res.bookmarks} bookmarks, ${res.collections} collections, ${res.widgets} widgets`
      );
      void track('import_completed', {
        kind: manifest.kind,
        bookmarks: res.bookmarks,
        feature: 'import',
      });
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'import failed');
    } finally {
      setBusy(false);
    }
  };

  const pickManifest = async (file: File) => {
    try {
      const m = await readJsonFile(file);
      const cols = Array.isArray(m.collections) ? m.collections : [];
      if (cols.length > 0) {
        setPendingImport({
          manifest: m,
          selected: new Set(cols.map(colKey).filter(Boolean)),
        });
      } else {
        await runImport(m);
      }
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'import failed');
    }
  };

  const confirmImport = async () => {
    if (!pendingImport) return;
    const filtered = selectManifestCollections(pendingImport.manifest, pendingImport.selected);
    setPendingImport(null);
    await runImport(filtered);
  };

  const runExport = async () => {
    setBusy(true);
    try {
      await exportCollections([...exportSel]);
      toast('success', `${exportSel.size} collection(s) exported`);
      setExportOpen(false);
      setExportPickerOpen(false);
      setExportConfirmed(false);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'export failed');
    } finally {
      setBusy(false);
    }
  };

  const pickHtml = async (file: File) => {
    if (file.size > MAX_FILE_BYTES) {
      toast('error', 'file too large (max 25 MB)');
      return;
    }
    const text = await file.text();
    setHtmlFile(file);
    setHtmlPreview(parseNetscape(text));
  };

  const runHtmlImport = async () => {
    if (!htmlFile) return;
    setBusy(true);
    try {
      const res = await importBrowserHtml(await htmlFile.text());
      setLastResult(res);
      setHtmlPreview(null);
      setHtmlFile(null);
      toast('success', `Imported ${res.bookmarks} bookmarks into ${res.collections} collections`);
      void track('import_completed', {
        kind: 'browser_html',
        bookmarks: res.bookmarks,
        feature: 'import',
      });
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'import failed');
    } finally {
      setBusy(false);
    }
  };

  const importCols = pendingImport?.manifest.collections ?? [];

  return (
    <div className="mx-auto max-w-xl p-2">
      <div className="settings-section">
        <div className="settings-title">EXPORT</div>
        <label className="collection-setting-label">
          Export as
          <Select
            className="mt-2"
            value=""
            onChange={(v) => {
              if (v === 'workspace') void exportWorkspace();
              else if (v === 'collections') setExportPickerOpen(true);
            }}
            disabled={busy}
            aria-label="Export options"
            placeholder={
              <span className="flex items-center gap-2">
                <Download size={14} className="shrink-0 text-[var(--accent)]" />
                <span className="truncate">Choose what to export…</span>
              </span>
            }
            options={EXPORT_OPTIONS}
          />
        </label>
        {exportPickerOpen && (
          <div className="panel mt-3 p-4">
            <div className="mb-1 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Download size={18} className="text-[var(--accent)]" />
                <div className="text-[calc(13.5px_*_var(--font-scale,_1))] font-semibold">
                  Export collections
                </div>
              </div>
              <button
                type="button"
                className="btn ghost !min-h-6 !px-2"
                onClick={() => setExportPickerOpen(false)}
                aria-label="Close collection export"
              >
                <X size={13} />
              </button>
            </div>
            <p className="mb-3 text-[calc(11.5px_*_var(--font-scale,_1))] text-[var(--muted)]">
              Pick one or more collections — they are bundled into a single portable file.
            </p>
            <div className="relative" ref={exportWrapRef}>
              <button
                type="button"
                className="field flex w-full items-center justify-between gap-2 text-left"
                disabled={busy}
                onClick={() => setExportOpen((o) => !o)}
                aria-expanded={exportOpen}
                aria-haspopup="listbox"
              >
                <span className="flex min-w-0 items-center gap-2 truncate">
                  {exportSel.size > 0 ? (
                    <>
                      <span className="rounded-full bg-[var(--accent)]/15 px-2 py-0.5 text-[calc(10.5px_*_var(--font-scale,_1))] font-semibold text-[var(--accent)]">
                        {exportSel.size}
                      </span>
                      <span className="truncate">
                        {exportSel.size} collection{exportSel.size > 1 ? 's' : ''} selected
                      </span>
                    </>
                  ) : (
                    <span className="text-[var(--muted)]">Select collections to export</span>
                  )}
                </span>
                <ChevronDown
                  size={14}
                  className={`shrink-0 text-[var(--muted)] transition-transform ${exportOpen ? 'rotate-180' : ''}`}
                />
              </button>
              {exportOpen && (
                <div
                  role="listbox"
                  aria-multiselectable="true"
                  aria-label="Collections to export"
                  className={`mt-1.5 overflow-hidden p-1 ${dropdownMenuSurfaceClass}`}
                >
                  <div className="flex items-center justify-between border-b border-[var(--line)] px-3 py-1.5">
                    <span className="text-[calc(10.5px_*_var(--font-scale,_1))] font-semibold uppercase tracking-wider text-[var(--muted)]">
                      Collections
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        className="btn ghost !min-h-6 !px-2 !text-[calc(10.5px_*_var(--font-scale,_1))]"
                        onClick={() => {
                          setExportSel(new Set((collections ?? []).map((c) => c.id)));
                          setExportConfirmed(false);
                        }}
                      >
                        <CheckCheck size={11} /> All
                      </button>
                      <button
                        type="button"
                        className="btn ghost !min-h-6 !px-2 !text-[calc(10.5px_*_var(--font-scale,_1))]"
                        onClick={() => {
                          setExportSel(new Set());
                          setExportConfirmed(false);
                        }}
                      >
                        <X size={11} /> None
                      </button>
                    </div>
                  </div>
                  <div className="max-h-56 overflow-y-auto p-1">
                    {(collections ?? []).length === 0 && (
                      <div className="px-3 py-4 text-center text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
                        No collections yet — create one first.
                      </div>
                    )}
                    {(collections ?? []).map((c) => {
                      const checked = exportSel.has(c.id);
                      return (
                        <label
                          key={c.id}
                          role="option"
                          aria-selected={checked}
                          className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-[calc(12.5px_*_var(--font-scale,_1))] text-[var(--text)] transition-colors hover:bg-white/[0.06]"
                        >
                          <input
                            type="checkbox"
                            className="peer sr-only"
                            checked={checked}
                            onChange={() => {
                              setExportSel((s) => toggleSet(s, c.id));
                              setExportConfirmed(false);
                            }}
                          />
                          <span
                            className={`grid h-4 w-4 shrink-0 place-items-center rounded border transition-colors ${
                              checked
                                ? 'border-[var(--accent)] bg-[var(--accent)] text-[#0b0d10]'
                                : 'border-[var(--line)] bg-white/5'
                            }`}
                          >
                            {checked && <Check size={11} strokeWidth={3} />}
                          </span>
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ background: c.color ?? 'var(--accent)' }}
                          />
                          <span className="min-w-0 flex-1 truncate">{c.name}</span>
                          <span className="shrink-0 text-[calc(10.5px_*_var(--font-scale,_1))] text-[var(--muted)]">
                            {bookmarkCounts?.get(c.id) ?? 0}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between border-t border-[var(--line)] px-3 py-2">
                    <span className="text-[calc(10.5px_*_var(--font-scale,_1))] text-[var(--muted)]">
                      {exportSel.size} selected
                    </span>
                    <button
                      type="button"
                      className="btn primary !min-h-7 !px-3 !text-[calc(11px_*_var(--font-scale,_1))]"
                      onClick={() => {
                        setExportOpen(false);
                        setExportConfirmed(true);
                      }}
                    >
                      Done
                    </button>
                  </div>
                </div>
              )}
            </div>
            {exportConfirmed && exportSel.size > 0 && (
              <div className="mt-3 flex items-center justify-between gap-3 border-t border-[var(--line)] pt-3">
                <span className="text-[calc(11.5px_*_var(--font-scale,_1))] text-[var(--muted)]">
                  {exportSel.size} collection{exportSel.size > 1 ? 's' : ''} selected
                </span>
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy}
                  onClick={() => void runExport()}
                >
                  <Download size={14} /> Export
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="settings-section">
        <div className="settings-title">IMPORT</div>
        <label className="collection-setting-label">
          Import from
          <Select
            className="mt-2"
            value=""
            onChange={(v) => {
              if (v === 'json') fileRef.current?.click();
              else if (v === 'html') htmlRef.current?.click();
            }}
            aria-label="Import source"
            placeholder={
              <span className="flex items-center gap-2">
                <Upload size={14} className="shrink-0 text-[var(--accent)]" />
                <span className="truncate">Choose what to import…</span>
              </span>
            }
            options={IMPORT_OPTIONS}
          />
        </label>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void pickManifest(f);
            e.target.value = '';
          }}
        />
        <input
          ref={htmlRef}
          type="file"
          accept=".html,.htm,text/html"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void pickHtml(f);
            e.target.value = '';
          }}
        />
        <p className="settings-help mt-3">
          Transfer files merge with dedupe and never silently overwrite existing data.
        </p>
      </div>

      {pendingImport && (
        <div className="panel mt-4 p-4">
          <div className="mb-1 text-[calc(13px_*_var(--font-scale,_1))] font-semibold">
            Import collections
          </div>
          <p className="mb-3 text-[calc(11.5px_*_var(--font-scale,_1))] text-[var(--muted)]">
            This file contains {importCols.length} collection
            {importCols.length > 1 ? 's' : ''} — choose which to import.
          </p>
          <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
            {importCols.map((raw, i) => {
              const key = colKey(raw) || `idx-${i}`;
              const checked = pendingImport.selected.has(key);
              const color =
                typeof (raw as Record<string, unknown>).color === 'string'
                  ? ((raw as Record<string, unknown>).color as string)
                  : null;
              return (
                <label
                  key={key}
                  className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-[calc(12.5px_*_var(--font-scale,_1))] transition-colors hover:bg-white/5"
                >
                  <input
                    type="checkbox"
                    className="peer sr-only"
                    checked={checked}
                    onChange={() =>
                      setPendingImport((p) =>
                        p ? { ...p, selected: toggleSet(p.selected, key) } : p
                      )
                    }
                  />
                  <span
                    className={`grid h-4 w-4 shrink-0 place-items-center rounded border transition-colors ${
                      checked
                        ? 'border-[var(--accent)] bg-[var(--accent)] text-[#0b0d10]'
                        : 'border-[var(--line)] bg-white/5'
                    }`}
                  >
                    {checked && <Check size={11} strokeWidth={3} />}
                  </span>
                  {color && (
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ background: color }}
                    />
                  )}
                  <span className="min-w-0 flex-1 truncate">{colLabel(raw)}</span>
                </label>
              );
            })}
          </div>
          <div className="mt-3 flex gap-2">
            <button
              className="btn primary"
              disabled={busy || pendingImport.selected.size === 0}
              onClick={() => void confirmImport()}
            >
              Import {pendingImport.selected.size > 0 ? `(${pendingImport.selected.size})` : ''}
            </button>
            <button className="btn" onClick={() => setPendingImport(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {htmlPreview && (
        <div className="panel mt-4 p-4">
          <div className="mb-2 text-[calc(13px_*_var(--font-scale,_1))] font-semibold">
            Preview: {htmlPreview.bookmarks.length} bookmarks, {htmlPreview.folders.length} folders
          </div>
          <ul className="mb-3 max-h-40 overflow-y-auto text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
            {htmlPreview.bookmarks.slice(0, 30).map((b, i) => (
              <li key={i} className="truncate">
                {b.folderPath.join(' / ') || '(root)'} → {b.name}
              </li>
            ))}
            {htmlPreview.bookmarks.length > 30 && (
              <li>…and {htmlPreview.bookmarks.length - 30} more</li>
            )}
          </ul>
          {htmlPreview.errors.length > 0 && (
            <p className="mb-2 text-[calc(11px_*_var(--font-scale,_1))] text-amber-400">
              {htmlPreview.errors.length} item(s) skipped during parse.
            </p>
          )}
          <div className="flex gap-2">
            <button className="btn primary" disabled={busy} onClick={() => void runHtmlImport()}>
              Import
            </button>
            <button
              className="btn"
              onClick={() => {
                setHtmlPreview(null);
                setHtmlFile(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {lastResult && (
        <div className="panel mt-4 p-4 text-[calc(12.5px_*_var(--font-scale,_1))]">
          <div className="mb-1 font-semibold">Last import result</div>
          <div className="text-[var(--muted)]">
            {lastResult.bookmarks} bookmarks · {lastResult.collections} collections ·{' '}
            {lastResult.widgets} widgets · {lastResult.lists} lists · {lastResult.items} items ·{' '}
            {lastResult.themes} themes · {lastResult.skipped} skipped
          </div>
          {lastResult.errors.length > 0 && (
            <ul className="mt-2 list-inside list-disc text-[calc(11px_*_var(--font-scale,_1))] text-amber-400">
              {lastResult.errors.slice(0, 10).map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <button className="btn mt-5" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
