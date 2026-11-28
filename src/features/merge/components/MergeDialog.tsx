import { useState } from 'react';
import { useAuth } from '../../auth/AuthProvider';
import { useDisplayEmail } from '../../auth/hooks/useDisplayEmail';
import { Modal } from '../../../shared/components/Modal';

// Merge preview + consent (spec §3). Nothing is uploaded before the user chooses.
export function MergeDialog() {
  const { pendingMerge, completeMerge, cancelMerge } = useAuth();
  const email = useDisplayEmail();
  const [busy, setBusy] = useState(false);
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

  return (
    <Modal open onClose={cancelMerge} title="Merge your local workspace?" wide>
      <p className="mb-4 text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
        You signed in as <strong className="text-[var(--text)]">{email ?? 'your account'}</strong>.{' '}
        You have a local anonymous workspace — choose how to combine it with your account. Nothing
        has been uploaded yet.
      </p>

      <div className="mb-5 grid grid-cols-2 gap-2 text-[calc(12px_*_var(--font-scale,_1))] sm:grid-cols-3">
        <Stat
          label="Bookmarks"
          value={`${p.bookmarks.import} new · ${p.bookmarks.duplicates} dup`}
        />
        <Stat
          label="Collections"
          value={`${p.collections.import} new · ${p.collections.duplicates} dup`}
        />
        <Stat label="Widgets" value={String(p.widgets)} />
        <Stat label="Lists" value={String(p.lists)} />
        <Stat label="Themes" value={String(p.themes)} />
      </div>

      <p className="mb-4 text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
        Duplicates are matched by URL (bookmarks) and name (collections); matching items reuse the
        account copy and only their collection placement is merged.
      </p>

      <div className="flex flex-col gap-2">
        <button
          className="btn primary justify-start"
          disabled={busy}
          onClick={() => void choose('merge')}
        >
          Merge — keep both, skip duplicates
        </button>
        <button
          className="btn justify-start"
          disabled={busy}
          onClick={() => void choose('replace')}
        >
          Replace account data with my local workspace
        </button>
        <button
          className="btn danger justify-start"
          disabled={busy}
          onClick={() => void choose('discard')}
        >
          Discard local workspace, keep account data
        </button>
        <button
          className="btn ghost justify-start text-[calc(12px_*_var(--font-scale,_1))]"
          disabled={busy}
          onClick={cancelMerge}
        >
          Decide later
        </button>
      </div>
    </Modal>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-[var(--line)] bg-[var(--surface-soft)] p-2.5">
      <div className="text-[calc(10px_*_var(--font-scale,_1))] uppercase tracking-wide text-[var(--muted)]">
        {label}
      </div>
      <div className="mt-0.5 text-[calc(13px_*_var(--font-scale,_1))] font-semibold">{value}</div>
    </div>
  );
}
