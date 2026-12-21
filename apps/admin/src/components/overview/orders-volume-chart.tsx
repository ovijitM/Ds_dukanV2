'use client';

import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { OverviewDailyPoint } from './overview.types';

interface OrdersVolumeChartProps {
  series: OverviewDailyPoint[];
  isLoading: boolean;
  rangeLabel: string;
}

export function OrdersVolumeChart({ series, isLoading, rangeLabel }: OrdersVolumeChartProps) {
  const chartData = series.map((pt) => ({
    date: pt.date.slice(5),
    completed: pt.completedCount ?? 0,
    pending: pt.pendingCount ?? 0,
    failed: pt.failedCount ?? 0,
  }));

  const canRenderChart =
    typeof window !== 'undefined' &&
    typeof window.ResizeObserver !== 'undefined' &&
    chartData.length > 0;

  return (
    <Card className="flex h-full flex-col">
      <CardHeader className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>Daily Orders Volume</CardTitle>
          <p className="mt-0.5 text-xs text-muted">
            Completed vs. in-flight vs. failed/refunded orders · {rangeLabel}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            Completed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-amber-400" />
            Pending
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-rose-400" />
            Failed
          </span>
        </div>
      </CardHeader>

      <CardContent className="flex-1">
        {isLoading ? (
          <div className="flex h-60 items-center justify-center text-xs text-muted sm:h-64">
            Loading daily order volume...
          </div>
        ) : !canRenderChart ? (
          <div className="flex h-60 items-center justify-center text-xs text-muted sm:h-64">
            No order volume recorded yet.
          </div>
        ) : (
          <div className="h-60 w-full sm:h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 10, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1F2A3F" vertical={false} />
                <XAxis dataKey="date" stroke="#94A3B8" fontSize={11} tickLine={false} />
                <YAxis stroke="#94A3B8" fontSize={11} allowDecimals={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0F172A',
                    borderColor: '#1F2A3F',
                    borderRadius: '12px',
                    color: '#F8FAFC',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="completed" name="Completed" stackId="orders" fill="#10B981" radius={[0, 0, 0, 0]} />
                <Bar dataKey="pending" name="Pending" stackId="orders" fill="#F59E0B" />
                <Bar dataKey="failed" name="Failed / Refunded" stackId="orders" fill="#F43F5E" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
