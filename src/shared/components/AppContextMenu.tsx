import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ComponentType, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';

export type ContextMenuIcon = ComponentType<{ size?: number | string }>;

export type ContextMenuEntry =
  | {
      type: 'item';
      id: string;
      label: string;
      icon?: ContextMenuIcon;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void;
    }
  | { type: 'divider' }
  | { type: 'label'; label: string };

export interface ContextMenuRequest {
  x: number;
  y: number;
  title?: string;
  font?: string;
  items: ContextMenuEntry[];
}

export const contextMenuItem = (
  id: string,
  label: string,
  onSelect: () => void,
  options?: Partial<Extract<ContextMenuEntry, { type: 'item' }>>
): ContextMenuEntry => ({ type: 'item', id, label, onSelect, ...options });
export const contextMenuDivider: ContextMenuEntry = { type: 'divider' };
export const contextMenuLabel = (label: string): ContextMenuEntry => ({ type: 'label', label });

interface ContextMenuApi {
  open: (request: ContextMenuRequest) => void;
  close: () => void;
}

const Ctx = createContext<ContextMenuApi | null>(null);

export function useContextMenu() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useContextMenu outside provider');
  return ctx;
}

export function ContextMenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<ContextMenuRequest | null>(null);
  const open = useCallback((request: ContextMenuRequest) => setMenu(request), []);
  const close = useCallback(() => setMenu(null), []);
  const value = useMemo(() => ({ open, close }), [open, close]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {menu && <ContextMenu menu={menu} onClose={close} />}
    </Ctx.Provider>
  );
}

function ContextMenu({ menu, onClose }: { menu: ContextMenuRequest; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: menu.x, top: menu.y });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPosition({
      left: Math.max(8, Math.min(menu.x, window.innerWidth - rect.width - 8)),
      top: Math.max(8, Math.min(menu.y, window.innerHeight - rect.height - 8)),
    });
  }, [menu]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [onClose]);

  useEffect(() => {
    const first = ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)');
    first?.focus({ preventScroll: true });
  }, [menu]);

  const activate = (item: Extract<ContextMenuEntry, { type: 'item' }>) => {
    if (item.disabled) return;
    onClose();
    item.onSelect();
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const buttons = Array.from(
      ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []
    );
    if (buttons.length === 0) return;
    event.preventDefault();
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? buttons.length - 1
          : event.key === 'ArrowDown'
            ? (current + 1) % buttons.length
            : (current - 1 + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };

  return (
    <div
      ref={ref}
      className="context-menu"
      style={
        {
          left: position.left,
          top: position.top,
          '--menu-font': menu.font ?? 'var(--ui-font)',
        } as React.CSSProperties
      }
      role="menu"
      aria-label={menu.title ?? 'Context menu'}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {menu.title && (
        <div
          className="context-label"
          style={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            textTransform: 'none',
            letterSpacing: 0,
          }}
          title={menu.title}
        >
          {menu.title}
        </div>
      )}
      {menu.items.map((entry, index) => {
        if (entry.type === 'divider')
          return <div key={`divider-${index}`} className="context-divider" />;
        if (entry.type === 'label')
          return (
            <div key={`label-${index}`} className="context-label">
              {entry.label}
            </div>
          );
        const Icon = entry.icon;
        return (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            className={entry.danger ? 'danger' : undefined}
            disabled={entry.disabled}
            onClick={() => activate(entry)}
          >
            {Icon && <Icon size={15} />}
            <span>{entry.label}</span>
          </button>
        );
      })}
    </div>
  );
}
