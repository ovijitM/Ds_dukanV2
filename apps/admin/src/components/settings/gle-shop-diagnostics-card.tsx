'use client';

import { useQuery } from '@tanstack/react-query';
import { RefreshCw, ShieldCheck, Wallet, Zap } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { apiFetch } from '@/lib/api-client';

interface GleShopDiagnosticsSnapshot {
  configured: boolean;
  reachable: boolean;
  baseUrl: string;
  checkedAt: string;
  latencyMs: number | null;
  error: string | null;
  merchant: {
    id: number;
    name: string;
    storeName: string | null;
    level: string | null;
    status: string | null;
  } | null;
  balanceUsd: number | null;
  formattedBalance: string | null;
  ipWhitelistActive: boolean | null;
  clientIp: string | null;
}

export function GleShopDiagnosticsCard({ enabled }: { enabled: boolean }) {
  const query = useQuery({
    queryKey: ['gle-shop-diagnostics'],
    enabled,
    queryFn: () => apiFetch<GleShopDiagnosticsSnapshot>('/settings/gle-shop-diagnostics'),
  });

  const data = query.data;

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-ink">
              GLE Shop Auto Top-Up (Free Fire &amp; Mobile Legends)
            </h2>
            {data ? (
              <Badge
                variant={
                  !data.configured ? 'warning' : data.reachable ? 'success' : 'danger'
                }
              >
                {!data.configured
                  ? 'Key Not Set'
                  : data.reachable
                    ? 'Connected'
                    : 'Unreachable'}
              </Badge>
            ) : null}
          </div>
          <p className="mt-1 text-xs text-muted">
            Live reseller balance, merchant tier, and IP whitelist status for automated Free Fire
            (BD, ID) and Mobile Legends (Global, MM, MY, BR, MY/SG, RU, PH, ID) top-ups.
          </p>
        </div>

        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${query.isFetching ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {query.isLoading ? (
        <div className="mt-4 text-xs text-muted">Checking GLE Shop API...</div>
      ) : query.isError || !data ? (
        <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-950/30 p-3 text-xs text-rose-300">
          Failed to load GLE Shop diagnostics.
        </div>
      ) : !data.configured || !data.reachable ? (
        <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          {data.error || 'GLE Shop API is currently unavailable.'}
        </div>
      ) : (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
            <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-muted">
              <span>Reseller Balance</span>
              <Wallet className="h-3.5 w-3.5 text-emerald-400" />
            </div>
            <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-emerald-400">
              {data.formattedBalance ??
                (data.balanceUsd !== null ? `$${data.balanceUsd.toFixed(2)} USD` : '—')}
            </p>
          </div>

          <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
            <p className="text-[11px] uppercase tracking-wider text-muted">Merchant Tier</p>
            <p className="mt-1 text-sm font-semibold text-ink">
              {data.merchant?.name ?? 'GLE Merchant'}
            </p>
            <p className="mt-0.5 text-[11px] text-muted">
              {data.merchant?.level ?? 'Standard'} · {data.merchant?.status ?? 'active'}
            </p>
          </div>

          <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
            <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-muted">
              <span>IP Whitelist</span>
              <ShieldCheck className="h-3.5 w-3.5 text-cyan-400" />
            </div>
            <p className="mt-1 text-sm font-semibold text-ink">
              {data.ipWhitelistActive ? 'Enforced' : 'Disabled'}
            </p>
            <p className="mt-0.5 font-mono text-[11px] text-muted">
              Server IP: {data.clientIp ?? '—'}
            </p>
          </div>

          <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
            <p className="text-[11px] uppercase tracking-wider text-muted">Latency</p>
            <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-cyan-300">
              {data.latencyMs !== null ? `${data.latencyMs} ms` : '—'}
            </p>
            <p className="mt-0.5 text-[11px] text-muted">
              Checked {new Date(data.checkedAt).toLocaleTimeString()}
            </p>
          </div>
        </div>
      )}
    </Card>
  );
}
