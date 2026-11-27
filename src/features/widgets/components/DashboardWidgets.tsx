import { useEffect, useRef, useState } from 'react';
import { Clock, Calendar, GripVertical, Lock, Unlock, Trash2 } from 'lucide-react';
import type { DashboardWidget } from '../types';
import { useGsapEnter } from '../../../shared/hooks/useGsap';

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

  useEffect(() => {
    setIsLocked(w.locked ?? false);
  }, [w.locked]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.left = `${w.x}px`;
    el.style.top = `${w.y}px`;
    el.style.width = `${w.w}px`;
    el.style.height = `${w.h}px`;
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

  const handlePointerMove = (e: React.PointerEvent) => {
    if (drag) {
      const el = ref.current;
      if (el) {
        el.style.left = `${drag.startLeft + (e.clientX - drag.startX)}px`;
        el.style.top = `${drag.startTop + (e.clientY - drag.startY)}px`;
      }
    }
    if (resize) {
      const el = ref.current;
      if (el) {
        const newW = Math.max(170, resize.startW + (e.clientX - resize.startX));
        const newH = Math.max(100, resize.startH + (e.clientY - resize.startY));
        el.style.width = `${newW}px`;
        el.style.height = `${newH}px`;
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (drag) {
      onUpdate({
        x: Math.round(drag.startLeft + (e.clientX - drag.startX)),
        y: Math.round(drag.startTop + (e.clientY - drag.startY)),
        w: w.w,
        h: w.h,
      });
      setDrag(null);
    }
    if (resize) {
      const dx = e.clientX - resize.startX;
      const dy = e.clientY - resize.startY;
      onUpdate({
        x: w.x,
        y: w.y,
        w: Math.max(170, Math.round(resize.startW + dx)),
        h: Math.max(100, Math.round(resize.startH + dy)),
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
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };

  const toggleLock = () => {
    const next = !isLocked;
    setIsLocked(next);
    onToggleLock(next);
  };

  return (
    <div
      ref={ref}
      className="dashboard-widget"
      data-context-menu="dashboard-widget"
      data-widget-id={w.id}
      style={{ left: w.x, top: w.y, width: w.w, height: w.h }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
    >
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
        <div data-widget-ui className="widget-drag-handle" aria-hidden="true">
          <GripVertical size={14} />
        </div>
      )}
      <button
        data-widget-ui
        className="widget-lock"
        aria-label={isLocked ? 'Unlock widget' : 'Lock widget'}
        title={isLocked ? 'Unlock widget' : 'Lock widget'}
        aria-pressed={isLocked}
        onClick={toggleLock}
      >
        {isLocked ? <Lock size={14} /> : <Unlock size={14} />}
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
      <div className="widget-content">
        {w.type === 'clock' && <ClockWidget />}
        {w.type === 'calendar' && <CalendarWidget />}
      </div>
    </div>
  );
}

function ClockWidget() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="widget-clock-content">
      <Clock size={24} />
      <strong>{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</strong>
      <span>{now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</span>
    </div>
  );
}

function CalendarWidget() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const first = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const offset = (first.getDay() + 6) % 7;
  const cells: (number | null)[] = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  const title = now.toLocaleDateString([], { month: 'long', year: 'numeric' });
  return (
    <div className="widget-calendar">
      <header>
        <Calendar size={16} />
        <strong>{title}</strong>
      </header>
      <div className="widget-content">
        <header>
          <Calendar size={14} />
          <strong>{title}</strong>
        </header>
        <div className="widget-calendar-grid">
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
            <span key={i} className="widget-weekday">
              {d}
            </span>
          ))}
          {cells.map((d, i) => (
            <span key={i} className={d === now.getDate() ? 'today' : ''}>
              {d ?? ''}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
