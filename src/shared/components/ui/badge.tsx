import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from './utils';

const badgeVariants = cva(
  'inline-flex items-center rounded-md border px-2 py-0.5 text-[calc(10px_*_var(--font-scale,_1))] font-semibold uppercase tracking-wide',
  {
    variants: {
      variant: {
        default: 'border-[var(--accent)]/30 bg-[var(--accent)]/10 text-[var(--accent)]',
        secondary: 'border-[var(--line)] bg-[var(--surface-soft)] text-[var(--muted)]',
        destructive: 'border-[var(--danger)]/40 bg-[var(--danger)]/10 text-[var(--danger)]',
        outline: 'border-[var(--line)] text-[var(--muted)]',
      },
    },
    defaultVariants: { variant: 'default' },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
