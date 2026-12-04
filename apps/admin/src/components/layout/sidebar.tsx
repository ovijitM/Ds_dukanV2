'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { usePermissions } from '@/lib/auth-context';
import { cn } from '@/lib/cn';
import { NAV_ITEMS } from '@/lib/nav-items';

export function Sidebar() {
  const pathname = usePathname();
  const { can } = usePermissions();

  const visibleItems = NAV_ITEMS.filter((item) => can(item.permission));

  return (
    <aside className="flex w-60 shrink-0 flex-col bg-rail text-slate-200">
      <div className="flex h-14 items-center gap-2.5 border-b border-slate-800 px-5">
        <span className="flex h-7 w-7 items-center justify-center rounded-md bg-cobalt text-white">
          <ShieldCheck className="h-4 w-4" />
        </span>
        <div className="leading-tight">
          <p className="text-sm font-semibold text-white">DSDukan Ops</p>
          <p className="text-[11px] text-slate-400">Admin Console</p>
        </div>
      </div>

      <nav aria-label="Primary navigation" className="flex-1 space-y-1 p-3">
        {visibleItems.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                'flex items-center gap-3 rounded-md border-l-2 px-3 py-2 text-sm font-medium transition-colors',
                active
                  ? 'border-cobalt bg-slate-800/80 text-white'
                  : 'border-transparent text-slate-300 hover:bg-slate-800/40 hover:text-white',
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
