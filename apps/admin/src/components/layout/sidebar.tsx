'use client';

import { LogOut, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { BrandMark } from '@/components/layout/brand-mark';
import { useAuth, usePermissions } from '@/lib/auth-context';
import { cn } from '@/lib/cn';
import { NAV_ITEMS } from '@/lib/nav-items';

export interface SidebarStatusSummary {
  mongoOk?: boolean;
  redisOk?: boolean;
  telegramOk?: boolean;
}

interface SidebarProps {
  statusSummary?: SidebarStatusSummary;
  onLogout?: () => void;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/[\s_]+/)
    .filter(Boolean);
  if (parts.length === 0) return 'OP';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
}

function statusDotClass(ok: boolean | undefined): string {
  if (ok === true) return 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]';
  if (ok === false) return 'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.7)]';
  return 'bg-slate-500';
}

export function Sidebar({
  statusSummary,
  onLogout,
  mobileOpen = false,
  onMobileClose,
}: SidebarProps = {}) {
  const pathname = usePathname();
  const { staff } = useAuth();
  const { can, canAny } = usePermissions();

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onMobileClose?.();
      }
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileOpen, onMobileClose]);

  const visibleItems = NAV_ITEMS.filter((item) =>
    item.anyPermissions
      ? canAny(item.anyPermissions)
      : item.permission
        ? can(item.permission)
        : true,
  );

  return (
    <>
      {mobileOpen && (
        <div
          aria-hidden="true"
          data-testid="sidebar-backdrop"
          onClick={onMobileClose}
          className="fixed inset-0 z-30 bg-slate-950/75 backdrop-blur-sm transition-opacity lg:hidden"
        />
      )}

      <aside
        aria-label="Sidebar navigation"
        className={cn(
          'admin-sidebar-rail fixed inset-y-0 left-0 z-40 flex w-64 max-w-[85vw] shrink-0 flex-col border-r border-border bg-rail text-slate-200 transition-transform duration-200 ease-out lg:sticky lg:top-0 lg:z-auto lg:h-screen lg:max-w-none lg:translate-x-0',
          mobileOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full',
        )}
      >
        <div className="flex h-16 items-center justify-between gap-2 border-b border-border px-4">
          <div className="flex min-w-0 items-center gap-3">
            <BrandMark className="h-9 w-9 rounded-xl shadow-[0_0_20px_-6px_rgba(34,211,238,0.65)]" />
            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-1.5">
                <p className="truncate text-sm font-semibold tracking-tight text-ink">DSDukan Pro</p>
                <span className="rounded-full border border-emerald-500/30 bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-emerald-400">
                  OPS
                </span>
              </div>
              <p className="truncate text-[11px] text-slate-400">Telegram Commerce Hub</p>
            </div>
          </div>

          {onMobileClose && (
            <button
              type="button"
              aria-label="Close navigation menu"
              onClick={onMobileClose}
              className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-ink lg:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-4">
          <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
            MANAGEMENT
          </p>

          <nav aria-label="Primary navigation" className="space-y-1">
            {visibleItems.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => onMobileClose?.()}
                  className={cn(
                    'group flex items-center gap-3 rounded-xl border px-3 py-2.5 text-sm font-medium transition-all',
                    active
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-400 shadow-[inset_0_0_16px_-8px_rgba(34,197,94,0.45)]'
                      : 'border-transparent text-slate-400 hover:bg-slate-800/50 hover:text-slate-100',
                  )}
                >
                  <Icon
                    className={cn(
                      'h-4 w-4 shrink-0 transition-colors',
                      active ? 'text-emerald-400' : 'text-slate-400 group-hover:text-slate-200',
                    )}
                  />
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2.5 border-t border-border p-3">
          <div className="flex items-center justify-between rounded-xl border border-border bg-[#0A0F1B] px-3 py-2 text-[11px]">
            <span className="flex items-center gap-1.5 text-slate-300">
              <span className={cn('h-1.5 w-1.5 rounded-full', statusDotClass(statusSummary?.telegramOk))} />
              Telegram
            </span>
            <span className="flex items-center gap-1.5 text-slate-300">
              <span className={cn('h-1.5 w-1.5 rounded-full', statusDotClass(statusSummary?.mongoOk))} />
              MongoDB
            </span>
            <span className="flex items-center gap-1.5 text-slate-300">
              <span className={cn('h-1.5 w-1.5 rounded-full', statusDotClass(statusSummary?.redisOk))} />
              Redis
            </span>
          </div>

          {staff && (
            <div className="flex items-center gap-2.5 rounded-xl border border-border bg-[#0A0F1B] p-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-cyan-500 text-xs font-bold text-slate-950">
                {getInitials(staff.name)}
              </span>
              <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate text-xs font-semibold text-ink">{staff.name}</p>
                <p className="truncate text-[11px] text-slate-400">{staff.email}</p>
              </div>
              {onLogout && (
                <button
                  type="button"
                  aria-label="Quick sign out"
                  title="Sign out"
                  onClick={onLogout}
                  className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-ink"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
