'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut, Menu, RefreshCw, Shield } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Sidebar } from '@/components/layout/sidebar';
import { TotpSetupDialog } from '@/components/staff/totp-setup-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/cn';

interface HealthStatus {
  status: string;
  mongoReplicaSet: string;
  redis: string;
}

const ROUTE_HEADERS: Array<{ prefix: string; title: string; subtitle: string }> = [
  {
    prefix: '/overview',
    title: 'Operations Command Hub',
    subtitle: 'Real-time store telemetry, catalog readiness, and ledger health',
  },
  {
    prefix: '/catalog',
    title: 'Product Catalog & Pricing',
    subtitle: 'Categories, games, variants, FSM schemas, and USDT packages',
  },
  {
    prefix: '/staff',
    title: 'Staff & Access Control',
    subtitle: 'Role-based permissions, Telegram operator IDs, and refund caps',
  },
  {
    prefix: '/audit-logs',
    title: 'Audit Logs Trail',
    subtitle: 'Immutable administrative ledger with before/after snapshots',
  },
  {
    prefix: '/payments',
    title: 'Payments & Deposits',
    subtitle: 'Live Binance Pay, Bybit Pay, and BEP-20 deposits and reconciliation exceptions',
  },
  {
    prefix: '/payment-settings',
    title: 'Payment Settings',
    subtitle: 'Receiving addresses, USDT deposit thresholds, verification windows, and payment gateways',
  },
  {
    prefix: '/settings',
    title: 'System Settings',
    subtitle: 'Maintenance mode, fulfillment SLAs, support controls, and system integrations',
  },
  {
    prefix: '/leaderboard',
    title: 'Customer Leaderboard & Loyalty',
    subtitle: 'Monthly rankings by spend, orders, profit, and VIP status',
  },
  {
    prefix: '/referrals',
    title: 'Referral Management',
    subtitle: 'Active referrers, commission tiers, referral trees, and payout audit trail',
  },
  {
    prefix: '/users',
    title: 'Customer Directory',
    subtitle: 'Telegram user profiles, USDT wallets, and account controls',
  },
  {
    prefix: '/stock',
    title: 'Encrypted Stock Vault',
    subtitle: 'Auto-stock inventory batches and delivery credentials',
  },
  {
    prefix: '/orders',
    title: 'Orders & Fulfillment',
    subtitle: 'Live order queue, manual claims, and automated delivery tracking',
  },
  {
    prefix: '/fulfillment-groups',
    title: 'Order Bots & Routing',
    subtitle: 'Connected Telegram bots, fulfillment groups, and manual order routing',
  },
  {
    prefix: '/support',
    title: 'Customer Support',
    subtitle: 'Ticket queue, customer replies, and support operations',
  },
  {
    prefix: '/announcements',
    title: 'Announcements & Offers',
    subtitle: 'Broadcast offers, banner promos, and notices to Telegram customers',
  },
  {
    prefix: '/announcements',
    title: 'Announcements & Offers',
    subtitle: 'Broadcast promotional offers, banners, and important notices via Telegram bot',
  },
];

function resolvePageHeader(pathname: string): { title: string; subtitle: string } {
  const match = ROUTE_HEADERS.find(
    (entry) => pathname === entry.prefix || pathname.startsWith(`${entry.prefix}/`),
  );
  return (
    match ?? {
      title: 'DSDukan Pro Console',
      subtitle: 'Telegram Commerce Operations Control Plane',
    }
  );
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

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { staff, isLoading, logout } = useAuth();
  const [totpOpen, setTotpOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  const healthQuery = useQuery({
    queryKey: ['health'],
    enabled: Boolean(staff),
    queryFn: () => apiFetch<HealthStatus>('/health'),
  });

  useEffect(() => {
    if (!isLoading && !staff) {
      router.replace('/login');
    }
  }, [isLoading, staff, router]);

  const handleLogout = async () => {
    await logout();
    router.replace('/login');
  };

  const handleSync = () => {
    void queryClient.invalidateQueries();
    void healthQuery.refetch();
  };

  if (isLoading || !staff) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas text-sm text-muted">
        Verifying session...
      </div>
    );
  }

  const headerInfo = resolvePageHeader(pathname);
  const statusSummary = {
    mongoOk: healthQuery.data
      ? healthQuery.data.status === 'ok'
      : healthQuery.isError
        ? false
        : undefined,
    redisOk: healthQuery.data
      ? healthQuery.data.redis === 'ok'
      : healthQuery.isError
        ? false
        : undefined,
    telegramOk: healthQuery.data
      ? healthQuery.data.status === 'ok'
      : healthQuery.isError
        ? false
        : undefined,
  };

  return (
    <div className="flex min-h-screen bg-canvas text-ink">
      <Sidebar
        statusSummary={statusSummary}
        onLogout={() => void handleLogout()}
        mobileOpen={mobileNavOpen}
        onMobileClose={() => setMobileNavOpen(false)}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-2 border-b border-border bg-[#0B101D]/95 px-3 backdrop-blur sm:h-16 sm:gap-4 sm:px-5 lg:px-6">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              aria-label="Open navigation menu"
              aria-expanded={mobileNavOpen}
              onClick={() => setMobileNavOpen(true)}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-[#0A0F1B] text-slate-200 transition-colors hover:bg-slate-800 hover:text-ink lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-ink">{headerInfo.title}</h2>
              <p className="hidden truncate text-xs text-muted md:block">{headerInfo.subtitle}</p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            <Button
              variant="outline"
              size="sm"
              aria-label="Real-time Sync"
              onClick={handleSync}
              disabled={healthQuery.isFetching}
              className="px-2 sm:px-3"
            >
              <RefreshCw
                className={cn('h-3.5 w-3.5 text-cyan-400', healthQuery.isFetching && 'animate-spin')}
              />
              <span className="hidden md:inline">Real-time Sync</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              aria-label={staff.isTotpEnabled ? '2FA Active' : 'Setup 2FA'}
              className={cn(
                'px-2 sm:px-3',
                staff.isTotpEnabled &&
                  'border-emerald-500/30 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20',
              )}
              onClick={() => setTotpOpen(true)}
            >
              <Shield className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">
                {staff.isTotpEnabled ? '2FA Active' : 'Setup 2FA'}
              </span>
            </Button>

            <div className="hidden items-center gap-2 rounded-xl border border-border bg-[#0A0F1B] px-2.5 py-1 xl:flex">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-cyan-500 text-[10px] font-bold text-slate-950">
                {getInitials(staff.name)}
              </span>
              <span className="text-xs font-medium text-ink">{staff.name}</span>
              <Badge variant="info">{staff.role}</Badge>
            </div>

            <Button
              variant="ghost"
              size="sm"
              aria-label="Sign out"
              onClick={() => void handleLogout()}
              className="px-2 sm:px-3"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </header>

        <main className="admin-main-shell flex-1 p-3 sm:p-5 lg:p-6">{children}</main>
      </div>

      <TotpSetupDialog open={totpOpen} onOpenChange={setTotpOpen} />
    </div>
  );
}
