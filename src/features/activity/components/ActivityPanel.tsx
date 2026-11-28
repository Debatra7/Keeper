import { useEffect, useState, type MouseEvent } from 'react';
import { listActivity, type ActivityEvent } from '../service';
import { timeAgo } from '../../../shared/utilities/core';
import { useAuth } from '../../auth/AuthProvider';
import { History, Copy } from 'lucide-react';
import { useToast } from '../../../shared/components/Toast';
import {
  contextMenuDivider,
  contextMenuItem,
  useContextMenu,
} from '../../../shared/components/AppContextMenu';

// Activity history (spec §15): user-visible events only.
export function ActivityPanel({ onClose }: { onClose: () => void }) {
  const { mode } = useAuth();
  const toast = useToast();
  const contextMenu = useContextMenu();
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  useEffect(() => {
    if (mode === 'authenticated') void listActivity().then(setEvents);
  }, [mode]);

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
      ],
    });
  };

  if (mode !== 'authenticated') {
    return (
      <div className="mx-auto max-w-xl p-6 text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
        Activity history requires an account.
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-xl p-2">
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
