import { useState } from 'react';
import { useAuth } from '../../auth/AuthProvider';
import { useDisplayEmail } from '../../auth/hooks/useDisplayEmail';
import { Modal } from '../../../shared/components/Modal';

// Merge preview + consent (spec §3). Nothing is uploaded before the user chooses.
export function MergeDialog() {
  const { pendingMerge, completeMerge, cancelMerge } = useAuth();
  const email = useDisplayEmail();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<'replace' | 'discard' | null>(null);
  if (!pendingMerge) return null;
  const p = pendingMerge.preview;

  const choose = async (m: 'merge' | 'replace' | 'discard') => {
    setBusy(true);
    try {
      await completeMerge(m);
    } finally {
      setBusy(false);
    }
  };

  const parts: string[] = [];
  if (p.bookmarks.import + p.bookmarks.duplicates > 0) {
    parts.push(
      p.bookmarks.duplicates > 0
        ? `${p.bookmarks.import} new bookmark${p.bookmarks.import === 1 ? '' : 's'} (${p.bookmarks.duplicates} already on your account)`
        : `${p.bookmarks.import} bookmark${p.bookmarks.import === 1 ? '' : 's'}`
    );
  }
  if (p.categories.import + p.categories.duplicates > 0) {
    parts.push(
      p.categories.duplicates > 0
        ? `${p.categories.import} new category${p.categories.import === 1 ? '' : 's'} (${p.categories.duplicates} already on your account)`
        : `${p.categories.import} category${p.categories.import === 1 ? '' : 's'}`
    );
  }
  const extras: string[] = [];
  if (p.widgets > 0) extras.push(`${p.widgets} widget${p.widgets === 1 ? '' : 's'}`);
  if (p.lists > 0) extras.push(`${p.lists} list${p.lists === 1 ? '' : 's'}`);
  if (p.themes > 0) extras.push(`${p.themes} theme${p.themes === 1 ? '' : 's'}`);
  if (extras.length > 0) parts.push(extras.join(', '));

  if (confirming) {
    const isReplace = confirming === 'replace';
    return (
      <Modal open onClose={() => setConfirming(null)} title="Are you sure?">
        <p className="mb-5 text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
          {isReplace
            ? 'Everything currently saved to your account will be replaced by what is on this device. This cannot be undone.'
            : "Everything saved in this browser will be deleted, and you'll only keep what's on your account. This cannot be undone."}
        </p>
        <div className="flex flex-col gap-2">
          <button
            className="btn danger justify-start whitespace-normal"
            disabled={busy}
            onClick={() => void choose(confirming)}
          >
            {isReplace ? 'Yes, overwrite my account' : 'Yes, discard local data'}
          </button>
          <button
            className="btn ghost justify-start"
            disabled={busy}
            onClick={() => setConfirming(null)}
          >
            Go back
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open onClose={cancelMerge} title="Sync your workspace data" wide>
      <p className="mb-4 text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
        You signed in as <strong className="text-[var(--text)]">{email ?? 'your account'}</strong>.{' '}
        Merging will safely combine the bookmarks, categories, and settings from this device
        with your account — nothing you already have will be lost or duplicated.
      </p>

      {parts.length > 0 ? (
        <div className="mb-5 rounded-lg border border-[var(--line)] bg-[var(--surface-soft)] p-4">
          <div className="mb-1.5 text-[calc(12px_*_var(--font-scale,_1))] font-semibold text-[var(--text)]">
            On this device:
          </div>
          <ul className="list-disc space-y-0.5 pl-5 text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
            {parts.map((part, i) => (
              <li key={i}>{part}</li>
            ))}
          </ul>
          {(p.bookmarks.duplicates > 0 || p.categories.duplicates > 0) && (
            <p className="mt-2 text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
              Anything you already have on your account won't be saved twice.
            </p>
          )}
        </div>
      ) : (
        <p className="mb-5 text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
          Your local workspace is empty — just keep using your account.
        </p>
      )}

      <div className="flex flex-col gap-2">
        <button
          className="btn primary relative justify-center whitespace-normal pr-24"
          disabled={busy}
          onClick={() => void choose('merge')}
        >
          <span className="text-center">Merge with my account</span>
          <span className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full border border-black/40 bg-black/10 px-2 py-0.5 text-[calc(10px_*_var(--font-scale,_1))] font-bold uppercase tracking-wide text-black">
            recommended
          </span>
        </button>
        <button
          className="btn justify-start whitespace-normal"
          disabled={busy}
          onClick={() => setConfirming('replace')}
        >
          Overwrite account with local data
        </button>
        <button
          className="btn danger justify-start whitespace-normal"
          disabled={busy}
          onClick={() => setConfirming('discard')}
        >
          Discard local data and use account
        </button>
        <button
          className="btn ghost justify-start text-[calc(12px_*_var(--font-scale,_1))]"
          disabled={busy}
          onClick={cancelMerge}
        >
          Not now
        </button>
      </div>
    </Modal>
  );
}
