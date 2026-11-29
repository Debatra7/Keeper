import { useCallback, useEffect, useState, type MouseEvent } from 'react';
import { listActivity, deleteActivityEvent, clearActivity, type ActivityEvent } from '../service';
import { errorMessage, timeAgo } from '../../../shared/utilities/core';
import { useAuth } from '../../auth/AuthProvider';
import { History, Copy, Trash2 } from 'lucide-react';
import { useToast } from '../../../shared/components/Toast';
import { useConfirm } from '../../../shared/components/ConfirmDialog';
import { AuthRequired } from '../../../shared/components/AuthRequired';
import {
  contextMenuDivider,
  contextMenuItem,
  useContextMenu,
} from '../../../shared/components/AppContextMenu';

// Activity history (spec §15): user-visible events only. Entries older than
// the retention window are purged automatically; users can delete manually.
export function ActivityPanel({ onClose }: { onClose: () => void }) {
  const { mode } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const contextMenu = useContextMenu();
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [clearing, setClearing] = useState(false);

  const reload = useCallback(async () => {
    setEvents(await listActivity());
  }, []);

  useEffect(() => {
    if (mode === 'authenticated') void reload();
  }, [mode, reload]);

  const copy = async (text: string, message: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast('success', message);
    } catch {
      toast('warning', 'Could not copy to clipboard');
    }
  };

  const openEventMenu = (event: MouseEvent, item: ActivityEvent) => {
    event.preventDefault();
    event.stopPropagation();
    contextMenu.open({
      x: event.clientX,
      y: event.clientY,
      title: item.summary.slice(0, 80),
      items: [
        contextMenuItem(
          'copy-summary',
          'Copy summary',
          () => void copy(item.summary, 'Summary copied'),
          {
            icon: Copy,
          }
        ),
        contextMenuDivider,
        contextMenuItem(
          'copy-time',
          'Copy timestamp',
          () => void copy(item.createdAt, 'Timestamp copied'),
          {
            icon: Copy,
          }
        ),
        contextMenuDivider,
        contextMenuItem('delete', 'Delete entry', () => void deleteEvent(item), {
          icon: Trash2,
          danger: true,
        }),
      ],
    });
  };

  const deleteEvent = async (item: ActivityEvent) => {
    try {
      await deleteActivityEvent(item.id);
      setEvents((prev) => prev.filter((e) => e.id !== item.id));
      toast('success', 'Activity entry deleted');
    } catch (e) {
      toast('error', errorMessage(e, 'Could not delete entry'));
    }
  };

  const clearAll = async () => {
    const ok = await confirm({
      title: 'Clear activity history?',
      message: `This permanently deletes all ${events.length} activity ${events.length === 1 ? 'entry' : 'entries'}. Entries older than 7 days are removed automatically.`,
      confirmLabel: 'Clear history',
      cancelLabel: 'Cancel',
      tone: 'danger',
    });
    if (!ok) return;
    setClearing(true);
    try {
      const n = await clearActivity();
      setEvents([]);
      toast('success', `Cleared ${n} activity ${n === 1 ? 'entry' : 'entries'}`);
    } catch (e) {
      toast('error', errorMessage(e, 'Could not clear history'));
    } finally {
      setClearing(false);
    }
  };

  if (mode !== 'authenticated') {
    return <AuthRequired message="Activity history requires an account." />;
  }
  return (
    <div className="mx-auto max-w-xl p-2">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
          History is kept for 7 days, then deleted automatically.
        </p>
        {events.length > 0 && (
          <button
            type="button"
            className="btn danger !min-h-7 shrink-0 !px-2.5 !text-[calc(11px_*_var(--font-scale,_1))]"
            disabled={clearing}
            onClick={() => void clearAll()}
          >
            <Trash2 size={12} /> {clearing ? 'Clearing…' : 'Clear history'}
          </button>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        {events.map((e) => (
          <div
            key={e.id}
            className="panel flex items-center gap-3 px-4 py-2.5 text-[calc(12.5px_*_var(--font-scale,_1))]"
            onContextMenu={(event) => openEventMenu(event, e)}
          >
            <History size={14} className="shrink-0 text-[var(--accent)]" />
            <span className="min-w-0 flex-1 truncate">{e.summary}</span>
            <span className="shrink-0 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
              {timeAgo(e.createdAt)}
            </span>
          </div>
        ))}
        {events.length === 0 && (
          <p className="rounded-xl border border-dashed border-[var(--line)] p-8 text-center text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
            No activity yet.
          </p>
        )}
      </div>
      <button className="btn mt-5" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
