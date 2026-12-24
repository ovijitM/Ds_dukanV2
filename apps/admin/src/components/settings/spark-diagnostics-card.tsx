'use client';

import { useQuery } from '@tanstack/react-query';
import { RefreshCw, Zap } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/cn';

export interface SparkDiagnosticsSnapshot {
  configured: boolean;
  reachable: boolean;
  baseUrl: string;
  checkedAt: string;
  latencyMs: number | null;
  error: string | null;
  account: {
    usdtBalance: string | null;
    apiAccess: string | null;
    hasApiSubscription: boolean;
  } | null;
  quota: {
    dailyLimitCombined: number;
    usageToday: number;
    dailyLeftSubscription: number;
    trialRemaining: number;
    totalRequestsLeftApprox: number;
  } | null;
  stock: {
    byDenominationUc: Record<string, number>;
    denominations: number[];
  } | null;
}

const SPARK_DISPLAY_DENOMS = [60, 325, 660, 1800, 3850, 4500, 8100, 16200, 24300, 32400, 40500];

export function SparkDiagnosticsCard({ enabled = true }: { enabled?: boolean }) {
  const query = useQuery({
    queryKey: ['spark-diagnostics'],
    enabled,
    queryFn: () => apiFetch<SparkDiagnosticsSnapshot>('/settings/spark-diagnostics'),
    staleTime: 30_000,
    retry: false,
  });

  const data = query.data;
  const badgeVariant: 'success' | 'warning' | 'danger' | 'default' = !data
    ? 'default'
    : !data.configured
      ? 'warning'
      : !data.reachable
        ? 'danger'
        : data.account?.apiAccess === 'full'
          ? 'success'
          : 'warning';

  const badgeLabel = !data
    ? 'Checking...'
    : !data.configured
      ? 'Not Configured'
      : !data.reachable
        ? 'Unreachable'
        : data.account?.apiAccess === 'full'
          ? 'Full Access'
          : data.account?.apiAccess || 'Connected';

  const denomSet = new Set<number>([
    ...SPARK_DISPLAY_DENOMS,
    ...(data?.stock?.denominations ?? []),
  ]);
  const sortedDenoms = [...denomSet].sort((a, b) => a - b);

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Zap className="h-4 w-4 text-cyan-400" />
            <CardTitle>Spark PUBG Auto-Redeem Diagnostics</CardTitle>
            <Badge variant={badgeVariant}>{badgeLabel}</Badge>
          </div>
          <p className="text-xs text-muted">
            Live balance, quota, and UC voucher stock for PUBG Mobile (Global) auto-fulfillment · 0
            quota cost per check
            {data?.latencyMs !== null && data?.latencyMs !== undefined
              ? ` · ${data.latencyMs}ms`
              : ''}
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw className={cn('h-3.5 w-3.5', query.isFetching && 'animate-spin')} />
          {query.isFetching ? 'Checking...' : 'Refresh Spark'}
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        {query.isLoading ? (
          <div className="rounded-xl border border-border bg-[#0B1120] p-4 text-xs text-muted">
            Fetching Spark diagnostics...
          </div>
        ) : query.isError ? (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 p-4 text-xs text-rose-300">
            Failed to load Spark diagnostics from API.
          </div>
        ) : !data?.configured ? (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
            Set <code className="font-mono">SPARK_API_KEY</code> in server environment variables to
            enable Spark PUBG UC auto-fulfillment. Until configured, paid{' '}
            <code className="font-mono">PUBG UC (Auto)</code> orders automatically fall back to the
            Admin Panel.
          </div>
        ) : !data.reachable ? (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 p-4 text-xs text-rose-200">
            <p className="font-semibold">Spark API unreachable ({data.baseUrl})</p>
            {data.error && <p className="mt-1 font-mono text-[11px] text-rose-300">{data.error}</p>}
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div className="rounded-xl border border-border bg-[#0B1120] px-3.5 py-2.5">
                <p className="text-[11px] text-muted">USDT Balance</p>
                <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-emerald-400">
                  {data.account?.usdtBalance ?? '—'} USDT
                </p>
              </div>
              <div className="rounded-xl border border-border bg-[#0B1120] px-3.5 py-2.5">
                <p className="text-[11px] text-muted">API Subscription</p>
                <p className="mt-0.5 text-sm font-semibold text-ink">
                  {data.account?.hasApiSubscription ? 'Active' : 'Inactive / Trial'}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-[#0B1120] px-3.5 py-2.5">
                <p className="text-[11px] text-muted">Daily Usage</p>
                <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-ink">
                  {data.quota?.usageToday ?? 0} / {data.quota?.dailyLimitCombined ?? 0}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-[#0B1120] px-3.5 py-2.5">
                <p className="text-[11px] text-muted">Sub Left / Trial</p>
                <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-ink">
                  {data.quota?.dailyLeftSubscription ?? 0} / {data.quota?.trialRemaining ?? 0}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-[#0B1120] px-3.5 py-2.5">
                <p className="text-[11px] text-muted">Requests Left (Approx)</p>
                <p
                  className={cn(
                    'mt-0.5 font-mono text-sm font-semibold tabular-nums',
                    (data.quota?.totalRequestsLeftApprox ?? 0) <= 5
                      ? 'text-rose-400'
                      : (data.quota?.totalRequestsLeftApprox ?? 0) <= 20
                        ? 'text-amber-400'
                        : 'text-cyan-400',
                  )}
                >
                  {data.quota?.totalRequestsLeftApprox ?? 0}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted">
                  Stock by UC Denomination
                </p>
                <span className="font-mono text-[11px] text-muted">
                  Checked {new Date(data.checkedAt).toLocaleTimeString()}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-6">
                {sortedDenoms.map((denom) => {
                  const count = data.stock?.byDenominationUc?.[String(denom)] ?? 0;
                  const tone =
                    count <= 0
                      ? 'border-rose-500/35 bg-rose-950/30 text-rose-300'
                      : count <= 3
                        ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                        : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200';
                  return (
                    <div
                      key={denom}
                      className={cn(
                        'flex items-center justify-between rounded-lg border px-2.5 py-2 text-xs',
                        tone,
                      )}
                    >
                      <span className="font-mono font-medium">{denom} UC</span>
                      <span className="font-mono font-bold tabular-nums">{count}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
