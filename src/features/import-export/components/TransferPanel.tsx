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
import { track } from '../../analytics/service';
import { Upload, Download, FileUp, ChevronDown } from 'lucide-react';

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

export function TransferPanel({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const collections = useLiveQuery(
    () => db.collections.filter((c) => !c.deletedAt).sortBy('name'),
    []
  );
  const fileRef = useRef<HTMLInputElement>(null);
  const htmlRef = useRef<HTMLInputElement>(null);
  const [htmlPreview, setHtmlPreview] = useState<ReturnType<typeof parseNetscape> | null>(null);
  const [htmlFile, setHtmlFile] = useState<File | null>(null);
  const [lastResult, setLastResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);

  const [exportOpen, setExportOpen] = useState(false);
  const [exportSel, setExportSel] = useState<Set<string>>(new Set());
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
      void track('import_completed', { kind: manifest.kind, bookmarks: res.bookmarks });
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
      void track('import_completed', { kind: 'browser_html', bookmarks: res.bookmarks });
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'import failed');
    } finally {
      setBusy(false);
    }
  };

  const importCols = pendingImport?.manifest.collections ?? [];

  return (
    <div className="mx-auto max-w-xl p-2">
      <div className="grid gap-3">
        <button
          className="panel flex items-center gap-3 p-4 text-left transition hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)]"
          onClick={() => void exportWorkspace()}
        >
          <Download size={18} className="text-[var(--accent)]" />
          <div>
            <div className="text-[13.5px] font-semibold">Export workspace</div>
            <div className="text-[11.5px] text-[var(--muted)]">
              Full portable backup (collections, bookmarks, widgets, lists, themes)
            </div>
          </div>
        </button>

        <div className="panel p-4">
          <div className="mb-1 flex items-center gap-3">
            <FileUp size={18} className="text-[var(--accent)]" />
            <div className="text-[13.5px] font-semibold">Export collections</div>
          </div>
          <p className="mb-3 text-[11.5px] text-[var(--muted)]">
            Pick one or more collections — they are bundled into a single portable file.
          </p>
          <div className="relative" ref={exportWrapRef}>
            <button
              type="button"
              className="btn flex w-full items-center justify-between gap-2"
              disabled={busy}
              onClick={() => setExportOpen((o) => !o)}
              aria-expanded={exportOpen}
            >
              <span className="truncate">
                {exportSel.size > 0
                  ? `${exportSel.size} collection${exportSel.size > 1 ? 's' : ''} selected`
                  : 'Select collections'}
              </span>
              <ChevronDown
                size={14}
                className={`shrink-0 transition-transform ${exportOpen ? 'rotate-180' : ''}`}
              />
            </button>
            {exportOpen && (
              <div className="absolute left-0 right-0 z-20 mt-1 max-h-56 overflow-y-auto rounded-lg border border-[var(--line)] bg-[var(--surface)] p-1 shadow-xl">
                {(collections ?? []).length === 0 && (
                  <div className="px-2 py-1.5 text-[12px] text-[var(--muted)]">
                    No collections yet
                  </div>
                )}
                {(collections ?? []).map((c) => (
                  <label
                    key={c.id}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px] hover:bg-white/5"
                  >
                    <input
                      type="checkbox"
                      checked={exportSel.has(c.id)}
                      onChange={() => setExportSel((s) => toggleSet(s, c.id))}
                    />
                    <span className="truncate">{c.name}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            className="btn primary mt-3"
            disabled={busy || exportSel.size === 0}
            onClick={() => void runExport()}
          >
            <Download size={14} /> Export
          </button>
        </div>

        <button
          className="panel flex items-center gap-3 p-4 text-left transition hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)]"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
        >
          <Upload size={18} className="text-[var(--accent)]" />
          <div>
            <div className="text-[13.5px] font-semibold">
              Import workspace / collection / theme file
            </div>
            <div className="text-[11.5px] text-[var(--muted)]">
              JSON transfer file — merges with dedupe, never silently overwrites
            </div>
          </div>
        </button>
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

        <button
          className="panel flex items-center gap-3 p-4 text-left transition hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)]"
          onClick={() => htmlRef.current?.click()}
        >
          <FileUp size={18} className="text-[var(--accent)]" />
          <div>
            <div className="text-[13.5px] font-semibold">Import browser bookmarks</div>
            <div className="text-[11.5px] text-[var(--muted)]">
              Netscape HTML export from Chrome, Firefox, Edge, Safari…
            </div>
          </div>
        </button>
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
      </div>

      {pendingImport && (
        <div className="panel mt-4 p-4">
          <div className="mb-1 text-[13px] font-semibold">Import collections</div>
          <p className="mb-3 text-[11.5px] text-[var(--muted)]">
            This file contains {importCols.length} collection
            {importCols.length > 1 ? 's' : ''} — choose which to import.
          </p>
          <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
            {importCols.map((raw, i) => {
              const key = colKey(raw) || `idx-${i}`;
              const checked = pendingImport.selected.has(key);
              return (
                <label
                  key={key}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px] hover:bg-white/5"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setPendingImport((p) =>
                        p ? { ...p, selected: toggleSet(p.selected, key) } : p
                      )
                    }
                  />
                  <span className="truncate">{colLabel(raw)}</span>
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
          <div className="mb-2 text-[13px] font-semibold">
            Preview: {htmlPreview.bookmarks.length} bookmarks, {htmlPreview.folders.length} folders
          </div>
          <ul className="mb-3 max-h-40 overflow-y-auto text-[12px] text-[var(--muted)]">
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
            <p className="mb-2 text-[11px] text-amber-400">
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
        <div className="panel mt-4 p-4 text-[12.5px]">
          <div className="mb-1 font-semibold">Last import result</div>
          <div className="text-[var(--muted)]">
            {lastResult.bookmarks} bookmarks · {lastResult.collections} collections ·{' '}
            {lastResult.widgets} widgets · {lastResult.lists} lists · {lastResult.items} items ·{' '}
            {lastResult.themes} themes · {lastResult.skipped} skipped
          </div>
          {lastResult.errors.length > 0 && (
            <ul className="mt-2 list-inside list-disc text-[11px] text-amber-400">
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
