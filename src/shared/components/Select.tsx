import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '../utilities/core';

// Shared dropdown surface — use for bespoke menus so every popup matches.
export const dropdownMenuSurfaceClass =
  'rounded-xl border border-[var(--line)] bg-[var(--bg)] shadow-2xl';

export interface SelectOption {
  value: string;
  label: ReactNode;
  description?: string;
  icon?: ComponentType<{ size?: number | string; className?: string }>;
  tone?: 'default' | 'danger';
  disabled?: boolean;
}

interface MenuPos {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

const GAP = 6;
const MIN_MENU_HEIGHT = 96;
const MAX_MENU_HEIGHT = 280;

export function Select({
  value,
  options,
  onChange,
  placeholder = 'Select…',
  disabled = false,
  size = 'md',
  className,
  'aria-label': ariaLabel,
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: ReactNode;
  disabled?: boolean;
  size?: 'md' | 'sm';
  className?: string;
  'aria-label'?: string;
}) {
  const baseId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [pos, setPos] = useState<MenuPos | null>(null);

  const selected = options.find((o) => o.value === value);
  const enabledOptions = options.map((o, i) => ({ o, i })).filter(({ o }) => !o.disabled);

  const updatePos = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - r.bottom - GAP - 8;
    const spaceAbove = r.top - GAP - 8;
    const up = spaceBelow < 180 && spaceAbove > spaceBelow;
    const avail = Math.max(MIN_MENU_HEIGHT, up ? spaceAbove : spaceBelow);
    setPos({
      top: up ? undefined : r.bottom + GAP,
      bottom: up ? window.innerHeight - r.top + GAP : undefined,
      left: r.left,
      width: r.width,
      maxHeight: Math.min(MAX_MENU_HEIGHT, avail),
    });
  }, []);

  const openMenu = useCallback(
    (idx?: number) => {
      if (disabled) return;
      updatePos();
      setOpen(true);
      const selectedEntry = enabledOptions.find(({ o }) => o.value === value);
      setActiveIdx(idx ?? selectedEntry?.i ?? enabledOptions[0]?.i ?? -1);
    },
    [disabled, updatePos, value, enabledOptions]
  );

  const closeMenu = useCallback((refocus = false) => {
    setOpen(false);
    setActiveIdx(-1);
    if (refocus) triggerRef.current?.focus({ preventScroll: true });
  }, []);

  const choose = useCallback(
    (opt: SelectOption) => {
      if (opt.disabled) return;
      onChange(opt.value);
      closeMenu(true);
    },
    [onChange, closeMenu]
  );

  // Re-anchor on scroll/resize and dismiss on outside interaction.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (rootRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      closeMenu();
    };
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      updatePos();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeMenu(true);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', updatePos);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', updatePos);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, closeMenu, updatePos]);

  // Keep the keyboard-highlighted option visible.
  useEffect(() => {
    if (!open || activeIdx < 0) return;
    menuRef.current
      ?.querySelector(`[data-idx="${activeIdx}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIdx]);

  const onTriggerKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        openMenu(enabledOptions[enabledOptions.length - 1]?.i ?? 0);
      }
      return;
    }
    const count = enabledOptions.length;
    if (count === 0) return;
    const cur = enabledOptions.findIndex(({ i }) => i === activeIdx);
    const move = (dir: 1 | -1) => {
      e.preventDefault();
      const next = enabledOptions[(cur + dir + count) % count];
      if (next) setActiveIdx(next.i);
    };
    switch (e.key) {
      case 'ArrowDown':
        move(1);
        break;
      case 'ArrowUp':
        move(-1);
        break;
      case 'Home':
        e.preventDefault();
        setActiveIdx(enabledOptions[0].i);
        break;
      case 'End':
        e.preventDefault();
        setActiveIdx(enabledOptions[count - 1].i);
        break;
      case 'Enter':
      case ' ': {
        e.preventDefault();
        const opt = options[activeIdx];
        if (opt) choose(opt);
        break;
      }
      case 'Escape':
        e.preventDefault();
        closeMenu(true);
        break;
    }
  };

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        aria-activedescendant={open && activeIdx >= 0 ? `${baseId}-opt-${activeIdx}` : undefined}
        onClick={() => (open ? closeMenu(true) : openMenu())}
        onKeyDown={onTriggerKeyDown}
        className={cn(
          'flex w-full items-center justify-between gap-2 rounded-[9px] border border-white/[0.12] bg-white/[0.05] px-3 py-2 text-left text-[calc(13px_*_var(--font-scale,_1))] text-[var(--text)] backdrop-blur-[14px] transition-[border-color,background,box-shadow,translate] duration-150 ease-out',
          'hover:-translate-y-px hover:border-white/[0.22] hover:bg-white/[0.08] active:scale-[0.99]',
          'focus-visible:border-[var(--accent)] focus-visible:bg-white/[0.08] focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--accent)_22%,transparent)]',
          open && 'border-[var(--accent)] bg-white/[0.08]',
          disabled && 'cursor-default opacity-55 hover:border-white/[0.12] hover:bg-white/[0.05]',
          size === 'sm' && 'min-h-0 rounded-md px-2 py-1 text-[calc(12px_*_var(--font-scale,_1))]'
        )}
      >
        <span className={cn('min-w-0 flex-1 truncate', !selected && 'text-[var(--muted)]')}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown
          size={size === 'sm' ? 13 : 15}
          className={cn(
            'shrink-0 text-[var(--muted)] transition-transform duration-150',
            open && 'rotate-180 text-[var(--text)]'
          )}
        />
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label={ariaLabel}
            className={cn(
              'fixed z-[70] overflow-y-auto overscroll-contain p-1',
              dropdownMenuSurfaceClass
            )}
            style={{
              top: pos.top,
              bottom: pos.bottom,
              left: pos.left,
              width: pos.width,
              maxHeight: pos.maxHeight,
            }}
          >
            {options.length === 0 && (
              <div className="px-2.5 py-2.5 text-center text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
                {placeholder}
              </div>
            )}
            {options.map((opt, i) => {
              const isSelected = opt.value === value;
              const isActive = i === activeIdx;
              return (
                <div
                  key={opt.value}
                  id={`${baseId}-opt-${i}`}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={opt.disabled || undefined}
                  data-idx={i}
                  onClick={() => choose(opt)}
                  onMouseEnter={() => !opt.disabled && setActiveIdx(i)}
                  className={cn(
                    'group flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-[calc(12.5px_*_var(--font-scale,_1))] text-[var(--text)] transition-[background-color,translate] duration-150 ease-out hover:translate-x-0.5',
                    opt.disabled && 'cursor-default opacity-45',
                    isActive && !opt.disabled && 'bg-white/[0.07]',
                    !isActive && !opt.disabled && 'hover:bg-white/[0.05]',
                    opt.tone === 'danger' && 'bg-red-400/[0.04]'
                  )}
                >
                  {opt.icon && (
                    <span
                      className={cn(
                        'grid h-6 w-6 shrink-0 place-items-center rounded-md border transition-transform duration-200 ease-out group-hover:scale-110',
                        opt.tone === 'danger'
                          ? 'border-red-400/30 bg-red-400/10 text-red-400'
                          : 'border-[var(--line)] text-[var(--muted)]'
                      )}
                    >
                      <opt.icon size={13} />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className={cn('block truncate', opt.tone === 'danger' && 'text-red-300')}>
                      {opt.label}
                    </span>
                    {opt.description && (
                      <span className="mt-0.5 block truncate text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
                        {opt.description}
                      </span>
                    )}
                  </span>
                  {isSelected && (
                    <Check size={14} strokeWidth={2.5} className="shrink-0 text-[var(--accent)]" />
                  )}
                </div>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
}
