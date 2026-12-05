'use client';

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

export interface OverviewDailyPoint {
  date: string;
  salesUsdt: string;
  depositsUsdt: string;
  orderCount: number;
}

interface SalesDepositsChartProps {
  days: 7 | 14 | 30;
  onDaysChange: (days: 7 | 14 | 30) => void;
  series: OverviewDailyPoint[];
  isLoading: boolean;
}

export function SalesDepositsChart({
  days,
  onDaysChange,
  series,
  isLoading,
}: SalesDepositsChartProps) {
  const chartData = series.map((pt) => ({
    date: pt.date.slice(5),
    sales: Number(pt.salesUsdt),
    deposits: Number(pt.depositsUsdt),
    orderCount: pt.orderCount,
  }));

  const canRenderChart =
    typeof window !== 'undefined' && typeof window.ResizeObserver !== 'undefined' && chartData.length > 0;

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle>Sales vs. Verified Deposits (USDT)</CardTitle>
          <p className="mt-0.5 text-xs text-muted">
            Daily UTC net revenue and credited crypto deposit volume.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-border bg-[#0A0F1B] p-1 text-xs">
          {([7, 14, 30] as const).map((windowDays) => (
            <button
              key={windowDays}
              type="button"
              onClick={() => onDaysChange(windowDays)}
              className={cn(
                'rounded-lg px-3 py-1 font-medium transition-colors',
                days === windowDays
                  ? 'bg-emerald-500/15 text-emerald-400'
                  : 'text-slate-400 hover:text-slate-200',
              )}
            >
              {windowDays}d
            </button>
          ))}
        </div>
      </CardHeader>

      <CardContent>
        {isLoading ? (
          <div className="flex h-64 items-center justify-center text-xs text-muted">
            Loading sales and deposits trend...
          </div>
        ) : !canRenderChart ? (
          <div className="flex h-64 items-center justify-center text-xs text-muted">
            No daily financial series available yet.
          </div>
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="salesFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#22C55E" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#22C55E" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="depositsFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#06B6D4" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#06B6D4" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#1F2A3F" />
                <XAxis dataKey="date" stroke="#94A3B8" fontSize={11} />
                <YAxis stroke="#94A3B8" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#111827',
                    borderColor: '#1F2A3F',
                    borderRadius: '12px',
                    color: '#F8FAFC',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="sales"
                  name="Net Sales (USDT)"
                  stroke="#22C55E"
                  fill="url(#salesFill)"
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="deposits"
                  name="Deposits (USDT)"
                  stroke="#06B6D4"
                  fill="url(#depositsFill)"
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
