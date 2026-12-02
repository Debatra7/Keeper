import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Check, Info, TriangleAlert, X, XCircle } from 'lucide-react';
import gsap from 'gsap';
import { prefersReducedMotion } from '../hooks/useGsap';

// Toast stack (spec: surface quota/sync/import errors — never silent).
// Tones map to the design-system colors: success=green, warning=yellow,
// error=red, info=blue.

type Kind = 'success' | 'warning' | 'error' | 'info';
interface ToastAction {
  label: string;
  onClick: () => void;
}
interface Toast {
  id: number;
  kind: Kind;
  text: string;
  action?: ToastAction;
}

const Ctx = createContext<{
  toast: (kind: Kind, text: string, action?: ToastAction) => void;
} | null>(null);

export function useToast() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useToast outside provider');
  return c.toast;
}

const ICONS: Record<Kind, typeof Check> = {
  success: Check,
  warning: TriangleAlert,
  error: XCircle,
  info: Info,
};

let seq = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const dismiss = useCallback((id: number) => {
    const el = document.querySelector<HTMLElement>(`[data-toast-id="${id}"]`);
    const remove = () => setItems((s) => s.filter((t) => t.id !== id));
    if (el && !prefersReducedMotion()) {
      gsap.to(el, {
        autoAlpha: 0,
        x: 24,
        duration: 0.18,
        ease: 'power2.in',
        onComplete: remove,
      });
    } else {
      remove();
    }
  }, []);
  const toast = useCallback(
    (kind: Kind, text: string, action?: ToastAction) => {
      const id = ++seq;
      setItems((s) => [...s, { id, kind, text, action }]);
      setTimeout(() => dismiss(id), 5000);
    },
    [dismiss]
  );
  return (
    <Ctx.Provider value={{ toast }}>
      {children}
      <div className="toast-stack" aria-live="polite" aria-atomic="false">
        {items.map((t) => (
          <ToastItem key={t.id} toast={t} onDismiss={dismiss} />
        ))}
      </div>
    </Ctx.Provider>
  );
}

function ToastItem({ toast: t, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion()) return;
    const tween = gsap.fromTo(
      el,
      { autoAlpha: 0, x: 24, y: 8 },
      {
        autoAlpha: 1,
        x: 0,
        y: 0,
        duration: 0.28,
        ease: 'power3.out',
        clearProps: 'opacity,visibility,transform',
      }
    );
    return () => {
      tween.kill();
    };
  }, []);
  const Icon = ICONS[t.kind];
  return (
    <div
      ref={ref}
      data-toast-id={t.id}
      className={`toast toast-${t.kind}`}
      role={t.kind === 'error' ? 'alert' : 'status'}
    >
      <Icon size={16} />
      <span>{t.text}</span>
      {t.action && (
        <button
          type="button"
          className="toast-action"
          onClick={() => {
            onDismiss(t.id);
            t.action?.onClick();
          }}
        >
          {t.action.label}
        </button>
      )}
      <button aria-label="Dismiss notification" onClick={() => onDismiss(t.id)}>
        <X size={14} />
      </button>
    </div>
  );
}
