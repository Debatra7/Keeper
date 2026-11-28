import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import {
  createCheckpoint,
  deleteCheckpoint,
  fetchCheckpointSnapshot,
  getCheckpointSchedule,
  listCheckpoints,
  restoreCheckpoint,
  runDueCheckpoint,
  saveCheckpointSchedule,
  type CheckpointSchedule,
  type Snapshot,
} from '../service';
import { useAuth } from '../../auth/AuthProvider';
import { useToast } from '../../../shared/components/Toast';
import { useConfirm } from '../../../shared/components/ConfirmDialog';
import { Modal } from '../../../shared/components/Modal';
import { Select } from '../../../shared/components/Select';
import { ToggleRow } from '../../../shared/components/ToggleRow';
import { getLimits } from '../../entitlements/service';
import { timeAgo } from '../../../shared/utilities/core';
import { useFormatters } from '../../../shared/utilities/region';
import { Camera, Clock, Eye, History, RotateCcw, Copy, Trash2 } from 'lucide-react';
import {
  contextMenuDivider,
  contextMenuItem,
  useContextMenu,
} from '../../../shared/components/AppContextMenu';
import type { CheckpointMeta } from '../../../shared/types/domain';

// Checkpoints UI (spec §13): create, list, preview info, restore with
// pre-restore recovery point.

const CHECKPOINT_LIMIT = 10;

export function CheckpointsPanel({ onClose }: { onClose: () => void }) {
  const { mode } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const contextMenu = useContextMenu();
  const fmt = useFormatters();
  const [items, setItems] = useState<CheckpointMeta[]>([]);
  const [busy, setBusy] = useState(false);
  const [allowed, setAllowed] = useState(true);
  const [preview, setPreview] = useState<{ meta: CheckpointMeta; snap: Snapshot } | null>(null);
  const [previewBusy, setPreviewBusy] = useState<string | null>(null);
  const [schedule, setSchedule] = useState<CheckpointSchedule | null>(null);
  const [scheduleBusy, setScheduleBusy] = useState(false);

  const toggleSchedule = async (on: boolean) => {
    if (!schedule) return;
    setScheduleBusy(true);
    try {
      setSchedule(await saveCheckpointSchedule({ ...schedule, enabled: on }));
      toast('success', on ? 'Automatic checkpoints enabled' : 'Automatic checkpoints disabled');
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Could not save schedule');
    } finally {
      setScheduleBusy(false);
    }
  };

  const refresh = async () => setItems(await listCheckpoints());
  useEffect(() => {
    void refresh();
    void getCheckpointSchedule().then(setSchedule);
    void runDueCheckpoint().then((ran) => {
      if (ran) void refresh();
    });
    const t = setInterval(() => {
      void runDueCheckpoint().then((ran) => {
        if (ran) void refresh();
      });
    }, 60_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    void getLimits(mode !== 'authenticated').then((l) => setAllowed(l.checkpoints));
  }, [mode]);

  const create = async (type: 'manual' | 'automatic') => {
    setBusy(true);
    try {
      await createCheckpoint(type);
      await refresh();
      toast('success', 'Checkpoint created');
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'checkpoint failed');
    } finally {
      setBusy(false);
    }
  };

  const saveSchedule = async () => {
    if (!schedule) return;
    setScheduleBusy(true);
    try {
      setSchedule(await saveCheckpointSchedule(schedule));
      toast('success', schedule.enabled ? 'Checkpoint schedule saved' : 'Schedule disabled');
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Could not save schedule');
    } finally {
      setScheduleBusy(false);
    }
  };

  const restore = async (c: CheckpointMeta) => {
    const ok = await confirm({
      title: 'Restore checkpoint?',
      message: `Restore workspace to ${fmt.dateTime(c.createdAt)}?\n\nA pre-restore checkpoint will be created first.`,
      confirmLabel: 'Restore',
      tone: 'warning',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await restoreCheckpoint(c.id);
      await refresh();
      toast('success', 'Restore queued — sync will apply it');
      onClose();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'restore failed');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (c: CheckpointMeta) => {
    const ok = await confirm({
      title: 'Delete checkpoint?',
      message: `Delete the ${c.type.replace('_', ' ')} checkpoint from ${fmt.dateTime(c.createdAt)}? This cannot be undone.`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await deleteCheckpoint(c.id);
      await refresh();
      toast('success', 'Checkpoint deleted');
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'delete failed');
    } finally {
      setBusy(false);
    }
  };

  const openPreview = async (c: CheckpointMeta) => {
    setPreviewBusy(c.id);
    try {
      const snap = await fetchCheckpointSnapshot(c.id);
      setPreview({ meta: c, snap });
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Could not load checkpoint');
    } finally {
      setPreviewBusy(null);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast('success', 'Copied');
    } catch {
      toast('warning', 'Could not copy to clipboard');
    }
  };

  const openCheckpointMenu = (event: MouseEvent, checkpoint: CheckpointMeta) => {
    event.preventDefault();
    event.stopPropagation();
    contextMenu.open({
      x: event.clientX,
      y: event.clientY,
      title: `${checkpoint.type.replace('_', ' ')} checkpoint`,
      items: [
        contextMenuItem('preview', 'Preview contents', () => void openPreview(checkpoint), {
          icon: Eye,
          disabled: previewBusy === checkpoint.id,
        }),
        contextMenuItem('restore', 'Restore checkpoint', () => void restore(checkpoint), {
          icon: RotateCcw,
          disabled: busy,
        }),
        contextMenuItem('copy-time', 'Copy timestamp', () => void copy(checkpoint.createdAt), {
          icon: Copy,
        }),
        contextMenuItem('copy-version', 'Copy version', () => void copy(`v${checkpoint.version}`), {
          icon: Copy,
        }),
        contextMenuDivider,
        contextMenuItem('delete', 'Delete checkpoint', () => void remove(checkpoint), {
          icon: Trash2,
          danger: true,
          disabled: busy,
        }),
      ],
    });
  };

  if (mode !== 'authenticated') {
    return (
      <div className="mx-auto max-w-xl p-6 text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
        Checkpoints require an account — they are stored in the cloud.
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl p-2">
      <div className="mb-5 flex items-center gap-2">
        <button
          className="btn primary"
          disabled={busy || !allowed || items.length >= CHECKPOINT_LIMIT}
          onClick={() => void create('manual')}
        >
          <Camera size={14} /> Create checkpoint now
        </button>
        <span className="text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
          {items.length}/{CHECKPOINT_LIMIT}
        </span>
        {!allowed && (
          <span className="text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
            Checkpoints are disabled for your plan.
          </span>
        )}
        {allowed && items.length >= CHECKPOINT_LIMIT && (
          <span className="text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
            Limit reached — delete one to create another.
          </span>
        )}
      </div>

      {schedule && (
        <div className="panel mb-5 p-3.5">
          <ToggleRow
            icon={Clock}
            title="Automatic checkpoints"
            tone="success"
            checked={schedule.enabled}
            disabled={scheduleBusy}
            description={
              schedule.enabled
                ? schedule.nextRunAt
                  ? `Next checkpoint ${fmt.dateTime(schedule.nextRunAt)}.`
                  : 'Runs while the app is open.'
                : 'Off — checkpoints are only created manually.'
            }
            onChange={(v) => void toggleSchedule(v)}
          />

          {schedule.enabled && (
            <>
              <div className="grid gap-x-3 sm:grid-cols-2">
                <label className="collection-setting-label">
                  Frequency
                  <Select
                    className="mt-2"
                    value={schedule.frequency}
                    onChange={(v) =>
                      setSchedule({ ...schedule, frequency: v as CheckpointSchedule['frequency'] })
                    }
                    aria-label="Checkpoint frequency"
                    options={[
                      { value: 'daily', label: 'Daily' },
                      { value: 'weekly', label: 'Weekly' },
                      { value: 'custom', label: 'Custom interval' },
                    ]}
                  />
                </label>
                {schedule.frequency !== 'custom' ? (
                  <label className="collection-setting-label">
                    Time
                    <input
                      type="time"
                      className="field settings-input"
                      value={schedule.time}
                      onChange={(e) => setSchedule({ ...schedule, time: e.target.value })}
                    />
                  </label>
                ) : (
                  <label className="collection-setting-label">
                    Every (hours)
                    <input
                      type="number"
                      min={1}
                      max={720}
                      className="field settings-input"
                      value={schedule.intervalHours}
                      onChange={(e) =>
                        setSchedule({ ...schedule, intervalHours: Number(e.target.value) || 24 })
                      }
                    />
                  </label>
                )}
              </div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
                  {schedule.nextRunAt
                    ? `Next run ${fmt.dateTime(schedule.nextRunAt)}`
                    : 'Save to schedule the first run.'}
                </span>
                <button
                  className="btn !min-h-8 !px-3 !text-[calc(12px_*_var(--font-scale,_1))]"
                  disabled={scheduleBusy}
                  onClick={() => void saveSchedule()}
                >
                  Save schedule
                </button>
              </div>
              <p className="mt-2 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
                Runs while the app is open. When the {CHECKPOINT_LIMIT}-checkpoint limit is full,
                the oldest checkpoint is removed automatically.
              </p>
            </>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2">
        {items.map((c) => (
          <div
            key={c.id}
            className="panel flex items-center gap-3 px-4 py-3"
            onContextMenu={(event) => openCheckpointMenu(event, c)}
          >
            <History size={16} className="shrink-0 text-[var(--accent)]" />
            <div className="min-w-0 flex-1">
              <div className="text-[calc(13px_*_var(--font-scale,_1))] font-medium capitalize">
                {c.type.replace('_', ' ')} checkpoint
                {c.type === 'pre_restore' && (
                  <span className="ml-2 text-[calc(10px_*_var(--font-scale,_1))] text-[var(--muted)]">
                    (recovery point)
                  </span>
                )}
              </div>
              <div className="text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
                {fmt.dateTime(c.createdAt)} · {timeAgo(c.createdAt)} · v{c.version}
              </div>
            </div>
            <button
              className="btn !min-h-8 !px-2.5 !text-[calc(12px_*_var(--font-scale,_1))]"
              disabled={previewBusy === c.id}
              onClick={() => void openPreview(c)}
            >
              <Eye size={13} /> Preview
            </button>
            <button
              className="btn !min-h-8 !px-2.5 !text-[calc(12px_*_var(--font-scale,_1))]"
              disabled={busy}
              onClick={() => void restore(c)}
            >
              <RotateCcw size={13} /> Restore
            </button>
            <button
              className="btn danger !min-h-8 !px-2.5 !text-[calc(12px_*_var(--font-scale,_1))]"
              disabled={busy}
              onClick={() => void remove(c)}
              aria-label="Delete checkpoint"
            >
              <Trash2 size={13} />
            </button>
          </div>
        ))}
        {items.length === 0 && (
          <p className="rounded-xl border border-dashed border-[var(--line)] p-8 text-center text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
            No checkpoints yet.
          </p>
        )}
      </div>
      <p className="mt-4 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
        Checkpoints are immutable snapshots. Restore replays the snapshot through sync and keeps a
        pre-restore recovery point — nothing is silently destroyed.
      </p>
      <button className="btn mt-4" onClick={onClose}>
        Close
      </button>

      <Modal
        open={preview !== null}
        onClose={() => setPreview(null)}
        title={
          preview
            ? `${preview.meta.type.replace('_', ' ')} checkpoint — ${fmt.dateTime(preview.meta.createdAt)}`
            : 'Checkpoint preview'
        }
        wide
      >
        {preview && <CheckpointPreview snap={preview.snap} />}
      </Modal>
    </div>
  );
}

const PREVIEW_LIMIT = 8;

function PreviewSection({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children?: ReactNode;
}) {
  if (count === 0) return null;
  return (
    <div className="mb-4">
      <div className="label-text mb-1.5">
        {title} · {count}
      </div>
      {children}
    </div>
  );
}

function PreviewRow({ primary, secondary }: { primary: string; secondary?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 rounded-lg px-2.5 py-1.5 text-[calc(12px_*_var(--font-scale,_1))] hover:bg-white/5">
      <span className="min-w-0 truncate font-medium">{primary}</span>
      {secondary && (
        <span className="shrink-0 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
          {secondary}
        </span>
      )}
    </div>
  );
}

function CheckpointPreview({ snap }: { snap: Snapshot }) {
  const collections = snap.collections ?? [];
  const bookmarks = snap.bookmarks ?? [];
  const widgets = snap.widgets ?? [];
  const lists = snap.lists ?? [];
  const listItems = snap.list_items ?? [];
  const themes = snap.themes ?? [];
  const memberships = snap.memberships ?? [];

  const empty =
    collections.length + bookmarks.length + widgets.length + lists.length + themes.length === 0;

  if (empty) {
    return (
      <p className="text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
        This checkpoint contains no data.
      </p>
    );
  }

  return (
    <div className="flex flex-col">
      <PreviewSection title="Collections" count={collections.length}>
        {collections.slice(0, PREVIEW_LIMIT).map((c) => (
          <PreviewRow key={c.id} primary={String(c.name ?? 'Untitled')} />
        ))}
        {collections.length > PREVIEW_LIMIT && (
          <p className="px-2.5 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
            +{collections.length - PREVIEW_LIMIT} more
          </p>
        )}
      </PreviewSection>

      <PreviewSection title="Bookmarks" count={bookmarks.length}>
        {bookmarks.slice(0, PREVIEW_LIMIT).map((b) => (
          <PreviewRow
            key={b.id}
            primary={String(b.name ?? b.url ?? 'Untitled')}
            secondary={b.url ? String(b.url) : undefined}
          />
        ))}
        {bookmarks.length > PREVIEW_LIMIT && (
          <p className="px-2.5 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
            +{bookmarks.length - PREVIEW_LIMIT} more
          </p>
        )}
      </PreviewSection>

      <PreviewSection title="Collection memberships" count={memberships.length} />

      <PreviewSection title="Widgets" count={widgets.length}>
        {widgets.slice(0, PREVIEW_LIMIT).map((w) => (
          <PreviewRow key={w.id} primary={String(w.widget_type ?? w.widgetType ?? 'widget')} />
        ))}
        {widgets.length > PREVIEW_LIMIT && (
          <p className="px-2.5 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
            +{widgets.length - PREVIEW_LIMIT} more
          </p>
        )}
      </PreviewSection>

      <PreviewSection title="Lists" count={lists.length}>
        {lists.slice(0, PREVIEW_LIMIT).map((l) => (
          <PreviewRow key={l.id} primary={String(l.name ?? 'Untitled list')} />
        ))}
        {lists.length > PREVIEW_LIMIT && (
          <p className="px-2.5 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
            +{lists.length - PREVIEW_LIMIT} more
          </p>
        )}
      </PreviewSection>

      <PreviewSection title="List items" count={listItems.length} />

      <PreviewSection title="Themes" count={themes.length}>
        {themes.slice(0, PREVIEW_LIMIT).map((t) => (
          <PreviewRow key={t.id} primary={String(t.name ?? 'Untitled theme')} />
        ))}
        {themes.length > PREVIEW_LIMIT && (
          <p className="px-2.5 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
            +{themes.length - PREVIEW_LIMIT} more
          </p>
        )}
      </PreviewSection>
    </div>
  );
}
