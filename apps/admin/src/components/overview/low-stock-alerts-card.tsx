'use client';

import { AlertTriangle, Boxes, CheckCircle2, KeyRound } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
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
import { cn } from '@/lib/cn';
import type { OverviewAnalyticsResponse } from './overview.types';

interface LowStockAlertsCardProps {
  stockHealth?: OverviewAnalyticsResponse['stockHealth'];
  canUploadStock: boolean;
  isLoading: boolean;
}

type StockFilter = 'ALL' | 'OUT_OF_STOCK' | 'LOW_STOCK';

export function LowStockAlertsCard({
  stockHealth,
  canUploadStock,
  isLoading,
}: LowStockAlertsCardProps) {
  const [filter, setFilter] = useState<StockFilter>('ALL');

  const alerts = stockHealth?.alerts ?? [];
  const filtered = alerts.filter((item) => (filter === 'ALL' ? true : item.severity === filter));

  return (
    <Card className="flex h-full flex-col">
      <CardHeader className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Boxes className="h-4 w-4 text-amber-400" />
            Stock &amp; Low-Stock Alerts
          </CardTitle>
          <p className="mt-0.5 text-xs text-muted">
            Active AUTO_STOCK packages at 0 (Out of Stock) or 1–{stockHealth?.lowStockThreshold ?? 5}{' '}
            units remaining.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-border bg-[#0A0F1B] p-1 text-[11px]">
            {(
              [
                { id: 'ALL', label: `All (${alerts.length})` },
                { id: 'OUT_OF_STOCK', label: `Out (${stockHealth?.outOfStockCount ?? 0})` },
                { id: 'LOW_STOCK', label: `Low (${stockHealth?.lowStockCount ?? 0})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={cn(
                  'rounded-lg px-2.5 py-1 font-medium transition-colors',
                  filter === tab.id
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : 'text-slate-400 hover:text-slate-200',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {canUploadStock && (
            <Link href="/stock?upload=1">
              <Button type="button" size="sm" variant="outline">
                <KeyRound className="h-3.5 w-3.5" />
                Upload Stock
              </Button>
            </Link>
          )}
        </div>
      </CardHeader>

      <CardContent className="flex-1 space-y-4">
        <div className="grid grid-cols-3 gap-2.5">
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3 py-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Healthy (&gt;{stockHealth?.lowStockThreshold ?? 5})
            </p>
            <p className="mt-1 font-mono text-lg font-bold tabular-nums text-emerald-400">
              {stockHealth?.healthyCount ?? 0}
            </p>
          </div>
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Low Stock
            </p>
            <p className="mt-1 font-mono text-lg font-bold tabular-nums text-amber-400">
              {stockHealth?.lowStockCount ?? 0}
            </p>
          </div>
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 px-3 py-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Out of Stock
            </p>
            <p className="mt-1 font-mono text-lg font-bold tabular-nums text-rose-400">
              {stockHealth?.outOfStockCount ?? 0}
            </p>
          </div>
        </div>

        {isLoading ? (
          <div className="py-8 text-center text-xs text-muted">Checking vault inventory...</div>
        ) : filtered.length === 0 ? (
          <div className="flex items-center gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-4 py-4 text-xs text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              {alerts.length === 0
                ? 'All active AUTO_STOCK packages are above the low-stock threshold.'
                : 'No packages match this stock alert filter.'}
            </span>
          </div>
        ) : (
          <div className="max-h-72 overflow-y-auto rounded-xl border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Package / Product</TableHead>
                  <TableHead>Price</TableHead>
                  <TableHead>Remaining</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((item) => (
                  <TableRow key={item.packageId}>
                    <TableCell>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-ink">{item.packageName}</p>
                        <p className="truncate text-[11px] text-muted">
                          {item.productName}
                          {item.regionLabel ? ` · ${item.regionLabel}` : ''}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell className="font-mono text-xs tabular-nums text-slate-300">
                      {Number(item.priceUsdt).toFixed(2)} USDT
                    </TableCell>
                    <TableCell>
                      <Badge variant={item.severity === 'OUT_OF_STOCK' ? 'danger' : 'warning'}>
                        <AlertTriangle className="mr-1 h-3 w-3" />
                        {item.stockCountCached === 0 ? 'Out of stock' : `${item.stockCountCached} left`}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      {canUploadStock ? (
                        <Link
                          href={`/stock?productId=${encodeURIComponent(item.productId)}&packageId=${encodeURIComponent(item.packageId)}&upload=1`}
                          className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
                        >
                          Restock →
                        </Link>
                      ) : (
                        <span className="text-[11px] text-muted">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
