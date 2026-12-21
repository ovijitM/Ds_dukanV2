'use client';

import { Trophy } from 'lucide-react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { OverviewTopProductItem } from './overview.types';

interface TopProductsChartProps {
  items: OverviewTopProductItem[];
  includeFinancials: boolean;
  isLoading: boolean;
}

export function TopProductsChart({ items, includeFinancials, isLoading }: TopProductsChartProps) {
  const maxMetric = Math.max(
    1,
    ...items.map((item) => (includeFinancials ? Number(item.netRevenueUsdt) : item.ordersCount)),
  );

  return (
    <Card className="flex h-full flex-col">
      <CardHeader className="flex flex-row items-start justify-between space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-amber-400" />
            Top Performing Products
          </CardTitle>
          <p className="mt-0.5 text-xs text-muted">
            {includeFinancials
              ? 'Ranked by net revenue and true profit in selected timeframe.'
              : 'Ranked by order volume in selected timeframe.'}
          </p>
        </div>
        <Link
          href="/catalog"
          className="text-xs font-medium text-emerald-400 transition-colors hover:text-emerald-300"
        >
          Catalog →
        </Link>
      </CardHeader>

      <CardContent className="flex-1 space-y-3">
        {isLoading ? (
          <div className="flex h-52 items-center justify-center text-xs text-muted">
            Loading top products...
          </div>
        ) : items.length === 0 ? (
          <div className="flex h-52 flex-col items-center justify-center rounded-xl border border-dashed border-border text-center text-xs text-muted">
            <p>No product sales recorded in this timeframe yet.</p>
          </div>
        ) : (
          items.map((item, idx) => {
            const metric = includeFinancials ? Number(item.netRevenueUsdt) : item.ordersCount;
            const widthPct = Math.max(6, Math.round((metric / maxMetric) * 100));
            return (
              <div
                key={item.productId}
                className="space-y-1.5 rounded-xl border border-border bg-[#0B1120] px-3.5 py-2.5"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-slate-800 font-mono text-[10px] font-bold text-slate-300">
                      {idx + 1}
                    </span>
                    <p className="truncate font-semibold text-ink">{item.productName}</p>
                  </div>
                  <div className="shrink-0 text-right font-mono tabular-nums">
                    {includeFinancials ? (
                      <>
                        <span className="font-semibold text-emerald-400">
                          {Number(item.netRevenueUsdt).toFixed(2)} USDT
                        </span>
                        <span className="ml-2 text-[11px] text-violet-300">
                          +{Number(item.profitUsdt).toFixed(2)} profit
                        </span>
                      </>
                    ) : (
                      <span className="font-semibold text-cyan-400">{item.ordersCount} orders</span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-cyan-400 transition-all"
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                  <span className="w-16 shrink-0 text-right font-mono text-[10px] tabular-nums text-muted">
                    {item.ordersCount} {item.ordersCount === 1 ? 'order' : 'orders'}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}
