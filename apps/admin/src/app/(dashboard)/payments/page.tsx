'use client';

import {
  BSC_MIN_CONFIRMATIONS,
  DepositExceptionCode,
  DepositMethod,
  DepositStatus,
  Permission,
} from '@dsdukan/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ExternalLink, Eye, Search, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import {
  buildBscScanTxUrl,
  DepositDetailDrawer,
  DepositDetailView,
  depositMethodBadgeVariant,
  depositMethodLabel,
  DepositsPageResult,
  depositStatusBadgeVariant,
  isDepositActiveException,
} from '@/components/payments/deposit-detail-drawer';
import { ReconcileDepositModal } from '@/components/payments/reconcile-deposit-modal';
import { AccessDenied } from '@/components/ui/access-denied';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { apiFetch } from '@/lib/api-client';
import { usePermissions } from '@/lib/auth-context';
import { cn } from '@/lib/cn';

function truncateHash(hash: string): string {
  if (hash.length <= 18) return hash;
  return `${hash.slice(0, 10)}...${hash.slice(-6)}`;
}

export default function PaymentsPage() {
  const { can } = usePermissions();
  const allowed = can(Permission.PAYMENTS_VIEW);
  const canReconcile = can(Permission.PAYMENTS_RECONCILE);
  const canManagePaymentSettings = can(Permission.SETTINGS_MANAGE);
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [methodFilter, setMethodFilter] = useState('');
  const [exceptionCodeFilter, setExceptionCodeFilter] = useState('');
  const [page, setPage] = useState(1);

  const [detailDepositId, setDetailDepositId] = useState<string | null>(null);
  const [reconcileTarget, setReconcileTarget] = useState<DepositDetailView | null>(null);

  const queryParams = new URLSearchParams({
    page: String(page),
    limit: '20',
  });
  if (search.trim()) queryParams.set('search', search.trim());
  if (statusFilter) queryParams.set('status', statusFilter);
  if (methodFilter) queryParams.set('method', methodFilter);
  if (exceptionCodeFilter) queryParams.set('exceptionCode', exceptionCodeFilter);

  const depositsQuery = useQuery({
    queryKey: ['payments-deposits', search, statusFilter, methodFilter, exceptionCodeFilter, page],
    enabled: allowed,
    queryFn: () => apiFetch<DepositsPageResult>(`/payments/deposits?${queryParams.toString()}`),
  });

  if (!allowed) {
    return <AccessDenied requiredPermission={Permission.PAYMENTS_VIEW} />;
  }

  const deposits = depositsQuery.data?.items ?? [];
  const total = depositsQuery.data?.total ?? 0;
  const summary = depositsQuery.data?.summary;
  const totalPages = Math.max(1, Math.ceil(total / 20));
  const exceptionsOnlyActive = statusFilter === DepositStatus.EXCEPTION;

  const invalidateDepositData = (targetId?: string) => {
    void queryClient.invalidateQueries({ queryKey: ['payments-deposits'] });
    if (targetId) {
      void queryClient.invalidateQueries({ queryKey: ['payments-deposit-detail', targetId] });
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Payments &amp; exception console</h1>
          <p className="mt-1 text-sm text-muted">
            Monitor Binance Pay, Bybit Pay, and BEP-20 USDT deposits, blockchain confirmations, and
            Finance reconciliation exceptions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManagePaymentSettings && (
            <Link href="/payment-settings">
              <Button type="button" variant="outline" size="sm">
                <Wallet className="h-3.5 w-3.5" />
                Payment Settings
              </Button>
            </Link>
          )}
          <Button
            type="button"
            variant={exceptionsOnlyActive ? 'danger' : 'outline'}
            size="sm"
            onClick={() => {
              setStatusFilter(exceptionsOnlyActive ? '' : DepositStatus.EXCEPTION);
              setPage(1);
            }}
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            Exceptions Only
            {summary ? ` (${summary.exception})` : ''}
          </Button>
          <div className="rounded-xl border border-border bg-surface px-3 py-1.5 text-xs text-muted">
            Matched: <span className="font-mono font-semibold text-ink">{total}</span>
          </div>
        </div>
      </div>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Card>
          <CardContent className="p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Pending</p>
            <p className="mt-1 font-mono text-xl font-bold tabular-nums text-amber-400">
              {summary ? summary.pending : '—'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Confirming
            </p>
            <p className="mt-1 font-mono text-xl font-bold tabular-nums text-cyan-400">
              {summary ? summary.confirming : '—'}
            </p>
          </CardContent>
        </Card>

        <Card className="border-rose-500/25">
          <CardContent className="p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Exceptions
            </p>
            <p className="mt-1 font-mono text-xl font-bold tabular-nums text-rose-400">
              {summary ? summary.exception : '—'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Credited
            </p>
            <p className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-400">
              {summary ? summary.verifiedCredited : '—'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Expired</p>
            <p className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-300">
              {summary ? summary.expired : '—'}
            </p>
          </CardContent>
        </Card>

        <Card className="border-emerald-500/30 bg-gradient-to-b from-emerald-500/10 to-surface">
          <CardContent className="p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Verified Volume
            </p>
            <p className="mt-1 font-mono text-lg font-bold tabular-nums text-emerald-400">
              {summary ? `${summary.totalVerifiedUsdt} USDT` : '—'}
            </p>
          </CardContent>
        </Card>
      </section>

      <Card className="p-4">
        <div className="grid gap-3 md:grid-cols-12 md:items-center">
          <div className="relative md:col-span-5">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
            <Input
              aria-label="Search deposits"
              placeholder="Search deposit code, txHash, TxID, Order ID, Telegram ID..."
              className="pl-9"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <div className="md:col-span-2">
            <Select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              {Object.values(DepositStatus).map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </Select>
          </div>

          <div className="md:col-span-2">
            <Select
              aria-label="Filter by method"
              value={methodFilter}
              onChange={(e) => {
                setMethodFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All methods</option>
              {Object.values(DepositMethod).map((method) => (
                <option key={method} value={method}>
                  {depositMethodLabel(method)}
                </option>
              ))}
            </Select>
          </div>

          <div className="md:col-span-3">
            <Select
              aria-label="Filter by exception code"
              value={exceptionCodeFilter}
              onChange={(e) => {
                setExceptionCodeFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All exception codes</option>
              {Object.values(DepositExceptionCode).map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </Card>

      <Card>
        {depositsQuery.isLoading ? (
          <div className="p-6 text-sm text-muted">Loading deposits...</div>
        ) : depositsQuery.isError ? (
          <div className="p-6 text-sm text-rose-400">Failed to load deposits.</div>
        ) : deposits.length === 0 ? (
          <div className="p-6 text-sm text-muted">No matching deposits found.</div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Deposit</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Amounts</TableHead>
                <TableHead>Gateway / Chain Ref</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {deposits.map((deposit) => {
                const activeException = isDepositActiveException(deposit);
                return (
                  <TableRow
                    key={deposit.id}
                    className={cn(activeException && 'bg-rose-950/15 hover:bg-rose-950/25')}
                  >
                    <TableCell>
                      <div className="space-y-1">
                        <p className="font-mono text-xs font-semibold text-ink">
                          {deposit.depositCode}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant={depositMethodBadgeVariant(deposit.method)}>
                            {depositMethodLabel(deposit.method)}
                          </Badge>
                          <span className="text-[11px] text-muted">
                            {new Date(deposit.createdAt).toLocaleString()}
                          </span>
                        </div>
                      </div>
                    </TableCell>

                    <TableCell>
                      <div>
                        <p className="text-xs font-medium text-ink">
                          {deposit.userUsername
                            ? `@${deposit.userUsername}`
                            : deposit.userTelegramId
                              ? `TG ${deposit.userTelegramId}`
                              : deposit.userId}
                        </p>
                        {deposit.userTelegramId && (
                          <p className="font-mono text-[11px] text-muted">
                            TG {deposit.userTelegramId}
                          </p>
                        )}
                      </div>
                    </TableCell>

                    <TableCell>
                      <div className="space-y-0.5">
                        <p
                          className={cn(
                            'font-mono text-xs font-semibold tabular-nums',
                            deposit.status === DepositStatus.VERIFIED_CREDITED
                              ? 'text-emerald-400'
                              : 'text-ink',
                          )}
                        >
                          {deposit.status === DepositStatus.VERIFIED_CREDITED
                            ? `${deposit.creditedAmount} USDT`
                            : deposit.observedAmount
                              ? `${deposit.observedAmount} USDT`
                              : deposit.requestedAmount
                                ? `${deposit.requestedAmount} USDT`
                                : '—'}
                        </p>
                        <p className="font-mono text-[11px] tabular-nums text-muted">
                          {deposit.observedAmount ? `Obs ${deposit.observedAmount}` : 'Obs —'}
                          {deposit.requestedAmount ? ` · Req ${deposit.requestedAmount}` : ''}
                        </p>
                      </div>
                    </TableCell>

                    <TableCell>
                      <div className="space-y-1">
                        {deposit.method === DepositMethod.BEP20_USDT && deposit.txHash ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <a
                              href={buildBscScanTxUrl(deposit.txHash)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-mono text-xs text-cyan-400 hover:underline"
                            >
                              {truncateHash(deposit.txHash)}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                            {deposit.confirmations !== null && (
                              <Badge variant="info">
                                {deposit.confirmations}/{BSC_MIN_CONFIRMATIONS} confs
                              </Badge>
                            )}
                          </div>
                        ) : (
                          <p className="font-mono text-xs text-ink">
                            {deposit.providerTxId ??
                              deposit.providerOrderId ??
                              deposit.senderAccountId ??
                              'Awaiting submission'}
                          </p>
                        )}
                        {deposit.senderAccountId && (
                          <p className="font-mono text-[11px] text-muted">
                            Sender: {deposit.senderAccountId}
                          </p>
                        )}
                      </div>
                    </TableCell>

                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={depositStatusBadgeVariant(deposit.status)}>
                          {deposit.status}
                        </Badge>
                        {activeException && deposit.exceptionCode && (
                          <Badge variant="danger">{deposit.exceptionCode}</Badge>
                        )}
                      </div>
                    </TableCell>

                    <TableCell>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setDetailDepositId(deposit.id)}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Inspect
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted">
            <span className="tabular-nums">
              Page {page} of {totalPages}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </Card>

      <DepositDetailDrawer
        depositId={detailDepositId}
        escapeDisabled={Boolean(reconcileTarget)}
        onClose={() => setDetailDepositId(null)}
        canReconcile={canReconcile}
        onOpenReconcile={(deposit) => setReconcileTarget(deposit)}
      />

      <ReconcileDepositModal
        open={Boolean(reconcileTarget)}
        onOpenChange={(open) => {
          if (!open) setReconcileTarget(null);
        }}
        deposit={reconcileTarget}
        onReconciled={() => invalidateDepositData(reconcileTarget?.id)}
      />
    </div>
  );
}
