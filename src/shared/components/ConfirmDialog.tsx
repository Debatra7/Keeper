import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AlertTriangle, Info, Trash2, X } from 'lucide-react';
import { SlideToConfirm } from './SlideToConfirm';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useGsapOverlay } from '../hooks/useGsap';

// Promise-based confirmation + alert dialogs — replace window.confirm /
// window.alert so messages get a styled, accessible prompt instead of a
// blocking native dialog.

export type ConfirmTone = 'danger' | 'warning';
export type DialogTone = ConfirmTone | 'info';

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
  /** Require dragging the confirm control instead of a single click. */
  slideToConfirm?: boolean;
}

export interface AlertOptions {
  title: string;
  message?: string;
  okLabel?: string;
  tone?: DialogTone;
}

interface Request {
  kind: 'confirm' | 'alert';
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  okLabel?: string;
  tone?: DialogTone;
  slideToConfirm?: boolean;
  resolve: (ok: boolean) => void;
}

const Ctx = createContext<{
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
  alert: (opts: AlertOptions) => Promise<void>;
} | null>(null);

export function useConfirm() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useConfirm outside provider');
  return c.confirm;
}

export function useAlert() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAlert outside provider');
  return c.alert;
}

const TONE_STYLES: Record<DialogTone, { icon: string; button: string }> = {
  danger: {
    icon: 'border-red-400/30 bg-red-400/10 text-red-400',
    button: 'border border-red-400/40 bg-red-400/15 text-red-300 hover:bg-red-400/25',
  },
  warning: {
    icon: 'border-amber-400/30 bg-amber-400/10 text-amber-400',
    button: 'border border-amber-400/40 bg-amber-400/15 text-amber-300 hover:bg-amber-400/25',
  },
  info: {
    icon: 'border-sky-400/30 bg-sky-400/10 text-sky-400',
    button: 'border border-sky-400/40 bg-sky-400/15 text-sky-300 hover:bg-sky-400/25',
  },
};

const ICONS: Record<DialogTone, typeof Trash2> = {
  danger: Trash2,
  warning: AlertTriangle,
  info: Info,
};

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<Request | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const overlayRef = useGsapOverlay<HTMLDivElement>(request !== null);
  useFocusTrap(dialogRef, request !== null);

  const confirm = useCallback((opts: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setRequest({ kind: 'confirm', ...opts, resolve });
    });
  }, []);

  const alert = useCallback((opts: AlertOptions) => {
    return new Promise<void>((resolve) => {
      setRequest({
        kind: 'alert',
        ...opts,
        resolve: () => resolve(),
      });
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

  const tone = request?.tone ?? (request?.kind === 'alert' ? 'info' : 'danger');
  const styles = TONE_STYLES[tone];
  const Icon = ICONS[tone];

  return (
    <Ctx.Provider value={{ confirm, alert }}>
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
            {request.kind === 'confirm' && (
              <button className="modal-close" onClick={() => settle(false)} aria-label="Cancel">
                <X size={17} />
              </button>
            )}
            <div
              className={`mb-4 grid h-10 w-10 place-items-center rounded-xl border ${styles.icon}`}
            >
              <Icon size={18} />
            </div>
            <h2 id="confirm-title">{request.title}</h2>
            {request.message && <p className="whitespace-pre-line">{request.message}</p>}
            {request.kind === 'confirm' && request.slideToConfirm ? (
              <>
                <div className="mt-4">
                  <SlideToConfirm
                    label={request.confirmLabel ?? 'Slide to confirm'}
                    onConfirm={() => settle(true)}
                  />
                </div>
                <div className="modal-actions">
                  <button className="btn" onClick={() => settle(false)}>
                    {request.cancelLabel ?? 'Cancel'}
                  </button>
                </div>
              </>
            ) : (
              <div className="modal-actions">
                {request.kind === 'confirm' && (
                  <button className="btn" onClick={() => settle(false)}>
                    {request.cancelLabel ?? 'Cancel'}
                  </button>
                )}
                <button
                  className={`btn !min-h-[38px] !px-3 !text-[calc(12px_*_var(--font-scale,_1))] ${styles.button}`}
                  onClick={() => settle(true)}
                  autoFocus
                >
                  {request.kind === 'alert'
                    ? (request.okLabel ?? 'OK')
                    : (request.confirmLabel ?? 'Confirm')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </Ctx.Provider>
  );
}
