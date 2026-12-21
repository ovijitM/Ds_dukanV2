'use client';

import { FulfillmentMode, Permission } from '@dsdukan/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  BarChart3,
  Boxes,
  CreditCard,
  DollarSign,
  FileText,
  FolderTree,
  KeyRound,
  Layers,
  Package,
  Server,
  Settings,
  ShoppingBag,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
  Workflow,
  LifeBuoy,
} from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { CategoryView } from '@/components/catalog/category-modal';
import type { PackageView } from '@/components/catalog/package-modal';
import type { ProductView } from '@/components/catalog/product-modal';
import { OverviewDailyPoint, SalesDepositsChart } from '@/components/overview/sales-deposits-chart';
import type { StaffRow } from '@/components/staff/staff-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { apiFetch } from '@/lib/api-client';
import { useAuth, usePermissions } from '@/lib/auth-context';
import { cn } from '@/lib/cn';

interface HealthStatus {
  status: string;
  mongoReplicaSet: string;
  redis: string;
}

interface OverviewAnalyticsResponse {
  days: 7 | 14 | 30;
  kpis: {
    totalUsers: number;
    totalOrders: number;
    completedOrders: number;
    pendingOrders: number;
    failedOrders: number;
    totalDepositsUsdt: string;
    grossRevenueUsdt: string;
    refundedUsdt: string;
    netRevenueUsdt: string;
    estimatedCogsUsdt: string;
    netMarginUsdt: string;
  };
  dailySeries: OverviewDailyPoint[];
  recentActivity: {
    id: string;
    kind: 'ORDER' | 'DEPOSIT';
    code: string;
    status: string;
    amountUsdt: string;
    createdAt: string;
  }[];
}

type SnapshotFilter = 'ALL' | 'AUTO_STOCK' | 'MANUAL_API';

function modeBadgeVariant(mode: FulfillmentMode | undefined) {
  if (mode === FulfillmentMode.AUTO_STOCK) return 'success' as const;
  if (mode === FulfillmentMode.AUTO_API) return 'info' as const;
  if (mode === FulfillmentMode.MANUAL_GROUP) return 'warning' as const;
  return 'default' as const;
}

export default function OverviewPage() {
  const { staff } = useAuth();
  const { can, canAny } = usePermissions();
  const canDashboard = can(Permission.DASHBOARD_VIEW);
  const canManageStaff = can(Permission.STAFF_MANAGE);

  const [snapshotFilter, setSnapshotFilter] = useState<SnapshotFilter>('ALL');
  const [chartDays, setChartDays] = useState<7 | 14 | 30>(14);

  const healthQuery = useQuery({
    queryKey: ['health'],
    queryFn: () => apiFetch<HealthStatus>('/health'),
  });

  const analyticsQuery = useQuery({
    queryKey: ['reports', 'overview', chartDays],
    enabled: canDashboard,
    queryFn: () => apiFetch<OverviewAnalyticsResponse>(`/reports/overview?days=${chartDays}`),
  });

  const categoriesQuery = useQuery({
    queryKey: ['catalog', 'categories'],
    enabled: canDashboard,
    queryFn: () => apiFetch<{ items: CategoryView[] }>('/catalog/categories'),
  });

  const productsQuery = useQuery({
    queryKey: ['catalog', 'products'],
    enabled: canDashboard,
    queryFn: () => apiFetch<{ items: ProductView[] }>('/catalog/products'),
  });

  const packagesQuery = useQuery({
    queryKey: ['catalog', 'packages', 'all'],
    enabled: canDashboard,
    queryFn: () => apiFetch<{ items: PackageView[] }>('/catalog/packages'),
  });

  const staffQuery = useQuery({
    queryKey: ['staff'],
    enabled: canManageStaff,
    queryFn: () => apiFetch<{ items: StaffRow[] }>('/staff'),
  });

  const categories = useMemo(() => categoriesQuery.data?.items ?? [], [categoriesQuery.data]);
  const products = useMemo(() => productsQuery.data?.items ?? [], [productsQuery.data]);
  const packages = useMemo(() => packagesQuery.data?.items ?? [], [packagesQuery.data]);
  const staffMembers = useMemo(() => staffQuery.data?.items ?? [], [staffQuery.data]);

  const activeCategoriesCount = useMemo(
    () => categories.filter((c) => c.isActive).length,
    [categories],
  );
  const activeProductsCount = useMemo(
    () => products.filter((p) => p.isActive).length,
    [products],
  );
  const autoStockProductsCount = useMemo(
    () => products.filter((p) => p.fulfillmentMode === FulfillmentMode.AUTO_STOCK).length,
    [products],
  );
  const totalAvailableStock = useMemo(
    () => packages.reduce((acc, pkg) => acc + (pkg.stockCountCached ?? 0), 0),
    [packages],
  );
  const activeStaffCount = useMemo(
    () => staffMembers.filter((s) => s.isActive).length,
    [staffMembers],
  );

  const productById = useMemo(() => {
    const map = new Map<string, ProductView>();
    for (const p of products) {
      map.set(p.id, p);
    }
    return map;
  }, [products]);

  const filteredSnapshotPackages = useMemo(() => {
    const activePackages = packages.filter((pkg) => pkg.isActive);
    return activePackages
      .filter((pkg) => {
        const prod = productById.get(pkg.productId);
        if (snapshotFilter === 'AUTO_STOCK') {
          return prod?.fulfillmentMode === FulfillmentMode.AUTO_STOCK;
        }
        if (snapshotFilter === 'MANUAL_API') {
          return (
            prod?.fulfillmentMode === FulfillmentMode.MANUAL_GROUP ||
            prod?.fulfillmentMode === FulfillmentMode.AUTO_API
          );
        }
        return true;
      })
      .slice(0, 12);
  }, [packages, productById, snapshotFilter]);

  const isHealthy = healthQuery.data?.status === 'ok';

  const quickActions = [
    {
      label: 'Orders & Fulfillment',
      description: 'Inspect orders, stock items & issue refunds',
      href: '/orders',
      icon: ShoppingBag,
      allowed: can(Permission.ORDERS_VIEW),
    },
    {
      label: 'Payments & Reconciliation',
      description: 'Inspect deposits, blockchain confirmations & exceptions',
      href: '/payments',
      icon: CreditCard,
      allowed: can(Permission.PAYMENTS_VIEW),
    },
    {
      label: 'Order Bots & Routing',
      description: 'Manage order bots and manual fulfillment groups',
      href: '/fulfillment-groups',
      icon: Workflow,
      allowed: canAny([Permission.ORDER_BOTS_MANAGE, Permission.FULFILLMENT_GROUPS_MANAGE]),
    },
    {
      label: 'Customer Support',
      description: 'Review customer tickets and reply to open threads',
      href: '/support',
      icon: LifeBuoy,
      allowed: can(Permission.SUPPORT_MANAGE),
    },
    {
      label: 'Encrypted Stock Vault',
      description: 'Bulk upload codes & manage stock statuses',
      href: '/stock',
      icon: KeyRound,
      allowed: can(Permission.STOCK_UPLOAD),
    },
    {
      label: 'Customers & Wallets',
      description: 'Balances, ledger adjustments & status controls',
      href: '/users',
      icon: UserCheck,
      allowed: canAny([Permission.USERS_VIEW, Permission.WALLET_ADJUST_BALANCE]),
    },
    {
      label: 'Product Catalog & Emojis',
      description: 'Categories, FSM schemas & USDT pricing',
      href: '/catalog',
      icon: FolderTree,
      allowed: can(Permission.CATALOG_MANAGE),
    },
    {
      label: 'Staff & Access Control',
      description: 'Roles, operator IDs & refund ceilings',
      href: '/staff',
      icon: Users,
      allowed: can(Permission.STAFF_MANAGE),
    },
    {
      label: 'Reports & Analytics',
      description: '7 financial/ops reports & formula-safe CSV exports',
      href: '/reports',
      icon: BarChart3,
      allowed: can(Permission.REPORTS_VIEW_EXPORT),
    },
    {
      label: 'Audit Logs Trail',
      description: 'Immutable admin before/after snapshots',
      href: '/audit-logs',
      icon: FileText,
      allowed: can(Permission.AUDIT_VIEW),
    },
    {
      label: 'Payment Settings',
      description: 'Receiving IDs, BEP-20 wallet & deposit limits',
      href: '/payment-settings',
      icon: Wallet,
      allowed: can(Permission.SETTINGS_MANAGE),
    },
    {
      label: 'System Settings',
      description: 'Maintenance mode, fulfillment SLAs & alerts',
      href: '/settings',
      icon: Settings,
      allowed: can(Permission.SETTINGS_MANAGE),
    },
  ].filter((item) => item.allowed);

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-emerald-500/25 bg-gradient-to-r from-[#0E2521] via-[#101829] to-[#1B1433] p-4 shadow-[0_12px_40px_-20px_rgba(16,185,129,0.35)] sm:p-6">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
          <div className="max-w-2xl space-y-2.5">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
              </span>
              <span className="text-[11px] font-semibold uppercase tracking-widest text-emerald-400">
                STORE ANALYTICS &amp; OPS ACTIVE
              </span>
            </div>

            <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-[26px]">
              Gaming &amp; Digital Top-Up Sales, Vault &amp; Ops Hub
            </h1>
            <p className="text-sm leading-relaxed text-slate-300">
              Real-time monitoring of MongoDB Replica Set health, Telegram commerce catalog,
              encrypted stock, and USDT ledger operations.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {can(Permission.SETTINGS_MANAGE) ? (
              <Link href="/settings">
                <Button variant="outline">
                  <Settings className="h-4 w-4" />
                  View Staff &amp; Settings
                </Button>
              </Link>
            ) : can(Permission.STAFF_MANAGE) ? (
              <Link href="/staff">
                <Button variant="outline">
                  <Users className="h-4 w-4" />
                  View Staff
                </Button>
              </Link>
            ) : null}

            {can(Permission.CATALOG_MANAGE) && (
              <Link href="/catalog">
                <Button variant="primary">
                  <FolderTree className="h-4 w-4" />
                  Catalog &amp; Pricing
                </Button>
              </Link>
            )}
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3 xl:grid-cols-5">
        <Card className="border-emerald-500/35 bg-gradient-to-b from-emerald-500/10 to-surface">
          <CardContent className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  SYSTEM HEALTH
                </p>
                <div className="pt-1">
                  {healthQuery.isLoading ? (
                    <Badge variant="default">Checking...</Badge>
                  ) : healthQuery.isError ? (
                    <Badge variant="danger">Offline</Badge>
                  ) : (
                    <Badge variant="success">Healthy</Badge>
                  )}
                </div>
              </div>
              <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400">
                <Activity className="h-5 w-5" />
              </span>
            </div>
            <p className="mt-4 font-mono text-xs text-slate-400">
              {healthQuery.data
                ? `RS: ${healthQuery.data.mongoReplicaSet} · Redis: ${healthQuery.data.redis}`
                : 'Awaiting cluster heartbeat'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  CATALOG CATEGORIES
                </p>
                <p className="pt-0.5 text-2xl font-bold tabular-nums text-ink">
                  {canDashboard ? (categoriesQuery.isLoading ? '—' : activeCategoriesCount) : '—'}
                </p>
              </div>
              <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/15 text-cyan-400">
                <Layers className="h-5 w-5" />
              </span>
            </div>
            <p className="mt-4 text-xs text-muted">
              {canDashboard
                ? `${categories.length} total taxonomy nodes`
                : 'Requires dashboard access'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  ACTIVE PRODUCTS
                </p>
                <p className="pt-0.5 text-2xl font-bold tabular-nums text-ink">
                  {canDashboard ? (productsQuery.isLoading ? '—' : activeProductsCount) : '—'}
                </p>
              </div>
              <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-sky-500/30 bg-sky-500/15 text-sky-400">
                <Package className="h-5 w-5" />
              </span>
            </div>
            <p className="mt-4 text-xs text-muted">
              {canDashboard
                ? `${autoStockProductsCount} AUTO_STOCK · ${products.length} total`
                : 'Catalog summary unavailable'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  AVAILABLE STOCK
                </p>
                <p className="pt-0.5 text-2xl font-bold tabular-nums text-ink">
                  {canDashboard ? (packagesQuery.isLoading ? '—' : totalAvailableStock) : '—'}
                </p>
              </div>
              <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400">
                <Boxes className="h-5 w-5" />
              </span>
            </div>
            <p className="mt-4 text-xs text-muted">
              {canDashboard
                ? `Cached across ${packages.length} USDT packages`
                : 'Inventory count unavailable'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  STAFF ACCOUNTS
                </p>
                <p className="pt-0.5 text-2xl font-bold tabular-nums text-ink">
                  {canManageStaff
                    ? staffQuery.isLoading
                      ? '—'
                      : activeStaffCount
                    : `Role: ${staff?.role ?? 'STAFF'}`}
                </p>
              </div>
              <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-violet-500/30 bg-violet-500/15 text-violet-400">
                <Users className="h-5 w-5" />
              </span>
            </div>
            <p className="mt-4 text-xs text-muted">
              {canManageStaff
                ? `${staffMembers.length} total provisioned operators`
                : 'Scoped RBAC operator session'}
            </p>
          </CardContent>
        </Card>
      </section>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardContent className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  NET REVENUE (USDT)
                </p>
                <p className="pt-0.5 font-mono text-2xl font-bold tabular-nums text-emerald-400">
                  {analyticsQuery.data?.kpis?.netRevenueUsdt ?? '0.0000'}
                </p>
              </div>
              <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400">
                <DollarSign className="h-5 w-5" />
              </span>
            </div>
            <p className="mt-3 font-mono text-xs tabular-nums text-muted">
              Margin: {analyticsQuery.data?.kpis?.netMarginUsdt ?? '0.0000'} USDT
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  VERIFIED DEPOSITS (USDT)
                </p>
                <p className="pt-0.5 font-mono text-2xl font-bold tabular-nums text-cyan-400">
                  {analyticsQuery.data?.kpis?.totalDepositsUsdt ?? '0.0000'}
                </p>
              </div>
              <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/15 text-cyan-400">
                <TrendingUp className="h-5 w-5" />
              </span>
            </div>
            <p className="mt-3 text-xs text-muted">
              Credited via Binance, Bybit &amp; BEP-20
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  TOTAL ORDERS
                </p>
                <p className="pt-0.5 text-2xl font-bold tabular-nums text-ink">
                  {analyticsQuery.data?.kpis?.totalOrders ?? 0}
                </p>
              </div>
              <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-violet-500/30 bg-violet-500/15 text-violet-400">
                <ShoppingBag className="h-5 w-5" />
              </span>
            </div>
            <p className="mt-3 text-xs tabular-nums text-muted">
              {analyticsQuery.data?.kpis?.completedOrders ?? 0} done ·{' '}
              {analyticsQuery.data?.kpis?.pendingOrders ?? 0} pending ·{' '}
              {analyticsQuery.data?.kpis?.failedOrders ?? 0} failed
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  TELEGRAM CUSTOMERS
                </p>
                <p className="pt-0.5 text-2xl font-bold tabular-nums text-ink">
                  {analyticsQuery.data?.kpis?.totalUsers ?? 0}
                </p>
              </div>
              <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-sky-500/30 bg-sky-500/15 text-sky-400">
                <UserCheck className="h-5 w-5" />
              </span>
            </div>
            <p className="mt-3 text-xs text-muted">Provisioned USDT wallet accounts</p>
          </CardContent>
        </Card>
      </section>

      <section className="grid gap-6 xl:grid-cols-12">
        <div className="xl:col-span-8">
          <SalesDepositsChart
            days={chartDays}
            onDaysChange={setChartDays}
            series={analyticsQuery.data?.dailySeries ?? []}
            isLoading={analyticsQuery.isLoading}
          />
        </div>
        <Card className="xl:col-span-4">
          <CardHeader>
            <CardTitle className="text-sm">Recent Financial Activity</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {(analyticsQuery.data?.recentActivity ?? []).length === 0 ? (
              <p className="text-xs text-muted">No recent orders or deposits yet.</p>
            ) : (
              (analyticsQuery.data?.recentActivity ?? []).map((item) => (
                <div
                  key={`${item.kind}-${item.id}`}
                  className="flex items-center justify-between rounded-xl border border-border bg-[#0B1120] px-3 py-2 text-xs"
                >
                  <div>
                    <p className="font-mono font-semibold text-ink">{item.code}</p>
                    <p className="text-[11px] text-muted">
                      {item.kind} · {item.status}
                    </p>
                  </div>
                  <span className="font-mono font-semibold tabular-nums text-emerald-400">
                    {item.amountUsdt} USDT
                  </span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </section>

      <section className="grid gap-6 xl:grid-cols-12">
        <Card className="xl:col-span-8">
          <CardHeader className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Live Catalog &amp; Inventory Snapshot</CardTitle>
              <p className="mt-0.5 text-xs text-muted">
                Active storefront packages priced in USDT with live fulfillment modes.
              </p>
            </div>

            <div className="inline-flex rounded-xl border border-border bg-[#0A0F1B] p-1 text-xs">
              {(
                [
                  { id: 'ALL', label: 'All' },
                  { id: 'AUTO_STOCK', label: 'Auto Stock' },
                  { id: 'MANUAL_API', label: 'Manual & API' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSnapshotFilter(tab.id)}
                  className={cn(
                    'rounded-lg px-3 py-1 font-medium transition-colors',
                    snapshotFilter === tab.id
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : 'text-slate-400 hover:text-slate-200',
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </CardHeader>

          <CardContent className="p-0">
            {!canDashboard ? (
              <div className="p-6 text-xs text-muted">
                Catalog inventory visibility requires dashboard view permissions.
              </div>
            ) : packagesQuery.isLoading || productsQuery.isLoading ? (
              <div className="p-6 text-xs text-muted">Loading catalog inventory snapshot...</div>
            ) : filteredSnapshotPackages.length === 0 ? (
              <div className="flex flex-col items-start gap-3 p-6">
                <p className="text-xs text-muted">
                  No active packages match this fulfillment filter yet.
                </p>
                {can(Permission.CATALOG_MANAGE) && (
                  <Link href="/catalog">
                    <Button variant="outline" size="sm">
                      Configure catalog packages
                    </Button>
                  </Link>
                )}
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Package / Product</TableHead>
                    <TableHead>Mode</TableHead>
                    <TableHead>Unit Price</TableHead>
                    <TableHead>Cached Stock</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredSnapshotPackages.map((pkg) => {
                    const product = productById.get(pkg.productId);
                    const isAutoStock = product?.fulfillmentMode === FulfillmentMode.AUTO_STOCK;
                    return (
                      <TableRow key={pkg.id}>
                        <TableCell>
                          <div className="flex items-center gap-2.5">
                            <span className="shrink-0 text-base leading-none">{pkg.fallbackEmoji || '📦'}</span>
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold text-ink">{pkg.name}</p>
                              <p className="truncate text-[11px] text-muted">
                                {product?.name ?? 'Product'}
                                {pkg.regionLabel ? ` · ${pkg.regionLabel}` : ''}
                              </p>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={modeBadgeVariant(product?.fulfillmentMode)}>
                            {product?.fulfillmentMode ?? 'UNKNOWN'}
                          </Badge>
                        </TableCell>
                        <TableCell className="font-mono text-xs font-semibold tabular-nums text-emerald-400">
                          {pkg.price} USDT
                        </TableCell>
                        <TableCell>
                          {isAutoStock ? (
                            <Badge variant={pkg.stockCountCached > 0 ? 'success' : 'danger'}>
                              {pkg.stockCountCached} ready
                            </Badge>
                          ) : (
                            <Badge variant="default">On-demand</Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <div className="space-y-6 xl:col-span-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-sm">Platform Infrastructure</CardTitle>
              <Server className="h-4 w-4 text-cyan-400" />
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center justify-between rounded-xl border border-border bg-[#0B1120] px-3.5 py-2.5">
                <div>
                  <p className="text-xs font-medium text-ink">MongoDB Replica Set</p>
                  <p className="font-mono text-[11px] text-muted">
                    {healthQuery.data?.mongoReplicaSet ?? 'rs0'}
                  </p>
                </div>
                {healthQuery.isLoading ? (
                  <Badge variant="default">Checking</Badge>
                ) : isHealthy ? (
                  <Badge variant="success">Healthy</Badge>
                ) : (
                  <Badge variant="danger">Offline</Badge>
                )}
              </div>

              <div className="flex items-center justify-between rounded-xl border border-border bg-[#0B1120] px-3.5 py-2.5">
                <div>
                  <p className="text-xs font-medium text-ink">Redis Cache &amp; FSM</p>
                  <p className="font-mono text-[11px] text-muted">Session &amp; queue store</p>
                </div>
                {healthQuery.isLoading ? (
                  <Badge variant="default">Checking</Badge>
                ) : healthQuery.data?.redis === 'ok' ? (
                  <Badge variant="success">Connected</Badge>
                ) : (
                  <Badge variant="danger">Offline</Badge>
                )}
              </div>

              <div className="flex items-center justify-between rounded-xl border border-border bg-[#0B1120] px-3.5 py-2.5">
                <div>
                  <p className="text-xs font-medium text-ink">Customer Bot Engine</p>
                  <p className="font-mono text-[11px] text-muted">Telegram Commerce Hub</p>
                </div>
                {healthQuery.isLoading ? (
                  <Badge variant="default">Checking</Badge>
                ) : isHealthy ? (
                  <Badge variant="info">Ready</Badge>
                ) : (
                  <Badge variant="danger">Degraded</Badge>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Quick Operations</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {quickActions.length === 0 ? (
                <p className="text-xs text-muted">
                  Your role is scoped to read-only operations telemetry.
                </p>
              ) : (
                quickActions.map((action) => {
                  const Icon = action.icon;
                  return (
                    <Link
                      key={action.href}
                      href={action.href}
                      className="group flex items-center justify-between rounded-xl border border-border bg-[#0B1120] px-3.5 py-3 transition-colors hover:border-emerald-500/40 hover:bg-surfaceElevated"
                    >
                      <div className="flex items-center gap-3">
                        <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface text-slate-300 transition-colors group-hover:border-emerald-500/30 group-hover:text-emerald-400">
                          <Icon className="h-4 w-4" />
                        </span>
                        <div>
                          <p className="text-xs font-semibold text-ink">{action.label}</p>
                          <p className="text-[11px] text-muted">{action.description}</p>
                        </div>
                      </div>
                      <ArrowRight className="h-4 w-4 text-slate-500 transition-transform group-hover:translate-x-0.5 group-hover:text-emerald-400" />
                    </Link>
                  );
                })
              )}
            </CardContent>
          </Card>
        </div>
      </section>
    </div>
  );
}
