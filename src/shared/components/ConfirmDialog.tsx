import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useGsapOverlay } from '../hooks/useGsap';

// Promise-based confirmation dialog — replaces window.confirm so destructive
// actions get a styled, accessible prompt instead of a blocking native dialog.

export type ConfirmTone = 'danger' | 'warning';

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
}

interface Request extends ConfirmOptions {
  resolve: (ok: boolean) => void;
}

const Ctx = createContext<((opts: ConfirmOptions) => Promise<boolean>) | null>(null);

export function useConfirm() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useConfirm outside provider');
  return c;
}

const TONE_STYLES: Record<ConfirmTone, { icon: string; button: string }> = {
  danger: {
    icon: 'border-red-400/30 bg-red-400/10 text-red-400',
    button: 'border border-red-400/40 bg-red-400/15 text-red-300 hover:bg-red-400/25',
  },
  warning: {
    icon: 'border-amber-400/30 bg-amber-400/10 text-amber-400',
    button: 'border border-amber-400/40 bg-amber-400/15 text-amber-300 hover:bg-amber-400/25',
  },
};

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<Request | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const overlayRef = useGsapOverlay<HTMLDivElement>(request !== null);
  useFocusTrap(dialogRef, request !== null);

  const confirm = useCallback((opts: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setRequest({ ...opts, resolve });
    });
  }, []);

  const settle = useCallback((ok: boolean) => {
    setRequest((r) => {
      r?.resolve(ok);
      return null;
    });
  }, []);

  useEffect(() => {
    if (!request) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && settle(false);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [request, settle]);

  const tone = request?.tone ?? 'danger';
  const styles = TONE_STYLES[tone];
  const Icon = tone === 'danger' ? Trash2 : AlertTriangle;

  return (
    <Ctx.Provider value={confirm}>
      {children}
      {request && (
        <div
          ref={overlayRef}
          className="overlay confirm-overlay"
          onMouseDown={(e) => e.target === e.currentTarget && settle(false)}
        >
          <div
            ref={dialogRef}
            tabIndex={-1}
            className="modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
          >
            <button className="modal-close" onClick={() => settle(false)} aria-label="Cancel">
              <X size={17} />
            </button>
            <div
              className={`mb-4 grid h-10 w-10 place-items-center rounded-xl border ${styles.icon}`}
            >
              <Icon size={18} />
            </div>
            <h2 id="confirm-title">{request.title}</h2>
            {request.message && <p className="whitespace-pre-line">{request.message}</p>}
            <div className="modal-actions">
              <button className="btn" onClick={() => settle(false)}>
                {request.cancelLabel ?? 'Cancel'}
              </button>
              <button
                className={`btn !min-h-[38px] !px-3 !text-[12px] ${styles.button}`}
                onClick={() => settle(true)}
                autoFocus
              >
                {request.confirmLabel ?? 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </Ctx.Provider>
  );
}
