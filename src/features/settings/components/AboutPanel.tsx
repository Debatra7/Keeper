import { BookOpen } from 'lucide-react';
import { APP_VERSION } from '../../../shared/constants/config';

export function AboutPanel({ onOpenGuide }: { onOpenGuide?: () => void }) {
  return (
    <div>
      <div className="settings-section flex items-center gap-4">
        <div
          aria-hidden
          className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl text-xl font-bold text-[var(--bg)]"
          style={{ background: 'var(--accent)' }}
        >
          K
        </div>
        <div className="min-w-0">
          <div className="text-[calc(18px_*_var(--font-scale,_1))] font-bold leading-tight text-[var(--text)]">
            Keeper
          </div>
          <div className="text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
            Your favorite places, all in one spot.
          </div>
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-title">APP</div>
        <dl className="flex flex-col gap-2.5 text-[calc(13px_*_var(--font-scale,_1))]">
          <div className="flex items-center justify-between gap-4">
            <dt className="text-[var(--muted)]">Version</dt>
            <dd className="font-semibold tabular-nums text-[var(--text)]">{APP_VERSION}</dd>
          </div>
          <div className="flex items-center justify-between gap-4">
            <dt className="text-[var(--muted)]">Storage</dt>
            <dd className="text-[var(--text)]">Local-first · syncs when signed in</dd>
          </div>
          <div className="flex items-center justify-between gap-4">
            <dt className="text-[var(--muted)]">Works offline</dt>
            <dd className="text-[var(--text)]">Yes — changes queue and sync later</dd>
          </div>
        </dl>
      </div>

      {onOpenGuide && (
        <div className="settings-section">
          <button
            type="button"
            onClick={onOpenGuide}
            className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg border-0 bg-transparent px-2 py-2 text-left transition-colors hover:bg-[var(--surface-soft)]"
          >
            <span className="flex items-center gap-2.5">
              <BookOpen size={15} className="text-[var(--muted)]" />
              <span className="text-[calc(13px_*_var(--font-scale,_1))] font-medium text-[var(--text)]">
                User guide
              </span>
            </span>
            <span className="text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
              A tour of every feature
            </span>
          </button>
        </div>
      )}

      <p className="mt-4 border-t border-[var(--line)] px-2 pt-4 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]/70">
        © {new Date().getFullYear()} Debatra. Keeper — all rights reserved.
      </p>
    </div>
  );
}
