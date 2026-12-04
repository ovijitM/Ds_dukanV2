import * as React from 'react';
import { cn } from '@/lib/cn';

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, children, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(
      'flex h-9 w-full rounded-xl border border-border bg-[#0B1120] px-3 py-1.5 text-sm text-ink placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60 disabled:cursor-not-allowed disabled:bg-slate-900/60 disabled:text-slate-500',
      className,
    )}
    {...props}
  >
    {children}
  </select>
));
Select.displayName = 'Select';
