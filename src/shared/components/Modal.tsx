import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { cn } from '../utilities/core';
import { useGsapOverlay } from '../hooks/useGsap';

export function Modal({
  open,
  onClose,
  title,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  wide?: boolean;
}) {
  const overlayRef = useGsapOverlay<HTMLDivElement>(open);
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div
      ref={overlayRef}
      className="fixed inset-0 z-50 grid place-items-center bg-black/55 p-4 backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      role="dialog"
      aria-modal="true"
    >
      <div
        className={cn(
          'panel w-full max-h-[85vh] overflow-y-auto p-5',
          wide ? 'max-w-2xl' : 'max-w-md'
        )}
      >
        {title && (
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-[calc(15px_*_var(--font-scale,_1))] font-semibold">{title}</h2>
            <button className="btn ghost !min-h-8 !px-2" onClick={onClose} aria-label="Close">
              <X size={16} />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
