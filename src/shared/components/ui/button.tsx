import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from './utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-[calc(13px_*_var(--font-scale,_1))] font-medium transition-[color,background-color,border-color,box-shadow,translate,scale,opacity] duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50 disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        default:
          'bg-[var(--accent)] text-[var(--bg)] hover:-translate-y-px hover:opacity-90 hover:shadow-md active:translate-y-0 active:scale-[0.97]',
        outline:
          'border border-[var(--line)] bg-transparent hover:-translate-y-px hover:bg-[var(--surface-soft)] active:scale-[0.97]',
        ghost: 'hover:-translate-y-px hover:bg-[var(--surface-soft)] active:scale-[0.97]',
        destructive:
          'bg-[var(--danger)]/15 text-[var(--danger)] hover:-translate-y-px hover:bg-[var(--danger)]/25 active:scale-[0.97]',
      },
      size: {
        default: 'h-9 px-4',
        sm: 'h-8 px-3 text-[calc(12px_*_var(--font-scale,_1))]',
        icon: 'h-8 w-8',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button ref={ref} className={cn(buttonVariants({ variant, size, className }))} {...props} />
  )
);
Button.displayName = 'Button';

export { Button, buttonVariants };
