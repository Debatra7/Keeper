import { useEffect, useRef, useState } from 'react';
import { Lock, Unlock, Trash2 } from 'lucide-react';
import type { DashboardWidget } from '../types';
import { useGsapEnter } from '../../../shared/hooks/useGsap';
import { useFormatters } from '../../../shared/utilities/region';
import { clamp } from '../../../shared/utilities/core';

export type WidgetRect = { x: number; y: number; w: number; h: number };

export function DashboardWidgets({
  widgets,
  onUpdate,
  onRemove,
  onToggleLock,
}: {
  widgets: DashboardWidget[];
  onUpdate: (id: string, rect: WidgetRect) => void;
  onRemove: (id: string) => void;
  onToggleLock: (id: string, locked: boolean) => void;
}) {
  const gridRef = useRef<HTMLDivElement | null>(null);
  const widgetKey = widgets.map((w) => w.id).join(',');
  useGsapEnter(gridRef, [widgetKey], {
    selector: '.dashboard-widget',
    y: 12,
    duration: 0.3,
    stagger: 0.05,
  });
  return (
    <div ref={gridRef} className="dashboard-widgets">
      {widgets.map((w) => (
        <DashboardWidget
          key={w.id}
          widget={w}
          onUpdate={(rect) => onUpdate(w.id, rect)}
          onRemove={() => onRemove(w.id)}
          onToggleLock={(locked) => onToggleLock(w.id, locked)}
        />
      ))}
    </div>
  );
}

function DashboardWidget({
  widget: w,
  onUpdate,
  onRemove,
  onToggleLock,
}: {
  widget: DashboardWidget;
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
  } | null>(null);
  const [resize, setResize] = useState<{
    startX: number;
    startY: number;
    startW: number;
    startH: number;
  } | null>(null);
  const [isLocked, setIsLocked] = useState(w.locked ?? false);
  const minW = w.type === 'calendar' ? 200 : 150;
  const minH = w.type === 'calendar' ? 210 : 90;

  useEffect(() => {
    setIsLocked(w.locked ?? false);
  }, [w.locked]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const pos = clampPosition(w.x, w.y, w.w, w.h);
    el.style.left = `${pos.x}px`;
    el.style.top = `${pos.y}px`;
    el.style.width = `${w.w}px`;
    el.style.height = `${w.h}px`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w.x, w.y, w.w, w.h]);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (isLocked || (e.target as HTMLElement).closest('[data-widget-ui]')) return;
    const el = ref.current;
    if (!el) return;
    setDrag({
      startX: e.clientX,
      startY: e.clientY,
      startLeft: w.x,
      startTop: w.y,
    });
    el.setPointerCapture(e.pointerId);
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

  const handlePointerMove = (e: React.PointerEvent) => {
    if (drag) {
      const el = ref.current;
      if (el) {
        const pos = clampPosition(
          drag.startLeft + (e.clientX - drag.startX),
          drag.startTop + (e.clientY - drag.startY),
          w.w,
          w.h
        );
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
    if (drag) {
      const pos = clampPosition(
        drag.startLeft + (e.clientX - drag.startX),
        drag.startTop + (e.clientY - drag.startY),
        w.w,
        w.h
      );
      onUpdate({ x: Math.round(pos.x), y: Math.round(pos.y), w: w.w, h: w.h });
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
      className={`dashboard-widget${drag ? ' is-dragging' : ''}`}
      data-context-menu="dashboard-widget"
      data-widget-id={w.id}
      style={{ left: w.x, top: w.y, width: w.w, height: w.h }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
    >
      <button
        data-widget-ui
        className={`widget-lock${isLocked ? ' is-locked' : ''}`}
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
        >
          <svg width={10} height={10} viewBox="0 0 10 10">
            <path
              d="M10 0 L0 10 M10 3 L3 10 M10 6 L6 10 M10 9 L9 10"
              stroke="currentColor"
              strokeWidth={1.5}
            />
          </svg>
        </div>
      )}
      <div className="widget-body">
        {w.type === 'clock' && <ClockWidget />}
        {w.type === 'calendar' && <CalendarWidget />}
      </div>
    </div>
  );
}

function ClockWidget() {
  const fmt = useFormatters();
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="widget-clock-content">
      <strong>{fmt.time(now)}</strong>
      <span>{fmt.format(now, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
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
  const offset = (first.getUTCDay() + 6) % 7;
  const cells: (number | null)[] = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  const title = fmt.format(now, { month: 'long', year: 'numeric' });
  return (
    <div className="widget-calendar">
      <header>
        <strong>{title}</strong>
      </header>
      <div className="widget-calendar-grid">
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
          <span key={i} className="widget-weekday">
            {d}
          </span>
        ))}
        {cells.map((d, i) => (
          <span key={i} className={d === parts.day ? 'today' : ''}>
            {d ?? ''}
          </span>
        ))}
      </div>
    </div>
  );
}
