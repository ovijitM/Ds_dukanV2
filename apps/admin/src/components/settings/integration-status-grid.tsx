'use client';

import {
  Activity,
  BellRing,
  Bot,
  Cpu,
  Database,
  Link2,
  RefreshCw,
  Server,
  Wallet,
  Workflow,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/cn';

export type IntegrationHealthState =
  | 'CONNECTED'
  | 'CONFIGURED'
  | 'DEGRADED'
  | 'ERROR'
  | 'NOT_CONFIGURED';

export type IntegrationCategory = 'infrastructure' | 'bots' | 'payments' | 'apis';

export interface IntegrationStatusItem {
  id: string;
  name: string;
  category: IntegrationCategory;
  status: IntegrationHealthState;
  summary: string;
  details: string[];
  latencyMs: number | null;
}

export interface IntegrationsStatusSnapshot {
  checkedAt: string;
  items: IntegrationStatusItem[];
}

const CATEGORY_LABELS: Record<IntegrationCategory, string> = {
  infrastructure: 'Infrastructure',
  bots: 'Telegram Bots',
  payments: 'Payment & Blockchain',
  apis: '3rd-Party & Alerts',
};

function iconForIntegration(id: string): LucideIcon {
  switch (id) {
    case 'mongodb':
      return Database;
    case 'redis':
      return Server;
    case 'worker':
      return Cpu;
    case 'customer_bot':
      return Bot;
    case 'order_bots':
      return Workflow;
    case 'bsc_rpc':
      return Link2;
    case 'binance_pay':
    case 'bybit_pay':
      return Wallet;
    case 'topup_providers':
      return Zap;
    case 'observability':
      return BellRing;
    default:
      return Activity;
  }
}

function statusBadgeVariant(
  status: IntegrationHealthState,
): 'success' | 'info' | 'warning' | 'danger' | 'default' {
  switch (status) {
    case 'CONNECTED':
      return 'success';
    case 'CONFIGURED':
      return 'info';
    case 'DEGRADED':
      return 'warning';
    case 'ERROR':
      return 'danger';
    default:
      return 'default';
  }
}

function statusLabel(status: IntegrationHealthState): string {
  switch (status) {
    case 'CONNECTED':
      return 'Connected';
    case 'CONFIGURED':
      return 'Configured';
    case 'DEGRADED':
      return 'Degraded';
    case 'ERROR':
      return 'Error';
    default:
      return 'Not configured';
  }
}

function statusBorderAccent(status: IntegrationHealthState): string {
  switch (status) {
    case 'CONNECTED':
      return 'border-emerald-500/25';
    case 'CONFIGURED':
      return 'border-sky-500/25';
    case 'DEGRADED':
      return 'border-amber-500/35';
    case 'ERROR':
      return 'border-rose-500/40';
    default:
      return 'border-border';
  }
}

interface IntegrationStatusGridProps {
  snapshot: IntegrationsStatusSnapshot;
  isRefreshing: boolean;
  onRefresh: () => void;
  categories?: IntegrationCategory[];
  title?: string;
  description?: string;
}

export function IntegrationStatusGrid({
  snapshot,
  isRefreshing,
  onRefresh,
  categories,
  title = 'Integrations & service status',
  description = 'Live connectivity for MongoDB, Redis, Telegram bots, on-chain RPC, and third-party APIs.',
}: IntegrationStatusGridProps) {
  const visibleItems = categories
    ? snapshot.items.filter((item) => categories.includes(item.category))
    : snapshot.items;

  const healthyCount = visibleItems.filter(
    (item) => item.status === 'CONNECTED' || item.status === 'CONFIGURED',
  ).length;
  const attentionCount = visibleItems.filter(
    (item) => item.status === 'DEGRADED' || item.status === 'ERROR',
  ).length;
  const unconfiguredCount = visibleItems.filter(
    (item) => item.status === 'NOT_CONFIGURED',
  ).length;

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-400" />
            {title}
          </CardTitle>
          <p className="mt-1 text-xs text-muted">
            {description} Checked {new Date(snapshot.checkedAt).toLocaleTimeString()}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="success">{healthyCount} Active</Badge>
          {attentionCount > 0 && <Badge variant="warning">{attentionCount} Attention</Badge>}
          {unconfiguredCount > 0 && <Badge variant="default">{unconfiguredCount} Optional / Off</Badge>}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isRefreshing}
            onClick={onRefresh}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', isRefreshing && 'animate-spin')} />
            {isRefreshing ? 'Checking...' : 'Refresh status'}
          </Button>
        </div>
      </CardHeader>

      <CardContent>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {visibleItems.map((item) => {
            const Icon = iconForIntegration(item.id);
            return (
              <div
                key={item.id}
                data-testid={`integration-card-${item.id}`}
                className={cn(
                  'flex flex-col justify-between rounded-xl border bg-[#0B1120] p-4 transition-colors',
                  statusBorderAccent(item.status),
                )}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-slate-200">
                        <Icon className="h-4 w-4" />
                      </div>
                      <div>
                        <p className="text-xs font-semibold text-ink">{item.name}</p>
                        <p className="text-[11px] text-muted">{CATEGORY_LABELS[item.category]}</p>
                      </div>
                    </div>
                    <Badge variant={statusBadgeVariant(item.status)}>
                      {statusLabel(item.status)}
                    </Badge>
                  </div>

                  <p className="text-xs font-medium text-slate-200">{item.summary}</p>
                </div>

                <div className="mt-3 flex flex-wrap items-end justify-between gap-2 border-t border-border/60 pt-2.5">
                  <ul className="space-y-0.5 text-[11px] text-muted">
                    {item.details.map((line, idx) => (
                      <li key={idx}>{line}</li>
                    ))}
                  </ul>
                  {item.latencyMs !== null && (
                    <span className="font-mono text-[11px] tabular-nums text-emerald-400">
                      {item.latencyMs}ms
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
