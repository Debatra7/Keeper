import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Lock, Plus, Trash2, Unlock } from 'lucide-react';
import type { DashboardWidget } from '../types';
import { useGsapEnter } from '../../../shared/hooks/useGsap';
import {
  createRegionFormatters,
  useFormatters,
  useRegionPrefs,
} from '../../../shared/utilities/region';
import { clamp, cn } from '../../../shared/utilities/core';
import {
  readCalendarConfig,
  readClockConfig,
  readListConfig,
  widgetFontScale,
  readWidgetAppearance,
  widgetFontFamily,
} from '../services/widgetConfig';
import { db, widgetDataKey } from '../../../infrastructure/local-store/db';
import { useConfirm } from '../../../shared/components/ConfirmDialog';
import { saveWidgetData } from '../../../infrastructure/local-store/writes';

export type WidgetRect = { x: number; y: number; w: number; h: number };

export interface GuideLine {
  /** Guide position, container-relative. */
  pos: number;
  /** True for the screen-center guides (rendered red). */
  center: boolean;
}

export interface GuidePayload {
  /** Container rect in viewport coordinates (for positioning fixed lines). */
  rect: { left: number; top: number; width: number; height: number };
  /** Vertical guide lines, container-relative x. */
  x: GuideLine[];
  /** Horizontal guide lines, container-relative y. */
  y: GuideLine[];
}

const SNAP_THRESHOLD = 6;
// Pointer must travel this far before a press becomes a drag — keeps plain
// clicks on interactive children (inputs, links, buttons) working, since
// pointer capture would otherwise retarget the click to the widget frame.
const DRAG_THRESHOLD = 4;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

// Instagram/Figma-style smart guides: snap the dragged widget's edges and
// center to the container edges/center and to sibling widgets' edges/center.
function computeGuides(rect: Box, bounds: { width: number; height: number }, siblings: Box[]) {
  const snapAxis = (edges: number[], candidates: { pos: number; center: boolean }[]) => {
    let best = { delta: Infinity, edge: 0, cand: 0 };
    for (const e of edges) {
      for (const c of candidates) {
        const d = c.pos - e;
        if (Math.abs(d) < Math.abs(best.delta)) best = { delta: d, edge: e, cand: c.pos };
      }
    }
    if (!Number.isFinite(best.delta) || Math.abs(best.delta) > SNAP_THRESHOLD) {
      return { delta: 0, guides: [] as GuideLine[] };
    }
    const snapped = edges.map((e) => e + best.delta);
    const byPos = new Map<number, boolean>();
    for (const c of candidates) {
      if (snapped.some((e) => Math.abs(e - c.pos) < 0.6)) {
        byPos.set(c.pos, (byPos.get(c.pos) ?? false) || c.center);
      }
    }
    const guides = [...byPos].map(([pos, center]) => ({ pos, center }));
    return { delta: best.delta, guides };
  };

  const x = snapAxis(
    [rect.x, rect.x + rect.w / 2, rect.x + rect.w],
    [
      { pos: 0, center: false },
      { pos: bounds.width / 2, center: true },
      { pos: bounds.width, center: false },
      ...siblings.flatMap((s) => [
        { pos: s.x, center: false },
        { pos: s.x + s.w / 2, center: false },
        { pos: s.x + s.w, center: false },
      ]),
    ]
  );
  const y = snapAxis(
    [rect.y, rect.y + rect.h / 2, rect.y + rect.h],
    [
      { pos: 0, center: false },
      { pos: bounds.height / 2, center: true },
      { pos: bounds.height, center: false },
      ...siblings.flatMap((s) => [
        { pos: s.y, center: false },
        { pos: s.y + s.h / 2, center: false },
        { pos: s.y + s.h, center: false },
      ]),
    ]
  );
  return { dx: x.delta, dy: y.delta, gx: x.guides, gy: y.guides };
}

export function DashboardWidgets({
  widgets,
  searchContent,
  onAddListSite,
  onUpdate,
  onRemove,
  onToggleLock,
}: {
  widgets: DashboardWidget[];
  /** Content rendered inside the permanent 'search' widget. */
  searchContent?: ReactNode;
  /** Called when a 'list' widget requests the shared add-site modal. */
  onAddListSite?: (widgetId: string) => void;
  onUpdate: (id: string, rect: WidgetRect) => void;
  onRemove: (id: string) => void;
  onToggleLock: (id: string, locked: boolean) => void;
}) {
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [guides, setGuides] = useState<GuidePayload | null>(null);
  const widgetKey = widgets.map((w) => w.id).join(',');
  useGsapEnter(gridRef, [widgetKey], {
    selector: '.dashboard-widget',
    y: 12,
    duration: 0.3,
    stagger: 0.05,
  });

  // Widget rects are stored in px, so a viewport/container resize can leave
  // them outside the shrunken bounds. Re-clamp every widget into the
  // container (position and, for fixed-size widgets, size) and persist the
  // result once the resize settles.
  const widgetsRef = useRef(widgets);
  const onUpdateRef = useRef(onUpdate);
  useEffect(() => {
    widgetsRef.current = widgets;
    onUpdateRef.current = onUpdate;
  });
  useEffect(() => {
    const el = gridRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const pending = new Map<string, WidgetRect>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      timer = undefined;
      pending.forEach((rect, id) => onUpdateRef.current(id, rect));
      pending.clear();
    };
    const ro = new ResizeObserver(() => {
      const bounds = el.getBoundingClientRect();
      el.querySelectorAll<HTMLElement>('.dashboard-widget').forEach((node) => {
        const id = node.dataset.widgetId;
        const widget = id ? widgetsRef.current.find((w) => w.id === id) : undefined;
        if (!id || !widget) return;
        const isSearch = widget.type === 'search';
        let width = node.offsetWidth;
        let height = node.offsetHeight;
        if (!isSearch) {
          const minW = widget.type === 'calendar' ? 200 : 170;
          const minH = widget.type === 'calendar' ? 210 : widget.type === 'list' ? 130 : 100;
          width = Math.max(clamp(width, 0, bounds.width), Math.min(minW, bounds.width));
          height = Math.max(clamp(height, 0, bounds.height), Math.min(minH, bounds.height));
        }
        const x = clamp(node.offsetLeft, 0, Math.max(0, bounds.width - width));
        const y = clamp(node.offsetTop, 0, Math.max(0, bounds.height - height));
        const resized = !isSearch && (width !== node.offsetWidth || height !== node.offsetHeight);
        if (x === node.offsetLeft && y === node.offsetTop && !resized) return;
        node.style.left = `${x}px`;
        node.style.top = `${y}px`;
        if (resized) {
          node.style.width = `${width}px`;
          node.style.height = `${height}px`;
        }
        pending.set(id, {
          x: Math.round(x),
          y: Math.round(y),
          w: Math.round(isSearch ? node.offsetWidth : width),
          h: Math.round(isSearch ? node.offsetHeight : height),
        });
      });
      if (pending.size) {
        clearTimeout(timer);
        timer = setTimeout(flush, 200);
      }
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      clearTimeout(timer);
      flush();
    };
  }, []);
  return (
    <div ref={gridRef} className="dashboard-widgets">
      {widgets.map((w) => (
        <DashboardWidget
          key={w.id}
          widget={w}
          content={w.type === 'search' ? searchContent : undefined}
          onAddSite={w.type === 'list' ? () => onAddListSite?.(w.id) : undefined}
          onGuides={setGuides}
          onUpdate={(rect) => onUpdate(w.id, rect)}
          onRemove={() => onRemove(w.id)}
          onToggleLock={(locked) => onToggleLock(w.id, locked)}
        />
      ))}
      {guides && (
        <>
          {guides.x.map((g, i) => (
            <div
              key={`gx-${i}`}
              className={`alignment-guide alignment-guide-x${g.center ? ' alignment-guide-center' : ''}`}
              style={{
                left: guides.rect.left + g.pos,
                top: guides.rect.top,
                height: guides.rect.height,
                bottom: 'auto',
              }}
            />
          ))}
          {guides.y.map((g, i) => (
            <div
              key={`gy-${i}`}
              className={`alignment-guide alignment-guide-y${g.center ? ' alignment-guide-center' : ''}`}
              style={{
                top: guides.rect.top + g.pos,
                left: guides.rect.left,
                width: guides.rect.width,
                right: 'auto',
              }}
            />
          ))}
        </>
      )}
    </div>
  );
}

function DashboardWidget({
  widget: w,
  content,
  onAddSite,
  onGuides,
  onUpdate,
  onRemove,
  onToggleLock,
}: {
  widget: DashboardWidget;
  content?: ReactNode;
  onAddSite?: () => void;
  onGuides: (guides: GuidePayload | null) => void;
  onUpdate: (rect: WidgetRect) => void;
  onRemove: () => void;
  onToggleLock: (locked: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{
    startX: number;
    startY: number;
    startLeft: number;
    startTop: number;
    pointerId: number;
    moved: boolean;
  } | null>(null);
  const [resize, setResize] = useState<{
    startX: number;
    startY: number;
    startW: number;
    startH: number;
  } | null>(null);
  const [isLocked, setIsLocked] = useState(w.locked ?? false);
  const isSearch = w.type === 'search';
  const accentColor = readWidgetAppearance(w.config).accentColor;
  const widgetFont = widgetFontFamily(w.config);
  const fontScale = widgetFontScale(w.config);
  // Keep these floors at or above the .dashboard-widget CSS minimums
  // (min-width: 170px / min-height: 100px) so the stored rect always matches
  // what actually renders.
  const minW = w.type === 'calendar' ? 200 : 170;
  const minH = w.type === 'calendar' ? 210 : w.type === 'list' ? 130 : 100;

  useEffect(() => {
    setIsLocked(w.locked ?? false);
  }, [w.locked]);

  // The search widget shrink-wraps its content, so its real size comes from
  // layout rather than the stored rect.
  const boxSize = (el: HTMLElement) =>
    isSearch ? { w: el.offsetWidth, h: el.offsetHeight } : { w: w.w, h: w.h };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const size = boxSize(el);
    const pos = clampPosition(w.x, w.y, size.w, size.h);
    el.style.left = `${pos.x}px`;
    el.style.top = `${pos.y}px`;
    if (!isSearch) {
      el.style.width = `${w.w}px`;
      el.style.height = `${w.h}px`;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w.x, w.y, w.w, w.h, isSearch]);

  const handlePointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('[data-widget-ui]')) return;
    if (!isSearch && isLocked) return;
    const el = ref.current;
    if (!el) return;
    setDrag({
      startX: e.clientX,
      startY: e.clientY,
      startLeft: w.x,
      startTop: w.y,
      pointerId: e.pointerId,
      moved: false,
    });
    // Pointer capture is deferred until the drag threshold is crossed so a
    // plain click still reaches interactive children inside the widget.
  };

  // Keep the widget fully inside its .dashboard-widgets container while
  // dragging/resizing — coordinates are relative to that container's box.
  const containerBounds = () => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return null;
    const p = parent.getBoundingClientRect();
    return { width: p.width, height: p.height, left: p.left, top: p.top };
  };

  const clampPosition = (x: number, y: number, w: number, h: number) => {
    const b = containerBounds();
    if (!b) return { x, y };
    return {
      x: clamp(x, 0, Math.max(0, b.width - w)),
      y: clamp(y, 0, Math.max(0, b.height - h)),
    };
  };

  const clampSize = (width: number, height: number) => {
    const b = containerBounds();
    if (!b) return { w: width, h: height };
    return {
      w: Math.min(width, Math.max(minW, b.width - w.x)),
      h: Math.min(height, Math.max(minH, b.height - w.y)),
    };
  };

  // Sibling boxes measured from the DOM so shrink-wrapped widgets (search)
  // report their real rendered size.
  const siblingBoxes = (): Box[] => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return [];
    return [...parent.querySelectorAll<HTMLElement>('.dashboard-widget')]
      .filter((o) => o !== el)
      .map((o) => ({
        x: o.offsetLeft,
        y: o.offsetTop,
        w: o.offsetWidth,
        h: o.offsetHeight,
      }));
  };

  // Resolve a drag position with smart-guide snapping; returns the snapped
  // position and the guide payload to display (null when nothing aligns).
  const resolveDragPos = (d: NonNullable<typeof drag>, clientX: number, clientY: number) => {
    const el = ref.current;
    const size = el ? boxSize(el) : { w: w.w, h: w.h };
    let pos = clampPosition(
      d.startLeft + (clientX - d.startX),
      d.startTop + (clientY - d.startY),
      size.w,
      size.h
    );
    const b = containerBounds();
    if (!b) return { pos, size, guides: null as GuidePayload | null };
    const g = computeGuides(
      { x: pos.x, y: pos.y, w: size.w, h: size.h },
      { width: b.width, height: b.height },
      siblingBoxes()
    );
    if (g.dx || g.dy) pos = clampPosition(pos.x + g.dx, pos.y + g.dy, size.w, size.h);
    return {
      pos,
      size,
      guides: {
        rect: { left: b.left, top: b.top, width: b.width, height: b.height },
        x: g.gx,
        y: g.gy,
      },
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (drag) {
      const el = ref.current;
      if (el) {
        if (!drag.moved) {
          const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
          if (dist < DRAG_THRESHOLD) return;
          try {
            el.setPointerCapture(drag.pointerId);
          } catch {
            // pointer already released — treat as a click
            setDrag(null);
            return;
          }
          setDrag({ ...drag, moved: true });
        }
        const { pos, guides: g } = resolveDragPos(drag, e.clientX, e.clientY);
        onGuides(g && (g.x.length || g.y.length) ? g : null);
        el.style.left = `${pos.x}px`;
        el.style.top = `${pos.y}px`;
      }
    }
    if (resize) {
      const el = ref.current;
      if (el) {
        const size = clampSize(
          Math.max(minW, resize.startW + (e.clientX - resize.startX)),
          Math.max(minH, resize.startH + (e.clientY - resize.startY))
        );
        el.style.width = `${size.w}px`;
        el.style.height = `${size.h}px`;
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    onGuides(null);
    if (drag) {
      if (drag.moved) {
        const { pos, size } = resolveDragPos(drag, e.clientX, e.clientY);
        onUpdate({ x: Math.round(pos.x), y: Math.round(pos.y), w: size.w, h: size.h });
      }
      setDrag(null);
    }
    if (resize) {
      const size = clampSize(
        Math.max(minW, resize.startW + (e.clientX - resize.startX)),
        Math.max(minH, resize.startH + (e.clientY - resize.startY))
      );
      onUpdate({
        x: w.x,
        y: w.y,
        w: Math.round(size.w),
        h: Math.round(size.h),
      });
      setResize(null);
    }
  };

  const handleResizeStart = (e: React.PointerEvent) => {
    if (isLocked) return;
    e.stopPropagation();
    setResize({
      startX: e.clientX,
      startY: e.clientY,
      startW: w.w,
      startH: w.h,
    });
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const toggleLock = () => {
    const next = !isLocked;
    setIsLocked(next);
    onToggleLock(next);
  };

  return (
    <div
      ref={ref}
      className={cn('dashboard-widget', isSearch && 'is-search', drag?.moved && 'is-dragging')}
      data-context-menu={isSearch ? undefined : 'dashboard-widget'}
      data-widget-id={w.id}
      style={
        {
          left: w.x,
          top: w.y,
          ...(isSearch ? {} : { width: w.w, height: w.h }),
          '--widget-font-scale': fontScale,
          ...(accentColor ? { '--accent': accentColor } : {}),
          ...(widgetFont ? { '--widget-font': widgetFont } : {}),
        } as CSSProperties
      }
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={() => {
        // A pending (uncaptured) press that leaves the widget is a hover, not
        // a drag — clear it so a later move can't jump the widget.
        if (drag && !drag.moved) setDrag(null);
      }}
    >
      {!isSearch && (
        <>
          <button
            data-widget-ui
            className={cn('widget-lock', isLocked && 'is-locked')}
            aria-label={isLocked ? 'Unlock widget' : 'Lock widget'}
            title={isLocked ? 'Unlock widget' : 'Lock widget'}
            aria-pressed={isLocked}
            onClick={toggleLock}
          >
            {isLocked ? <Lock size={14} /> : <Unlock size={14} />}
          </button>
          <button
            data-widget-ui
            className="widget-remove"
            aria-label={`Remove ${w.type} widget`}
            title="Remove widget"
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
          >
            <Trash2 size={14} />
          </button>
          {!isLocked && (
            <div
              data-widget-ui
              className="widget-resize-handle"
              role="separator"
              aria-orientation="horizontal"
              aria-label="Resize widget"
              onPointerDown={handleResizeStart}
            />
          )}
        </>
      )}
      {isSearch ? (
        content
      ) : (
        <div className="widget-body">
          {w.type === 'clock' && <ClockWidget config={w.config} />}
          {w.type === 'calendar' && <CalendarWidget config={w.config} />}
          {w.type === 'list' && <ListWidget widget={w} onAddSite={onAddSite} />}
        </div>
      )}
    </div>
  );
}

function ClockWidget({ config }: { config?: Record<string, unknown> }) {
  const cfg = readClockConfig(config);
  const prefs = useRegionPrefs();
  const timeFormat = cfg.timeFormat === 'system' ? prefs.timeFormat : cfg.timeFormat;
  const fmt = useMemo(() => createRegionFormatters({ ...prefs, timeFormat }), [prefs, timeFormat]);
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="widget-clock-content">
      <strong>{cfg.showSeconds ? fmt.timeWithSeconds(now) : fmt.time(now)}</strong>
      {cfg.showDate && (
        <span>{fmt.format(now, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
      )}
    </div>
  );
}

function CalendarWidget({ config }: { config?: Record<string, unknown> }) {
  const cfg = readCalendarConfig(config);
  const fmt = useFormatters();
  const now = new Date();
  const parts = fmt.zonedParts(now);
  const year = parts.year;
  const month = parts.month - 1;
  const first = new Date(Date.UTC(year, month, 1));
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const firstWeekday = first.getUTCDay();
  const offset = cfg.weekStartsOn === 'sunday' ? firstWeekday : (firstWeekday + 6) % 7;
  const cells: (number | null)[] = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  const title = fmt.format(now, { month: 'long', year: 'numeric' });
  const weekdays =
    cfg.weekStartsOn === 'sunday'
      ? ['S', 'M', 'T', 'W', 'T', 'F', 'S']
      : ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  return (
    <div className="widget-calendar">
      {cfg.showTitle && (
        <header>
          <strong>{title}</strong>
        </header>
      )}
      <div className="widget-calendar-grid">
        {cfg.showWeekdayHeaders &&
          weekdays.map((d, i) => (
            <span key={i} className="widget-weekday">
              {d}
            </span>
          ))}
        {cells.map((d, i) => (
          <span key={i} className={cfg.highlightToday && d === parts.day ? 'today' : ''}>
            {d ?? ''}
          </span>
        ))}
      </div>
    </div>
  );
}

type ListItem = { id: string; name: string; url: string };

// Compact name-only list of sites, stored in widget_data under 'sites'.
// Items stack top→bottom; adding reuses the app's SiteModal via onAddSite
// and the add buttons hide once the list reaches the item limit.
function ListWidget({ widget: w, onAddSite }: { widget: DashboardWidget; onAddSite?: () => void }) {
  const confirm = useConfirm();
  const cfg = readListConfig(w.config);
  const data = useLiveQuery(() => db.widgetData.get(widgetDataKey(w.id, 'sites')), [w.id]);
  const rawItems = data?.data?.items;
  const storedItems = Array.isArray(rawItems) ? (rawItems as ListItem[]) : [];
  const sortedItems = [...storedItems];
  if (cfg.sortBy === 'name') {
    sortedItems.sort((a, b) => a.name.localeCompare(b.name));
  } else if (cfg.sortBy === 'name-desc') {
    sortedItems.sort((a, b) => b.name.localeCompare(a.name));
  }
  const items = cfg.maxItems ? sortedItems.slice(0, cfg.maxItems) : sortedItems;

  const persist = (next: ListItem[]) => {
    void saveWidgetData(w.id, 'sites', { items: next });
  };

  return (
    <div className="widget-list">
      <div className="widget-list-items">
        {items.map((item) => (
          <div className="widget-list-row" key={item.id}>
            <a
              className="widget-list-item"
              href={item.url}
              target="_blank"
              rel="noreferrer"
              title={item.url}
            >
              <span className="widget-list-name">{item.name}</span>
            </a>
            <button
              className="widget-list-remove"
              aria-label={`Remove ${item.name}`}
              title="Remove"
              onClick={async (e) => {
                e.preventDefault();
                e.stopPropagation();
                const ok = await confirm({
                  title: 'Remove site?',
                  message: `"${item.name}" will be permanently removed from this list.`,
                  confirmLabel: 'Remove',
                  tone: 'danger',
                });
                if (ok) persist(storedItems.filter((i) => i.id !== item.id));
              }}
            >
              <Trash2 size={11} />
            </button>
          </div>
        ))}
        {storedItems.length === 0 &&
          (cfg.showAddButton && onAddSite ? (
            <button
              className="widget-list-add-empty"
              aria-label="Add site"
              title="Add site"
              onClick={() => onAddSite()}
            >
              <Plus size={16} />
            </button>
          ) : (
            <div className="flex flex-1 place-items-center text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
              No sites yet
            </div>
          ))}
        {storedItems.length > 0 && cfg.showAddButton && onAddSite && (
          <button className="widget-list-add-more" onClick={onAddSite}>
            <Plus size={11} /> Add site
          </button>
        )}
      </div>
    </div>
  );
}
