import { useEffect, useState, type MouseEvent } from 'react';
import { createCheckpoint, listCheckpoints, restoreCheckpoint } from '../service';
import { useAuth } from '../../auth/AuthProvider';
import { useToast } from '../../../shared/components/Toast';
import { useConfirm } from '../../../shared/components/ConfirmDialog';
import { getLimits } from '../../entitlements/service';
import { timeAgo } from '../../../shared/utilities/core';
import { Camera, History, RotateCcw, Copy } from 'lucide-react';
import {
  contextMenuDivider,
  contextMenuItem,
  useContextMenu,
} from '../../../shared/components/AppContextMenu';
import type { CheckpointMeta } from '../../../shared/types/domain';

// Checkpoints UI (spec §13): create, list, preview info, restore with
// pre-restore recovery point.

export function CheckpointsPanel({ onClose }: { onClose: () => void }) {
  const { mode } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const contextMenu = useContextMenu();
  const [items, setItems] = useState<CheckpointMeta[]>([]);
  const [busy, setBusy] = useState(false);
  const [allowed, setAllowed] = useState(true);

  const refresh = async () => setItems(await listCheckpoints());
  useEffect(() => {
    void refresh();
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

  const restore = async (c: CheckpointMeta) => {
    const ok = await confirm({
      title: 'Restore checkpoint?',
      message: `Restore workspace to ${new Date(c.createdAt).toLocaleString()}?\n\nA pre-restore checkpoint will be created first.`,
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
        contextMenuItem('restore', 'Restore checkpoint', () => void restore(checkpoint), {
          icon: RotateCcw,
          disabled: busy,
        }),
        contextMenuItem('copy-time', 'Copy timestamp', () => void copy(checkpoint.createdAt), {
          icon: Copy,
        }),
        contextMenuDivider,
        contextMenuItem('copy-version', 'Copy version', () => void copy(`v${checkpoint.version}`), {
          icon: Copy,
        }),
      ],
    });
  };

  if (mode !== 'authenticated') {
    return (
      <div className="mx-auto max-w-xl p-6 text-[13px] text-[var(--muted)]">
        Checkpoints require an account — they are stored in the cloud.
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl p-2">
      <div className="mb-5 flex items-center gap-2">
        <button
          className="btn primary"
          disabled={busy || !allowed}
          onClick={() => void create('manual')}
        >
          <Camera size={14} /> Create checkpoint now
        </button>
        {!allowed && (
          <span className="text-[12px] text-[var(--muted)]">
            Checkpoints are disabled for your plan.
          </span>
        )}
      </div>
      <div className="flex flex-col gap-2">
        {items.map((c) => (
          <div
            key={c.id}
            className="panel flex items-center gap-3 px-4 py-3"
            onContextMenu={(event) => openCheckpointMenu(event, c)}
          >
            <History size={16} className="shrink-0 text-[var(--accent)]" />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium capitalize">
                {c.type.replace('_', ' ')} checkpoint
                {c.type === 'pre_restore' && (
                  <span className="ml-2 text-[10px] text-[var(--muted)]">(recovery point)</span>
                )}
              </div>
              <div className="text-[11px] text-[var(--muted)]">
                {new Date(c.createdAt).toLocaleString()} · {timeAgo(c.createdAt)} · v{c.version}
              </div>
            </div>
            <button
              className="btn !min-h-8 !px-2.5 !text-[12px]"
              disabled={busy}
              onClick={() => void restore(c)}
            >
              <RotateCcw size={13} /> Restore
            </button>
          </div>
        ))}
        {items.length === 0 && (
          <p className="rounded-xl border border-dashed border-[var(--line)] p-8 text-center text-[13px] text-[var(--muted)]">
            No checkpoints yet.
          </p>
        )}
      </div>
      <p className="mt-4 text-[11px] text-[var(--muted)]">
        Checkpoints are immutable snapshots. Restore replays the snapshot through sync and keeps a
        pre-restore recovery point — nothing is silently destroyed.
      </p>
      <button className="btn mt-4" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
