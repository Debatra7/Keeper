import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../../infrastructure/local-store/db';
import {
  saveWidget,
  deleteWidget,
  saveWidgetData,
} from '../../../infrastructure/local-store/writes';
import { useToast } from '../../../shared/components/Toast';
import { requestSignIn } from '../../../shared/utilities/authPrompt';
import { Select, dropdownMenuSurfaceClass } from '../../../shared/components/Select';
import { canCreate } from '../../entitlements/service';
import { useWorkspace } from '../../workspace/WorkspaceProvider';
import type { Widget } from '../../../shared/types/domain';
import { Plus, Trash2, Lock, Unlock, GripVertical } from 'lucide-react';
import { clamp, cn } from '../../../shared/utilities/core';
import { useFormatters } from '../../../shared/utilities/region';

// Freeform widget board (spec §7): drag to move, corner handle to resize,
// lock toggle, z-order by sort_order. Layout/config persisted per widget.

export function WidgetBoard() {
  const { isAnonymous, refreshLimits } = useWorkspace();
  const toast = useToast();
  const widgets = useLiveQuery(
    () => db.widgets.filter((w) => !w.deletedAt).sortBy('sortOrder'),
    []
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const menuWrapRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number; moved: boolean } | null>(
    null
  );

  // Dismiss the widget-type menu on outside pointer-down or Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [menuOpen]);

  const addWidget = async (type: Widget['widgetType']) => {
    if (
      (type === 'clock' || type === 'calendar') &&
      (widgets ?? []).some((w) => w.widgetType === type)
    ) {
      setMenuOpen(false);
      return;
    }
    const check = await canCreate('widgets', isAnonymous);
    if (!check.ok) {
      toast('warning', `${check.reason}. Sign in to add more widgets.`, {
        label: 'Sign in',
        onClick: requestSignIn,
      });
      return;
    }
    const count = widgets?.length ?? 0;
    await saveWidget({
      widgetType: type,
      x: 40 + (count % 6) * 40,
      y: 40 + (count % 6) * 40,
      width: type === 'calendar' ? 260 : 240,
      height: type === 'calendar' ? 300 : 180,
      sortOrder: count,
    });
    setMenuOpen(false);
    await refreshLimits();
  };

  const bringToFront = async (w: Widget) => {
    const max = Math.max(0, ...(widgets ?? []).map((x) => x.sortOrder));
    if (w.sortOrder < max) await saveWidget({ sortOrder: max + 1 }, w.id);
  };

  return (
    <div
      className="relative h-full min-h-[420px] flex-1 overflow-hidden rounded-xl"
      onPointerMove={onBoardPointerMove}
      onPointerUp={onBoardPointerUp}
    >
      {(widgets ?? []).map((w) => (
        <WidgetFrame
          key={w.id}
          widget={w}
          onPointerDown={(e) => onWidgetPointerDown(e, w)}
          onRemove={() => void deleteWidget(w.id)}
          onToggleLock={() => void saveWidget({ isLocked: !w.isLocked }, w.id)}
          onFocus={() => void bringToFront(w)}
        />
      ))}
      {(!widgets || widgets.length === 0) && (
        <div className="grid h-full place-items-center text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
          Your dashboard is empty — add a widget to get started.
        </div>
      )}

      <div className="absolute bottom-4 right-4" ref={menuWrapRef}>
        <button
          className="btn primary !rounded-full !px-4"
          onClick={() => setMenuOpen((v) => !v)}
          aria-expanded={menuOpen}
          aria-haspopup="menu"
        >
          <Plus size={16} /> Widget
        </button>
        {menuOpen && (
          <div
            role="menu"
            aria-label="Widget type"
            className={`absolute bottom-12 right-0 z-10 w-44 p-1 ${dropdownMenuSurfaceClass}`}
          >
            {(['clock', 'calendar', 'list', 'notes', 'countdown'] as const)
              .filter(
                (t) =>
                  (t !== 'clock' && t !== 'calendar') ||
                  !(widgets ?? []).some((w) => w.widgetType === t)
              )
              .map((t) => (
                <button
                  key={t}
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center rounded-lg px-2.5 py-2 text-left text-[calc(12.5px_*_var(--font-scale,_1))] capitalize text-[var(--text)] transition-colors hover:bg-white/[0.06]"
                  onClick={() => void addWidget(t)}
                >
                  {t}
                </button>
              ))}
          </div>
        )}
      </div>
    </div>
  );

  function onWidgetPointerDown(e: React.PointerEvent, w: Widget) {
    if (w.isLocked || (e.target as HTMLElement).closest('[data-widget-ui]')) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setDrag({ id: w.id, dx: e.clientX - rect.left, dy: e.clientY - rect.top, moved: false });
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    void bringToFront(w);
  }

  function onBoardPointerMove(e: React.PointerEvent) {
    if (!drag) return;
    const el = document.querySelector<HTMLElement>(`[data-widget-id="${drag.id}"]`);
    if (!el) return;
    const parent = el.parentElement!.getBoundingClientRect();
    const w = Number(el.style.width.replace('px', '')) || el.offsetWidth;
    const h = Number(el.style.height.replace('px', '')) || el.offsetHeight;
    const x = clamp(e.clientX - parent.left - drag.dx, 0, parent.width - w);
    const y = clamp(e.clientY - parent.top - drag.dy, 0, parent.height - h);
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    setDrag({ ...drag, moved: true });
  }

  function onBoardPointerUp() {
    if (!drag) return;
    const el = document.querySelector<HTMLElement>(`[data-widget-id="${drag.id}"]`);
    if (el && drag.moved) {
      const x = parseFloat(el.style.left);
      const y = parseFloat(el.style.top);
      const widget = widgets?.find((w) => w.id === drag.id);
      if (widget && Number.isFinite(x) && Number.isFinite(y)) {
        void saveWidget({ x, y }, widget.id);
      }
    }
    setDrag(null);
  }
}

function WidgetFrame({
  widget: w,
  onPointerDown,
  onRemove,
  onToggleLock,
  onFocus,
}: {
  widget: Widget;
  onPointerDown: (e: React.PointerEvent) => void;
  onRemove: () => void;
  onToggleLock: () => void;
  onFocus: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [resizing, setResizing] = useState<{
    sx: number;
    sy: number;
    sw: number;
    sh: number;
  } | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.left = `${w.x}px`;
    el.style.top = `${w.y}px`;
    el.style.width = `${w.width}px`;
    el.style.height = `${w.height}px`;
    el.style.zIndex = String(w.sortOrder + 1);
  }, [w.x, w.y, w.width, w.height, w.sortOrder]);

  const onResizeStart = (e: React.PointerEvent) => {
    if (w.isLocked) return;
    e.stopPropagation();
    setResizing({ sx: e.clientX, sy: e.clientY, sw: w.width, sh: w.height });
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  useEffect(() => {
    if (!resizing) return;
    const move = (e: PointerEvent) => {
      const el = ref.current;
      if (!el) return;
      const width = clamp(resizing.sw + e.clientX - resizing.sx, 160, 800);
      const height = clamp(resizing.sh + e.clientY - resizing.sy, 120, 800);
      el.style.width = `${width}px`;
      el.style.height = `${height}px`;
    };
    const up = (e: PointerEvent) => {
      const el = ref.current;
      if (el) {
        void saveWidget(
          {
            width: clamp(resizing.sw + e.clientX - resizing.sx, 160, 800),
            height: clamp(resizing.sh + e.clientY - resizing.sy, 120, 800),
          },
          w.id
        );
      }
      setResizing(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [resizing, w.id]);

  return (
    <div
      ref={ref}
      data-widget-id={w.id}
      className={cn(
        'panel absolute select-none',
        !w.isLocked && 'cursor-grab active:cursor-grabbing'
      )}
      style={{ left: w.x, top: w.y, width: w.width, height: w.height }}
      onPointerDown={(e) => {
        onFocus();
        onPointerDown(e);
      }}
    >
      <div
        data-widget-ui
        className="absolute right-1.5 top-1.5 z-10 flex gap-0.5 opacity-0 transition group-hover:opacity-100"
      >
        <button
          className="rounded p-1 text-[var(--muted)] hover:bg-[var(--surface-soft)] hover:text-[var(--text)]"
          onClick={(e) => {
            e.stopPropagation();
            onToggleLock();
          }}
          title={w.isLocked ? 'Unlock' : 'Lock'}
        >
          {w.isLocked ? <Lock size={12} /> : <Unlock size={12} />}
        </button>
        <button
          className="rounded p-1 text-[var(--muted)] hover:bg-[var(--surface-soft)] hover:text-[var(--danger)]"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          title="Remove"
        >
          <Trash2 size={12} />
        </button>
      </div>
      {!w.isLocked && (
        <div
          data-widget-ui
          className="absolute left-1.5 top-1.5 z-10 cursor-grab text-[var(--muted)] opacity-40"
        >
          <GripVertical size={12} />
        </div>
      )}
      <div className="h-full w-full overflow-hidden p-3">
        <WidgetContent widget={w} />
      </div>
      {!w.isLocked && (
        <div
          data-widget-ui
          className="absolute bottom-0.5 right-0.5 z-10 h-4 w-4 cursor-nwse-resize"
          onPointerDown={onResizeStart}
        />
      )}
    </div>
  );
}

function WidgetContent({ widget: w }: { widget: Widget }) {
  switch (w.widgetType) {
    case 'clock':
      return <ClockWidget />;
    case 'calendar':
      return <CalendarWidget />;
    case 'notes':
      return <NotesWidget widget={w} />;
    case 'list':
      return <ListWidget widget={w} />;
    case 'countdown':
      return <CountdownWidget widget={w} />;
    default:
      return (
        <div className="text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
          {w.widgetType}
        </div>
      );
  }
}

function ClockWidget() {
  const fmt = useFormatters();
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="flex h-full flex-col justify-center">
      <div className="text-[calc(26px_*_var(--font-scale,_1))] font-medium leading-none tracking-tight">
        {fmt.time(now)}
      </div>
      <div className="mt-1 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
        {fmt.format(now, { weekday: 'long', month: 'long', day: 'numeric' })}
      </div>
    </div>
  );
}

function CalendarWidget() {
  const fmt = useFormatters();
  const now = new Date();
  const parts = fmt.zonedParts(now);
  const year = parts.year;
  const month = parts.month - 1;
  const first = new Date(Date.UTC(year, month, 1));
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const offset = (first.getUTCDay() + 6) % 7; // Monday start
  const cells: (number | null)[] = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  const title = fmt.format(now, { month: 'long', year: 'numeric' });
  return (
    <div className="flex h-full flex-col">
      <div className="mb-2 text-[calc(12px_*_var(--font-scale,_1))] font-semibold">{title}</div>
      <div className="grid flex-1 grid-cols-7 gap-0.5 text-center text-[calc(10px_*_var(--font-scale,_1))]">
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
          <span key={i} className="py-0.5 text-[var(--muted)]">
            {d}
          </span>
        ))}
        {cells.map((d, i) => (
          <span
            key={i}
            className={cn(
              'grid place-items-center rounded py-0.5',
              d === parts.day ? 'bg-[var(--accent)] font-bold text-[#101116]' : 'text-[var(--text)]'
            )}
          >
            {d ?? ''}
          </span>
        ))}
      </div>
    </div>
  );
}

function NotesWidget({ widget: w }: { widget: Widget }) {
  const data = useLiveQuery(() => db.widgetData.get(`${w.id}:note`), [w.id]);
  const [text, setText] = useState<string | null>(null);
  const value = text ?? String(data?.data?.text ?? '');
  const save = () => {
    if (text !== null) {
      void saveWidgetData(w.id, 'note', { text });
      setText(null);
    }
  };
  return (
    <textarea
      className="h-full w-full resize-none bg-transparent text-[calc(13px_*_var(--font-scale,_1))] leading-relaxed outline-none placeholder:text-[var(--muted)]"
      placeholder="Jot something down…"
      value={value}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
    />
  );
}

function ListWidget({ widget: w }: { widget: Widget }) {
  const lists = useLiveQuery(() => db.lists.filter((l) => !l.deletedAt).toArray(), []);
  const [listId, setListId] = useState<string>(String(w.config?.listId ?? ''));
  const items = useLiveQuery(async () => {
    if (!listId) return [];
    return db.listItems
      .where('listId')
      .equals(listId)
      .filter((i) => !i.deletedAt)
      .sortBy('sortOrder');
  }, [listId]);
  const activeId = listId || lists?.[0]?.id || '';
  return (
    <div className="flex h-full flex-col">
      <Select
        size="sm"
        className="mb-2"
        value={activeId}
        placeholder="No lists yet"
        aria-label="Choose list"
        onChange={(v) => {
          setListId(v);
          void saveWidget({ config: { ...w.config, listId: v } }, w.id);
        }}
        options={(lists ?? []).map((l) => ({ value: l.id, label: l.name }))}
      />
      <ul className="flex-1 space-y-1 overflow-y-auto text-[calc(12px_*_var(--font-scale,_1))]">
        {(items ?? []).map((i) => (
          <li key={i.id} className="truncate">
            {i.url || i.bookmarkId ? (
              <a href={i.url ?? '#'} target="_blank" rel="noreferrer" className="hover:underline">
                {i.title}
              </a>
            ) : (
              i.title
            )}
          </li>
        ))}
        {(items ?? []).length === 0 && (
          <li className="text-[var(--muted)]">List is empty — manage it from Lists.</li>
        )}
      </ul>
    </div>
  );
}

function CountdownWidget({ widget: w }: { widget: Widget }) {
  const fmt = useFormatters();
  const target = String(w.config?.target ?? '');
  const [date, setDate] = useState(target);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const diff = target ? new Date(target).getTime() - now : NaN;
  const days = Number.isFinite(diff) ? Math.ceil(diff / 86_400_000) : null;
  return (
    <div className="flex h-full flex-col justify-center gap-1.5">
      <input
        type="date"
        className="w-full rounded-md border border-[var(--line)] bg-transparent px-2 py-1 text-[calc(12px_*_var(--font-scale,_1))]"
        value={date}
        onChange={(e) => {
          setDate(e.target.value);
          void saveWidget({ config: { ...w.config, target: e.target.value } }, w.id);
        }}
      />
      <div className="text-[calc(22px_*_var(--font-scale,_1))] font-medium">
        {days === null ? '—' : days >= 0 ? `${days}d` : `${-days}d ago`}
      </div>
      <div className="text-[calc(10px_*_var(--font-scale,_1))] text-[var(--muted)]">
        {target ? fmt.date(target) : 'pick a date'}
      </div>
    </div>
  );
}
