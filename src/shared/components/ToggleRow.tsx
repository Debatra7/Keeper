import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../utilities/core';

// Standard toggle row: icon chip + title (+ optional state pill) + description
// on the left, switch on the right. Used by the sync badge popover, sync
// diagnostics, checkpoint schedule, and profile privacy settings.

type Tone = 'success' | 'info' | 'accent' | 'warning';

const TONE_ICON: Record<Tone, string> = {
  success: 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300',
  info: 'border-sky-400/25 bg-sky-400/10 text-sky-300',
  accent: 'border-violet-400/25 bg-violet-400/10 text-violet-300',
  warning: 'border-amber-400/25 bg-amber-400/10 text-amber-300',
};

const TONE_BADGE: Record<Tone, string> = {
  success: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
  info: 'border-sky-400/30 bg-sky-400/10 text-sky-300',
  accent: 'border-violet-400/30 bg-violet-400/10 text-violet-300',
  warning: 'border-amber-400/30 bg-amber-400/10 text-amber-300',
};

const MUTED_CHIP = 'border-[var(--line)] bg-white/[0.04] text-[var(--muted)]';
const MUTED_BADGE = 'border-white/10 bg-white/[0.04] text-[var(--muted)]';

export function ToggleRow({
  icon: Icon,
  title,
  description,
  checked,
  onChange,
  disabled,
  badge,
  active,
  tone = 'accent',
  className,
}: {
  icon?: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Small uppercase state pill next to the title (e.g. "On", "Locked"). */
  badge?: string;
  /** Visual on-state; defaults to `checked` (differs when a row is locked). */
  active?: boolean;
  tone?: Tone;
  className?: string;
}) {
  const on = active ?? checked;
  const label = typeof title === 'string' ? `Toggle ${title.toLowerCase()}` : 'Toggle setting';
  return (
    <div className={cn('toggle-row', className)}>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {Icon && (
          <span
            className={cn(
              'grid h-8 w-8 shrink-0 place-items-center rounded-lg border',
              on ? TONE_ICON[tone] : MUTED_CHIP
            )}
          >
            <Icon size={15} />
          </span>
        )}
        <div className="min-w-0">
          <strong className="flex items-center gap-2">
            {title}
            {badge && (
              <span
                className={cn(
                  'rounded-full border px-1.5 py-px text-[calc(9px_*_var(--font-scale,_1))] font-semibold uppercase tracking-wide',
                  on ? TONE_BADGE[tone] : MUTED_BADGE
                )}
              >
                {badge}
              </span>
            )}
          </strong>
          {description && <small>{description}</small>}
        </div>
      </div>
      <label className="switch-toggle" aria-label={label}>
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="switch-slider" />
      </label>
    </div>
  );
}
