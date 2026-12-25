'use client';

import { OverviewRange, Permission, StaffRole } from '@dsdukan/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Boxes,
  Clock,
  CreditCard,
  DollarSign,
  FolderTree,
  KeyRound,
  LifeBuoy,
  RefreshCw,
  ShoppingBag,
  TrendingUp,
  UserCheck,
  Wallet,
  Workflow,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { LowStockAlertsCard } from '@/components/overview/low-stock-alerts-card';
import { OrderMixCharts } from '@/components/overview/order-mix-charts';
import { OrdersVolumeChart } from '@/components/overview/orders-volume-chart';
import type { OverviewAnalyticsResponse } from '@/components/overview/overview.types';
import { SalesDepositsChart } from '@/components/overview/sales-deposits-chart';
import { TopProductsChart } from '@/components/overview/top-products-chart';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { apiFetch } from '@/lib/api-client';
import { useAuth, usePermissions } from '@/lib/auth-context';
import { cn } from '@/lib/cn';

interface HealthStatus {
  status: string;
  mongoReplicaSet: string;
  redis: string;
}

const FINANCIAL_ROLES = new Set<StaffRole>([
  StaffRole.SUPER_ADMIN,
  StaffRole.MANAGER,
  StaffRole.FINANCE,
]);

const RANGE_OPTIONS: Array<{ id: OverviewRange; label: string; chartLabel: string }> = [
  { id: 'today', label: 'Today', chartLabel: 'Last 7d trend' },
  { id: '7d', label: '7d', chartLabel: 'Last 7 days' },
  { id: '14d', label: '14d', chartLabel: 'Last 14 days' },
  { id: '30d', label: '30d', chartLabel: 'Last 30 days' },
  { id: 'all', label: 'All-Time', chartLabel: 'Last 30d trend' },
];

function formatUsdtCompact(value: string | undefined): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return '0.00';
  return num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function DeltaPill({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined) return null;
  const positive = value >= 0;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums',
        positive
          ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
          : 'border-rose-500/30 bg-rose-500/15 text-rose-300',
      )}
    >
      {positive ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
      {positive ? '+' : ''}
      {value.toFixed(1)}%
    </span>
  );
}

function activityStatusVariant(status: string): 'success' | 'warning' | 'danger' | 'info' | 'default' {
  if (status === 'COMPLETED' || status === 'VERIFIED_CREDITED') return 'success';
  if (status === 'IN_PROGRESS_MANUAL' || status === 'PROCESSING_API') return 'info';
  if (status === 'QUEUED_MANUAL' || status === 'PAID' || status === 'PENDING') return 'warning';
  if (status === 'EXCEPTION' || status === 'FAILED_PENDING_REFUND' || status === 'REFUNDED' || status === 'REJECTED_NO_REFUND') {
    return 'danger';
  }
  return 'default';
}

export default function OverviewPage() {
  const { staff } = useAuth();
  const { can, canAny } = usePermissions();
  const canDashboard = can(Permission.DASHBOARD_VIEW);
  const canUploadStock = can(Permission.STOCK_UPLOAD);
  const canViewPayments = can(Permission.PAYMENTS_VIEW);
  const canManageSupport = can(Permission.SUPPORT_MANAGE);
  const canManageBots = canAny([Permission.ORDER_BOTS_MANAGE, Permission.FULFILLMENT_GROUPS_MANAGE]);

  const roleAllowsFinancials = staff ? FINANCIAL_ROLES.has(staff.role) : false;

  const [range, setRange] = useState<OverviewRange>('14d');

  const healthQuery = useQuery({
    queryKey: ['health'],
    refetchInterval: 15_000,
    queryFn: () => apiFetch<HealthStatus>('/health'),
  });

  const analyticsQuery = useQuery({
    queryKey: ['reports', 'overview', range],
    enabled: canDashboard,
    refetchInterval: 15_000,
    queryFn: () =>
      apiFetch<OverviewAnalyticsResponse>(`/reports/overview?range=${range}&lowStockThreshold=5`),
  });

  const data = analyticsQuery.data;
  const showFinancials = roleAllowsFinancials && (data ? data.includeFinancials : true);
  const isHealthy = healthQuery.data?.status === 'ok';
  const activeRangeOption = RANGE_OPTIONS.find((opt) => opt.id === range) ?? RANGE_OPTIONS[2]!;

  const quickNavLinks = [
    {
      label: 'Orders & Fulfillment',
      href: '/orders',
      icon: ShoppingBag,
      allowed: can(Permission.ORDERS_VIEW),
    },
    {
      label: 'Payments & Reconciliation',
      href: '/payments',
      icon: CreditCard,
      allowed: canViewPayments,
    },
    {
      label: 'Encrypted Stock Vault',
      href: '/stock',
      icon: KeyRound,
      allowed: canUploadStock,
    },
    {
      label: 'Customers & Wallets',
      href: '/users',
      icon: UserCheck,
      allowed: canAny([Permission.USERS_VIEW, Permission.WALLET_ADJUST_BALANCE]),
    },
    {
      label: 'Catalog',
      href: '/catalog',
      icon: FolderTree,
      allowed: can(Permission.CATALOG_MANAGE),
    },
    {
      label: 'Reports',
      href: '/reports',
      icon: BarChart3,
      allowed: can(Permission.REPORTS_VIEW_EXPORT),
    },
  ].filter((item) => item.allowed);

  const handleRefresh = () => {
    void healthQuery.refetch();
    void analyticsQuery.refetch();
  };

  return (
    <div className="space-y-5">
      {/* Compact Executive Header */}
      <section className="rounded-2xl border border-border bg-gradient-to-r from-[#0E1E22] via-[#101829] to-[#15142B] p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    healthQuery.isError ? 'bg-rose-400' : 'bg-emerald-400',
                  )}
                />
                {healthQuery.isLoading ? 'Checking cluster' : isHealthy ? 'All Systems Online' : 'Degraded'}
              </span>
              <span className="rounded-full border border-border bg-[#0A0F1B] px-2.5 py-0.5 font-mono text-[11px] text-slate-300">
                RS: {healthQuery.data?.mongoReplicaSet ?? 'rs0'}
              </span>
              <span className="rounded-full border border-border bg-[#0A0F1B] px-2.5 py-0.5 font-mono text-[11px] text-slate-300">
                Redis: {healthQuery.data?.redis ?? 'ok'}
              </span>
              {data?.operations && (
                <span className="rounded-full border border-border bg-[#0A0F1B] px-2.5 py-0.5 font-mono text-[11px] text-cyan-300">
                  Bots: {data.operations.activeOrderBots}/{data.operations.totalOrderBots} active
                </span>
              )}
            </div>

            <h1 className="text-lg font-bold tracking-tight text-ink sm:text-xl">
              {showFinancials ? 'Executive Commerce & Operations Overview' : 'Live Fulfillment & Operations Overview'}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Timeframe selector"
              className="inline-flex rounded-xl border border-border bg-[#0A0F1B] p-1 text-xs"
            >
              {RANGE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRange(opt.id)}
                  className={cn(
                    'rounded-lg px-2.5 py-1 font-medium transition-colors sm:px-3',
                    range === opt.id
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : 'text-slate-400 hover:text-slate-200',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleRefresh}
              disabled={analyticsQuery.isFetching || healthQuery.isFetching}
            >
              <RefreshCw
                className={cn(
                  'h-3.5 w-3.5 text-cyan-400',
                  (analyticsQuery.isFetching || healthQuery.isFetching) && 'animate-spin',
                )}
              />
              <span className="hidden sm:inline">Refresh</span>
            </Button>
          </div>
        </div>

        {quickNavLinks.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border/70 pt-3">
            {quickNavLinks.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-[#0B1120] px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-emerald-500/40 hover:text-emerald-300"
                >
                  <Icon className="h-3.5 w-3.5 text-slate-400" />
                  {item.label}
                </Link>
              );
            })}
          </div>
        )}
      </section>

      {/* Row 1: Financial KPI Bento (SUPER_ADMIN / MANAGER / FINANCE) */}
      {showFinancials ? (
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
          <Link href="/reports" className="block">
            <Card className="h-full border-emerald-500/25 transition-colors hover:border-emerald-500/50">
              <CardContent className="p-4 sm:p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        NET SALES
                      </p>
                      <DeltaPill value={data?.kpis?.deltas?.netRevenuePct} />
                    </div>
                    <p className="pt-0.5 font-mono text-2xl font-bold tabular-nums text-emerald-400">
                      ${formatUsdtCompact(data?.kpis?.netRevenueUsdt)}
                    </p>
                  </div>
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400">
                    <DollarSign className="h-4 w-4" />
                  </span>
                </div>
                <p className="mt-3 font-mono text-[11px] tabular-nums text-muted">
                  Gross ${formatUsdtCompact(data?.kpis?.grossRevenueUsdt)} · Refunds $
                  {formatUsdtCompact(data?.kpis?.refundedUsdt)}
                </p>
              </CardContent>
            </Card>
          </Link>

          <Link href="/reports" className="block">
            <Card className="h-full border-violet-500/25 transition-colors hover:border-violet-500/50">
              <CardContent className="p-4 sm:p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        TRUE NET PROFIT
                      </p>
                      <DeltaPill value={data?.kpis?.deltas?.trueNetProfitPct} />
                    </div>
                    <p className="pt-0.5 font-mono text-2xl font-bold tabular-nums text-violet-300">
                      ${formatUsdtCompact(data?.kpis?.trueNetProfitUsdt)}
                    </p>
                  </div>
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-violet-500/30 bg-violet-500/15 text-violet-300">
                    <TrendingUp className="h-4 w-4" />
                  </span>
                </div>
                <p className="mt-3 font-mono text-[11px] tabular-nums text-muted">
                  Margin {(data?.kpis?.profitMarginPct ?? 0).toFixed(1)}% · COGS $
                  {formatUsdtCompact(data?.kpis?.estimatedCogsUsdt)} · Ref $
                  {formatUsdtCompact(data?.kpis?.referralCommissionsUsdt)}
                </p>
              </CardContent>
            </Card>
          </Link>

          <Link href={canViewPayments ? '/payments' : '/reports'} className="block">
            <Card className="h-full border-cyan-500/25 transition-colors hover:border-cyan-500/50">
              <CardContent className="p-4 sm:p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        VERIFIED DEPOSITS
                      </p>
                      <DeltaPill value={data?.kpis?.deltas?.totalDepositsPct} />
                    </div>
                    <p className="pt-0.5 font-mono text-2xl font-bold tabular-nums text-cyan-400">
                      ${formatUsdtCompact(data?.kpis?.totalDepositsUsdt)}
                    </p>
                  </div>
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/15 text-cyan-400">
                    <Wallet className="h-4 w-4" />
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5 font-mono text-[10px] tabular-nums text-slate-300">
                  {(data?.depositMethods ?? []).map((m) => (
                    <span
                      key={m.method}
                      className="rounded-md border border-border bg-[#0B1120] px-1.5 py-0.5"
                    >
                      {m.label}: ${formatUsdtCompact(m.amountUsdt)}
                    </span>
                  ))}
                  {(data?.depositMethods ?? []).length === 0 && (
                    <span className="text-[11px] text-muted">Binance · Bybit · BEP-20</span>
                  )}
                </div>
              </CardContent>
            </Card>
          </Link>

          <Link href="/orders" className="block">
            <Card className="h-full transition-colors hover:border-sky-500/40">
              <CardContent className="p-4 sm:p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        TOTAL ORDERS
                      </p>
                      <DeltaPill value={data?.kpis?.deltas?.totalOrdersPct} />
                    </div>
                    <p className="pt-0.5 font-mono text-2xl font-bold tabular-nums text-ink">
                      {data?.kpis?.totalOrders ?? 0}
                    </p>
                  </div>
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-500/30 bg-sky-500/15 text-sky-400">
                    <ShoppingBag className="h-4 w-4" />
                  </span>
                </div>
                <p className="mt-3 text-[11px] tabular-nums text-muted">
                  <span className="text-emerald-400">{data?.kpis?.completedOrders ?? 0} done</span> ·{' '}
                  <span className="text-amber-400">{data?.kpis?.pendingOrders ?? 0} active</span> ·{' '}
                  <span className="text-rose-400">{data?.kpis?.failedOrders ?? 0} failed</span> · AOV
                  ${formatUsdtCompact(data?.kpis?.averageOrderValueUsdt)}
                </p>
              </CardContent>
            </Card>
          </Link>
        </section>
      ) : (
        /* Operations-only top KPIs for OPERATOR & SUPPORT */
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Link href="/orders" className="block">
            <Card className="h-full transition-colors hover:border-emerald-500/40">
              <CardContent className="p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  TOTAL ORDERS ({activeRangeOption.label.toUpperCase()})
                </p>
                <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-ink">
                  {data?.kpis?.totalOrders ?? 0}
                </p>
                <p className="mt-2 text-xs text-muted">
                  {data?.kpis?.completedOrders ?? 0} completed · {data?.kpis?.pendingOrders ?? 0}{' '}
                  active
                </p>
              </CardContent>
            </Card>
          </Link>

          <Link href="/orders" className="block">
            <Card className="h-full border-amber-500/30 transition-colors hover:border-amber-500/50">
              <CardContent className="p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  MANUAL QUEUE
                </p>
                <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-400">
                  {data?.operations?.queuedManualOrders ?? 0}
                </p>
                <p className="mt-2 text-xs text-muted">
                  {data?.operations?.inProgressManualOrders ?? 0} claimed in progress
                </p>
              </CardContent>
            </Card>
          </Link>

          <Link href="/support" className="block">
            <Card className="h-full transition-colors hover:border-cyan-500/40">
              <CardContent className="p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  OPEN TICKETS
                </p>
                <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-cyan-400">
                  {data?.operations?.openSupportTickets ?? 0}
                </p>
                <p className="mt-2 text-xs text-muted">Active customer support threads</p>
              </CardContent>
            </Card>
          </Link>

          <Card className="h-full">
            <CardContent className="p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                AUTO-STOCK INVENTORY
              </p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-400">
                {data?.stockHealth?.totalAvailableUnits ?? 0}
              </p>
              <p className="mt-2 text-xs text-muted">
                {data?.stockHealth?.outOfStockCount ?? 0} out · {data?.stockHealth?.lowStockCount ?? 0}{' '}
                low stock
              </p>
            </CardContent>
          </Card>
        </section>
      )}

      {/* Row 2: Live Needs Attention & Operations Status Strip */}
      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Link href="/orders" className="block">
          <Card
            className={cn(
              'h-full transition-colors hover:border-amber-500/50',
              ((data?.operations?.queuedManualOrders ?? 0) > 0 ||
                (data?.operations?.slaWarnedOrders ?? 0) > 0) &&
                'border-amber-500/35 bg-amber-500/5',
            )}
          >
            <CardContent className="p-3.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Manual Queue</span>
                <Clock className="h-3.5 w-3.5 text-amber-400" />
              </div>
              <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-ink">
                {data?.operations?.queuedManualOrders ?? 0}
              </p>
              <p className="mt-1 text-[11px] text-muted">
                {data?.operations?.inProgressManualOrders ?? 0} active ·{' '}
                <span
                  className={cn(
                    (data?.operations?.slaWarnedOrders ?? 0) > 0 && 'font-semibold text-rose-400',
                  )}
                >
                  {data?.operations?.slaWarnedOrders ?? 0} SLA
                </span>
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href={canViewPayments ? '/payments' : '/orders'} className="block">
          <Card
            className={cn(
              'h-full transition-colors hover:border-rose-500/50',
              (data?.operations?.pendingDepositExceptions ?? 0) > 0 &&
                'border-rose-500/40 bg-rose-500/5',
            )}
          >
            <CardContent className="p-3.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Deposit Alerts</span>
                <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
              </div>
              <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-ink">
                {data?.operations?.pendingDepositExceptions ?? 0}
              </p>
              <p className="mt-1 text-[11px] text-muted">Pending reconciliation</p>
            </CardContent>
          </Card>
        </Link>

        <Link href={canManageSupport ? '/support' : '/orders'} className="block">
          <Card
            className={cn(
              'h-full transition-colors hover:border-cyan-500/50',
              (data?.operations?.openSupportTickets ?? 0) > 0 && 'border-cyan-500/35 bg-cyan-500/5',
            )}
          >
            <CardContent className="p-3.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Open Tickets</span>
                <LifeBuoy className="h-3.5 w-3.5 text-cyan-400" />
              </div>
              <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-ink">
                {data?.operations?.openSupportTickets ?? 0}
              </p>
              <p className="mt-1 text-[11px] text-muted">Customer support queue</p>
            </CardContent>
          </Card>
        </Link>

        <Link
          href={
            canUploadStock
              ? (data?.stockHealth?.outOfStockCount ?? 0) > 0 ||
                (data?.stockHealth?.lowStockCount ?? 0) > 0
                ? '/stock?level=LOW_OR_EMPTY'
                : '/stock'
              : '/catalog'
          }
          className="block"
        >
          <Card
            className={cn(
              'h-full transition-colors hover:border-amber-500/50',
              ((data?.stockHealth?.outOfStockCount ?? 0) > 0 ||
                (data?.stockHealth?.lowStockCount ?? 0) > 0) &&
                'border-amber-500/35 bg-amber-500/5',
            )}
          >
            <CardContent className="p-3.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Vault Stock</span>
                <Boxes className="h-3.5 w-3.5 text-emerald-400" />
              </div>
              <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-emerald-400">
                {data?.stockHealth?.totalAvailableUnits ?? 0}
              </p>
              <p className="mt-1 text-[11px] text-muted">
                <span className="text-rose-400">{data?.stockHealth?.outOfStockCount ?? 0} out</span>{' '}
                ·{' '}
                <span className="text-amber-400">{data?.stockHealth?.lowStockCount ?? 0} low</span>
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href={canManageBots ? '/fulfillment-groups' : '/orders'} className="block">
          <Card
            className={cn(
              'h-full transition-colors hover:border-emerald-500/50',
              (data?.operations?.errorOrderBots ?? 0) > 0 && 'border-rose-500/40 bg-rose-500/5',
            )}
          >
            <CardContent className="p-3.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Order Bots</span>
                <Workflow className="h-3.5 w-3.5 text-violet-400" />
              </div>
              <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-ink">
                {data?.operations?.activeOrderBots ?? 0}
                <span className="text-sm font-normal text-muted">
                  /{data?.operations?.totalOrderBots ?? 0}
                </span>
              </p>
              <p className="mt-1 text-[11px] text-muted">
                {data?.operations?.activeFulfillmentGroups ?? 0} bound groups
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href="/users" className="block">
          <Card className="h-full transition-colors hover:border-sky-500/50">
            <CardContent className="p-3.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Customers</span>
                <UserCheck className="h-3.5 w-3.5 text-sky-400" />
              </div>
              <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-ink">
                {data?.kpis?.totalUsers ?? 0}
              </p>
              <p className="mt-1 text-[11px] text-muted">
                +{data?.kpis?.newUsersInRange ?? 0} in {activeRangeOption.label.toLowerCase()}
              </p>
            </CardContent>
          </Card>
        </Link>
      </section>

      {/* Row 3: Financial Trend + Daily Orders Volume */}
      <section className="grid gap-5 xl:grid-cols-12">
        {showFinancials && (
          <div className="xl:col-span-7">
            <SalesDepositsChart
              series={data?.dailySeries ?? []}
              isLoading={analyticsQuery.isLoading}
              rangeLabel={activeRangeOption.chartLabel}
            />
          </div>
        )}
        <div className={showFinancials ? 'xl:col-span-5' : 'xl:col-span-12'}>
          <OrdersVolumeChart
            series={data?.dailySeries ?? []}
            isLoading={analyticsQuery.isLoading}
            rangeLabel={activeRangeOption.chartLabel}
          />
        </div>
      </section>

      {/* Row 4: Status & Fulfillment Donuts + Top Performing Products */}
      <section className="grid gap-5 xl:grid-cols-12">
        <div className="xl:col-span-7">
          <OrderMixCharts
            statusBreakdown={data?.statusBreakdown}
            fulfillmentBreakdown={data?.fulfillmentBreakdown}
            includeFinancials={showFinancials}
            isLoading={analyticsQuery.isLoading}
          />
        </div>
        <div className="xl:col-span-5">
          <TopProductsChart
            items={data?.topProducts ?? []}
            includeFinancials={showFinancials}
            isLoading={analyticsQuery.isLoading}
          />
        </div>
      </section>

      {/* Row 5: Low-Stock Alerts + Live Recent Activity Feed */}
      <section className="grid gap-5 xl:grid-cols-12">
        <div className="xl:col-span-7">
          <LowStockAlertsCard
            stockHealth={data?.stockHealth}
            canUploadStock={canUploadStock}
            isLoading={analyticsQuery.isLoading}
          />
        </div>

        <Card className="flex h-full flex-col xl:col-span-5">
          <CardHeader className="flex flex-row items-start justify-between space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-emerald-400" />
                Live Recent Activity
              </CardTitle>
              <p className="mt-0.5 text-xs text-muted">
                Latest {showFinancials ? 'orders & deposits' : 'orders'} across Telegram bots.
              </p>
            </div>
            <Link
              href="/orders"
              className="text-xs font-medium text-emerald-400 transition-colors hover:text-emerald-300"
            >
              All Orders →
            </Link>
          </CardHeader>

          <CardContent className="flex-1 space-y-2">
            {(data?.recentActivity ?? []).length === 0 ? (
              <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-border text-xs text-muted">
                No recent orders or deposits yet.
              </div>
            ) : (
              (data?.recentActivity ?? []).map((item) => {
                const href = item.kind === 'DEPOSIT' ? '/payments' : '/orders';
                return (
                  <Link
                    key={`${item.kind}-${item.id}`}
                    href={href}
                    className="flex items-center justify-between gap-3 rounded-xl border border-border bg-[#0B1120] px-3.5 py-2.5 text-xs transition-colors hover:border-emerald-500/35"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-mono font-semibold text-ink">
                          {item.code}
                        </span>
                        <Badge variant={activityStatusVariant(item.status)}>{item.status}</Badge>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-muted">
                        {item.kind === 'DEPOSIT' ? 'Deposit' : 'Order'} · {item.label} ·{' '}
                        {new Date(item.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </p>
                    </div>
                    {showFinancials && (
                      <span
                        className={cn(
                          'shrink-0 font-mono font-semibold tabular-nums',
                          item.kind === 'DEPOSIT' ? 'text-cyan-400' : 'text-emerald-400',
                        )}
                      >
                        ${formatUsdtCompact(item.amountUsdt)}
                      </span>
                    )}
                  </Link>
                );
              })
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
