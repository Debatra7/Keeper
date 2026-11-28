import { useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';

// Drag-to-confirm control for destructive actions: the user must slide the
// knob past ~75% of the track to fire onConfirm — a stray click can't delete.

const KNOB = 36;
const PAD = 4;

export function SlideToConfirm({
  onConfirm,
  label = 'Slide to confirm',
  disabled = false,
}: {
  onConfirm: () => void;
  label?: string;
  disabled?: boolean;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const progressRef = useRef(0);
  const [progress, setProgress] = useState(0);
  const [maxPx, setMaxPx] = useState(0);

  const apply = (p: number) => {
    progressRef.current = p;
    setProgress(p);
  };

  const fromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const travel = Math.max(1, el.clientWidth - KNOB - PAD * 2);
    setMaxPx(travel);
    const x = clientX - rect.left - PAD - KNOB / 2;
    apply(Math.min(1, Math.max(0, x / travel)));
  };

  const endDrag = () => {
    if (progressRef.current >= 0.75) onConfirm();
    else apply(0);
  };

  return (
    <div
      ref={trackRef}
      className={`relative h-11 w-full touch-none select-none overflow-hidden rounded-full border border-red-400/40 bg-red-400/10 transition-colors duration-150 hover:border-red-400/70 ${
        disabled ? 'opacity-50' : ''
      }`}
    >
      <div
        className="absolute inset-y-0 left-0 bg-red-400/20"
        style={{ width: `${progress * 100}%` }}
      />
      <span className="pointer-events-none absolute inset-0 grid place-items-center text-[calc(12px_*_var(--font-scale,_1))] font-semibold tracking-wide text-red-300/80">
        {label}
      </span>
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-disabled={disabled}
        className={`absolute left-1 top-1 grid h-9 w-9 cursor-grab place-items-center rounded-full border border-red-300/60 bg-red-400 text-[#0b0d10] shadow-lg transition-[background-color,border-color,box-shadow,scale] duration-150 hover:bg-red-300 hover:shadow-[0_0_24px_rgba(248,113,113,0.55)] active:scale-90 active:cursor-grabbing ${
          disabled ? 'pointer-events-none' : ''
        }`}
        style={{ transform: `translateX(${progress * maxPx}px)` }}
        onPointerDown={(e) => {
          if (disabled) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          fromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (e.buttons & 1) fromClientX(e.clientX);
        }}
        onPointerUp={endDrag}
        onPointerCancel={() => apply(0)}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onConfirm();
          }
        }}
      >
        <ChevronRight size={16} strokeWidth={3} />
      </div>
    </div>
  );
}
