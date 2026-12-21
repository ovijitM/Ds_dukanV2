'use client';

import { useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/cn';
import type { OverviewDailyPoint } from './overview.types';

export type { OverviewDailyPoint };

interface SalesDepositsChartProps {
  series: OverviewDailyPoint[];
  isLoading: boolean;
  rangeLabel: string;
}

export function SalesDepositsChart({ series, isLoading, rangeLabel }: SalesDepositsChartProps) {
  const [showSales, setShowSales] = useState(true);
  const [showProfit, setShowProfit] = useState(true);
  const [showDeposits, setShowDeposits] = useState(true);

  const chartData = series.map((pt) => ({
    date: pt.date.slice(5),
    sales: Number(pt.salesUsdt),
    profit: Number(pt.profitUsdt ?? '0'),
    deposits: Number(pt.depositsUsdt),
    orderCount: pt.orderCount,
  }));

  const canRenderChart =
    typeof window !== 'undefined' &&
    typeof window.ResizeObserver !== 'undefined' &&
    chartData.length > 0;

  return (
    <Card className="flex h-full flex-col">
      <CardHeader className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>Revenue, Profit &amp; Deposits (USDT)</CardTitle>
          <p className="mt-0.5 text-xs text-muted">
            Daily UTC net sales, true net profit, and verified deposits · {rangeLabel}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <button
            type="button"
            onClick={() => setShowSales((v) => !v)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium transition-colors',
              showSales
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-border bg-[#0A0F1B] text-slate-500',
            )}
          >
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            Sales
          </button>
          <button
            type="button"
            onClick={() => setShowProfit((v) => !v)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium transition-colors',
              showProfit
                ? 'border-violet-500/40 bg-violet-500/15 text-violet-300'
                : 'border-border bg-[#0A0F1B] text-slate-500',
            )}
          >
            <span className="h-2 w-2 rounded-full bg-violet-400" />
            Profit
          </button>
          <button
            type="button"
            onClick={() => setShowDeposits((v) => !v)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium transition-colors',
              showDeposits
                ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
                : 'border-border bg-[#0A0F1B] text-slate-500',
            )}
          >
            <span className="h-2 w-2 rounded-full bg-cyan-400" />
            Deposits
          </button>
        </div>
      </CardHeader>

      <CardContent className="flex-1">
        {isLoading ? (
          <div className="flex h-60 items-center justify-center text-xs text-muted sm:h-64">
            Loading financial trend...
          </div>
        ) : !canRenderChart ? (
          <div className="flex h-60 items-center justify-center text-xs text-muted sm:h-64">
            No daily financial series available yet.
          </div>
        ) : (
          <div className="h-60 w-full sm:h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 8, right: 10, left: -8, bottom: 0 }}>
                <defs>
                  <linearGradient id="salesFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10B981" stopOpacity={0.32} />
                    <stop offset="95%" stopColor="#10B981" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="profitFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#A78BFA" stopOpacity={0.32} />
                    <stop offset="95%" stopColor="#A78BFA" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="depositsFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#06B6D4" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#06B6D4" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#1F2A3F" />
                <XAxis dataKey="date" stroke="#94A3B8" fontSize={11} tickLine={false} />
                <YAxis stroke="#94A3B8" fontSize={11} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0F172A',
                    borderColor: '#1F2A3F',
                    borderRadius: '12px',
                    color: '#F8FAFC',
                    fontSize: '12px',
                  }}
                  formatter={(value: unknown) => [`${Number(value ?? 0).toFixed(2)} USDT`]}
                />
                {showSales && (
                  <Area
                    type="monotone"
                    dataKey="sales"
                    name="Net Sales"
                    stroke="#10B981"
                    fill="url(#salesFill)"
                    strokeWidth={2}
                  />
                )}
                {showProfit && (
                  <Area
                    type="monotone"
                    dataKey="profit"
                    name="True Profit"
                    stroke="#A78BFA"
                    fill="url(#profitFill)"
                    strokeWidth={2}
                  />
                )}
                {showDeposits && (
                  <Area
                    type="monotone"
                    dataKey="deposits"
                    name="Deposits"
                    stroke="#06B6D4"
                    fill="url(#depositsFill)"
                    strokeWidth={2}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
