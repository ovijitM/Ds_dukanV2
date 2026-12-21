'use client';

import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { OverviewAnalyticsResponse } from './overview.types';

interface OrderMixChartsProps {
  statusBreakdown?: OverviewAnalyticsResponse['statusBreakdown'];
  fulfillmentBreakdown?: OverviewAnalyticsResponse['fulfillmentBreakdown'];
  includeFinancials: boolean;
  isLoading: boolean;
}

interface SliceItem {
  name: string;
  value: number;
  color: string;
  sub?: string;
}

function MiniDonut({ title, slices }: { title: string; slices: SliceItem[] }) {
  const total = slices.reduce((sum, s) => sum + s.value, 0);
  const activeSlices = slices.filter((s) => s.value > 0);
  const canRender = typeof window !== 'undefined' && typeof window.ResizeObserver !== 'undefined';

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-[#0B1120] p-3.5">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-ink">{title}</p>
        <span className="font-mono text-[11px] tabular-nums text-muted">{total} total</span>
      </div>

      <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-2">
        <div className="relative mx-auto h-36 w-36">
          {total === 0 || !canRender ? (
            <div className="flex h-full w-full items-center justify-center rounded-full border-4 border-dashed border-slate-800 text-[11px] text-muted">
              No data
            </div>
          ) : (
            <>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={activeSlices}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={38}
                    outerRadius={58}
                    paddingAngle={2}
                    stroke="none"
                  >
                    {activeSlices.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0F172A',
                      borderColor: '#1F2A3F',
                      borderRadius: '10px',
                      color: '#F8FAFC',
                      fontSize: '12px',
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="font-mono text-base font-bold tabular-nums text-ink">{total}</span>
                <span className="text-[10px] text-muted">orders</span>
              </div>
            </>
          )}
        </div>

        <div className="space-y-2 text-xs">
          {slices.map((slice) => {
            const pct = total > 0 ? Math.round((slice.value / total) * 100) : 0;
            return (
              <div key={slice.name} className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: slice.color }}
                  />
                  <span className="truncate text-slate-300">{slice.name}</span>
                </div>
                <div className="shrink-0 text-right font-mono tabular-nums">
                  <span className="font-semibold text-ink">{slice.value}</span>
                  <span className="ml-1.5 text-[11px] text-muted">({pct}%)</span>
                  {slice.sub && (
                    <p className="text-[10px] text-slate-400">{slice.sub}</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function OrderMixCharts({
  statusBreakdown,
  fulfillmentBreakdown,
  includeFinancials,
  isLoading,
}: OrderMixChartsProps) {
  const statusSlices: SliceItem[] = [
    { name: 'Completed', value: statusBreakdown?.completed ?? 0, color: '#10B981' },
    { name: 'In Progress', value: statusBreakdown?.inProgress ?? 0, color: '#06B6D4' },
    { name: 'Queued', value: statusBreakdown?.queued ?? 0, color: '#F59E0B' },
    { name: 'Refunded', value: statusBreakdown?.refunded ?? 0, color: '#A78BFA' },
    { name: 'Failed', value: statusBreakdown?.failed ?? 0, color: '#F43F5E' },
  ];

  const modeSlices: SliceItem[] = [
    {
      name: 'Manual Group',
      value: fulfillmentBreakdown?.manualGroup.count ?? 0,
      color: '#F59E0B',
      sub: includeFinancials ? `${Number(fulfillmentBreakdown?.manualGroup.revenueUsdt ?? 0).toFixed(2)} USDT` : undefined,
    },
    {
      name: 'Auto Stock',
      value: fulfillmentBreakdown?.autoStock.count ?? 0,
      color: '#10B981',
      sub: includeFinancials ? `${Number(fulfillmentBreakdown?.autoStock.revenueUsdt ?? 0).toFixed(2)} USDT` : undefined,
    },
    {
      name: 'Auto API',
      value: fulfillmentBreakdown?.autoApi.count ?? 0,
      color: '#38BDF8',
      sub: includeFinancials ? `${Number(fulfillmentBreakdown?.autoApi.revenueUsdt ?? 0).toFixed(2)} USDT` : undefined,
    },
  ];

  return (
    <Card className="flex h-full flex-col">
      <CardHeader>
        <CardTitle>Order Status &amp; Fulfillment Mix</CardTitle>
        <p className="mt-0.5 text-xs text-muted">
          Distribution across order outcomes and delivery pipelines.
        </p>
      </CardHeader>
      <CardContent className="flex-1">
        {isLoading ? (
          <div className="flex h-52 items-center justify-center text-xs text-muted">
            Loading order distribution...
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            <MiniDonut title="Order Statuses" slices={statusSlices} />
            <MiniDonut title="Fulfillment Modes" slices={modeSlices} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
