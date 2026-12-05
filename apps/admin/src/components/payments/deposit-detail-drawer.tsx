'use client';

import {
  BSC_MIN_CONFIRMATIONS,
  DepositExceptionCode,
  DepositMethod,
  DepositStatus,
} from '@dsdukan/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Info,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ApiError, apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/cn';

export interface DepositView {
  id: string;
  depositCode: string;
  userId: string;
  userTelegramId: string | null;
  userUsername: string | null;
  method: DepositMethod;
  requestedAmount: string | null;
  creditedAmount: string;
  observedAmount: string | null;
  network: string | null;
  tokenContract: string | null;
  receivingAddress: string | null;
  senderAccountId: string | null;
  providerOrderId: string | null;
  providerTxId: string | null;
  txHash: string | null;
  blockNumber: number | null;
  confirmations: number | null;
  status: DepositStatus;
  exceptionCode: DepositExceptionCode | null;
  verifiedAt: string | null;
  reconciledByStaffId: string | null;
  exceptionReason: string | null;
  providerTimestamp: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DepositDetailView extends DepositView {
  providerMeta: Record<string, unknown> | null;
}

export interface DepositsStatusSummary {
  pending: number;
  confirming: number;
  exception: number;
  verifiedCredited: number;
  expired: number;
  totalVerifiedUsdt: string;
}

export interface DepositsPageResult {
  items: DepositView[];
  total: number;
  page: number;
  limit: number;
  summary: DepositsStatusSummary;
}

export function depositStatusBadgeVariant(
  status: DepositStatus,
): 'success' | 'warning' | 'danger' | 'info' | 'default' {
  switch (status) {
    case DepositStatus.VERIFIED_CREDITED:
      return 'success';
    case DepositStatus.CONFIRMING:
      return 'info';
    case DepositStatus.EXCEPTION:
      return 'danger';
    case DepositStatus.PENDING:
      return 'warning';
    case DepositStatus.EXPIRED:
    default:
      return 'default';
  }
}

export function depositMethodLabel(method: DepositMethod): string {
  switch (method) {
    case DepositMethod.BINANCE_PAY_RO:
      return 'Binance Pay';
    case DepositMethod.BYBIT_PAY_RO:
      return 'Bybit Pay';
    case DepositMethod.BEP20_USDT:
      return 'BEP-20 USDT';
    default:
      return method;
  }
}

export function depositMethodBadgeVariant(
  method: DepositMethod,
): 'success' | 'warning' | 'info' | 'default' {
  switch (method) {
    case DepositMethod.BEP20_USDT:
      return 'success';
    case DepositMethod.BYBIT_PAY_RO:
      return 'info';
    case DepositMethod.BINANCE_PAY_RO:
      return 'warning';
    default:
      return 'default';
  }
}

export function isDepositActiveException(deposit: Pick<DepositView, 'status'>): boolean {
  return deposit.status === DepositStatus.EXCEPTION;
}

export function isDepositRecheckable(
  deposit: Pick<DepositDetailView, 'method' | 'status' | 'txHash' | 'providerMeta'>,
): boolean {
  if (deposit.method === DepositMethod.BEP20_USDT) {
    return (
      Boolean(deposit.txHash?.trim()) &&
      (deposit.status === DepositStatus.PENDING ||
        deposit.status === DepositStatus.CONFIRMING ||
        deposit.status === DepositStatus.EXCEPTION)
    );
  }
  if (deposit.method === DepositMethod.BINANCE_PAY_RO) {
    return deposit.status === DepositStatus.PENDING;
  }
  if (deposit.method === DepositMethod.BYBIT_PAY_RO) {
    const attemptedTxId =
      typeof deposit.providerMeta?.attemptedTxId === 'string'
        ? deposit.providerMeta.attemptedTxId.trim()
        : '';
    return deposit.status === DepositStatus.PENDING && attemptedTxId.length > 0;
  }
  return false;
}

export function buildBscScanTxUrl(txHash: string): string {
  return `https://bscscan.com/tx/${txHash}`;
}

interface DepositDetailDrawerProps {
  depositId: string | null;
  escapeDisabled?: boolean;
  onClose: () => void;
  canReconcile: boolean;
  onOpenReconcile: (deposit: DepositDetailView) => void;
  onRechecked?: (deposit: DepositDetailView) => void;
}

export function DepositDetailDrawer({
  depositId,
  escapeDisabled = false,
  onClose,
  canReconcile,
  onOpenReconcile,
  onRechecked,
}: DepositDetailDrawerProps) {
  const queryClient = useQueryClient();
  const [recheckBusy, setRecheckBusy] = useState(false);
  const [recheckError, setRecheckError] = useState<string | null>(null);

  useEffect(() => {
    setRecheckError(null);
    setRecheckBusy(false);
  }, [depositId]);

  useEffect(() => {
    if (!depositId || escapeDisabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [depositId, escapeDisabled, onClose]);

  const detailQuery = useQuery({
    queryKey: ['payments-deposit-detail', depositId],
    enabled: Boolean(depositId),
    queryFn: () => apiFetch<DepositDetailView>(`/payments/deposits/${depositId}`),
  });

  if (!depositId) return null;

  const deposit = detailQuery.data;
  const activeException = Boolean(deposit && isDepositActiveException(deposit));
  const previousExceptionCode =
    deposit && typeof deposit.providerMeta?.previousExceptionCode === 'string'
      ? deposit.providerMeta.previousExceptionCode
      : null;
  const previousExceptionReason =
    deposit && typeof deposit.providerMeta?.previousExceptionReason === 'string'
      ? deposit.providerMeta.previousExceptionReason
      : null;
  const historicalExceptionCode = !activeException
    ? (deposit?.exceptionCode ?? previousExceptionCode)
    : null;
  const historicalExceptionReason = !activeException
    ? (deposit?.exceptionReason ?? previousExceptionReason)
    : null;

  const showRecheck = Boolean(deposit && canReconcile && isDepositRecheckable(deposit));
  const showReconcile = Boolean(
    deposit && canReconcile && deposit.status !== DepositStatus.VERIFIED_CREDITED,
  );

  const handleRecheck = async () => {
    if (!deposit) return;
    setRecheckError(null);
    setRecheckBusy(true);
    try {
      const updated = await apiFetch<DepositDetailView>(`/payments/deposits/${deposit.id}/recheck`, {
        method: 'POST',
      });
      void queryClient.invalidateQueries({ queryKey: ['payments-deposits'] });
      void queryClient.invalidateQueries({ queryKey: ['payments-deposit-detail', deposit.id] });
      onRechecked?.(updated);
    } catch (err) {
      setRecheckError(err instanceof ApiError ? err.message : 'Unable to recheck deposit');
    } finally {
      setRecheckBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Deposit details"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-3xl flex-col border-l border-border bg-surface shadow-2xl"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate font-mono text-base font-semibold text-ink">
                {deposit ? deposit.depositCode : 'Loading deposit...'}
              </h3>
              {deposit && (
                <>
                  <Badge variant={depositStatusBadgeVariant(deposit.status)}>
                    {deposit.status}
                  </Badge>
                  <Badge variant={depositMethodBadgeVariant(deposit.method)}>
                    {depositMethodLabel(deposit.method)}
                  </Badge>
                </>
              )}
            </div>
            {deposit && (
              <p className="mt-0.5 font-mono text-xs text-muted">
                Customer:{' '}
                {deposit.userTelegramId ? `TG ${deposit.userTelegramId}` : deposit.userId}
                {deposit.userUsername ? ` · @${deposit.userUsername}` : ''} · Created{' '}
                {new Date(deposit.createdAt).toLocaleString()}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {showRecheck && deposit && (
              <Button
                size="sm"
                variant="outline"
                disabled={recheckBusy}
                onClick={handleRecheck}
              >
                <RefreshCw className={cn('h-3.5 w-3.5', recheckBusy && 'animate-spin')} />
                {recheckBusy ? 'Rechecking...' : 'Recheck'}
              </Button>
            )}
            {showReconcile && deposit && (
              <Button size="sm" onClick={() => onOpenReconcile(deposit)}>
                <ShieldCheck className="h-3.5 w-3.5" />
                Reconcile
              </Button>
            )}
            <button
              type="button"
              aria-label="Close drawer"
              onClick={onClose}
              className="rounded-lg p-1 text-muted transition-colors hover:bg-slate-800 hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {recheckError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-4 py-3 text-xs text-rose-300">
              {recheckError}
            </div>
          )}

          {detailQuery.isLoading ? (
            <div className="rounded-xl border border-border bg-[#0B1120] p-4 text-xs text-muted">
              Loading deposit details...
            </div>
          ) : detailQuery.isError || !deposit ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 p-4 text-xs text-rose-300">
              Unable to load deposit details.
            </div>
          ) : (
            <>
              {activeException && (
                <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/35 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-rose-200">Active Exception</p>
                      {deposit.exceptionCode && (
                        <Badge variant="danger">{deposit.exceptionCode}</Badge>
                      )}
                    </div>
                    <p className="text-rose-200/90">
                      {deposit.exceptionReason ?? 'Requires manual Finance review or recheck.'}
                    </p>
                  </div>
                </div>
              )}

              {!activeException && (historicalExceptionCode || historicalExceptionReason) && (
                <div className="flex items-start gap-2.5 rounded-xl border border-border bg-[#0B1120] px-4 py-3 text-xs text-slate-300">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-ink">Historical Exception Context</p>
                      {historicalExceptionCode && (
                        <Badge variant="default">{historicalExceptionCode}</Badge>
                      )}
                    </div>
                    {historicalExceptionReason && (
                      <p className="text-muted">{historicalExceptionReason}</p>
                    )}
                  </div>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-muted">
                    Requested Amount
                  </p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-ink">
                    {deposit.requestedAmount ? `${deposit.requestedAmount} USDT` : 'Flexible'}
                  </p>
                  <p className="font-mono text-[11px] text-muted">Customer intent</p>
                </div>

                <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-muted">
                    Observed Amount
                  </p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-cyan-400">
                    {deposit.observedAmount ? `${deposit.observedAmount} USDT` : '—'}
                  </p>
                  <p className="font-mono text-[11px] text-muted">Gateway / on-chain readout</p>
                </div>

                <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-muted">
                    Credited Amount
                  </p>
                  <p
                    className={cn(
                      'mt-1 font-mono text-lg font-semibold tabular-nums',
                      deposit.status === DepositStatus.VERIFIED_CREDITED
                        ? 'text-emerald-400'
                        : 'text-slate-300',
                    )}
                  >
                    {deposit.creditedAmount} USDT
                  </p>
                  <p className="flex items-center gap-1 font-mono text-[11px] text-muted">
                    {deposit.status === DepositStatus.VERIFIED_CREDITED && (
                      <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                    )}
                    {deposit.verifiedAt
                      ? `Verified ${new Date(deposit.verifiedAt).toLocaleString()}`
                      : 'Not credited'}
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-[#0B1120] p-4">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-ink">
                  Gateway &amp; Blockchain Metadata
                </h4>

                <dl className="mt-3 grid gap-2.5 sm:grid-cols-2">
                  <div className="rounded-lg border border-border/70 bg-surfaceElevated/60 px-3 py-2">
                    <dt className="text-[11px] text-muted">Method / Network</dt>
                    <dd className="mt-0.5 font-mono text-xs text-ink">
                      {deposit.method}
                      {deposit.network ? ` · ${deposit.network}` : ''}
                    </dd>
                  </div>

                  <div className="rounded-lg border border-border/70 bg-surfaceElevated/60 px-3 py-2">
                    <dt className="text-[11px] text-muted">Receiving Account / Address</dt>
                    <dd className="mt-0.5 break-all font-mono text-xs text-ink">
                      {deposit.receivingAddress ?? '—'}
                    </dd>
                  </div>

                  <div className="rounded-lg border border-border/70 bg-surfaceElevated/60 px-3 py-2">
                    <dt className="text-[11px] text-muted">Sender Account ID / Wallet</dt>
                    <dd className="mt-0.5 break-all font-mono text-xs text-ink">
                      {deposit.senderAccountId ?? '—'}
                    </dd>
                  </div>

                  <div className="rounded-lg border border-border/70 bg-surfaceElevated/60 px-3 py-2">
                    <dt className="text-[11px] text-muted">Provider Tx ID</dt>
                    <dd className="mt-0.5 break-all font-mono text-xs text-ink">
                      {deposit.providerTxId ?? '—'}
                    </dd>
                  </div>

                  <div className="rounded-lg border border-border/70 bg-surfaceElevated/60 px-3 py-2">
                    <dt className="text-[11px] text-muted">Provider Order ID</dt>
                    <dd className="mt-0.5 break-all font-mono text-xs text-ink">
                      {deposit.providerOrderId ?? '—'}
                    </dd>
                  </div>

                  <div className="rounded-lg border border-border/70 bg-surfaceElevated/60 px-3 py-2">
                    <dt className="text-[11px] text-muted">Token Contract</dt>
                    <dd className="mt-0.5 break-all font-mono text-xs text-ink">
                      {deposit.tokenContract ?? '—'}
                    </dd>
                  </div>

                  <div className="rounded-lg border border-border/70 bg-surfaceElevated/60 px-3 py-2 sm:col-span-2">
                    <dt className="text-[11px] text-muted">Transaction Hash</dt>
                    <dd className="mt-0.5 flex flex-wrap items-center justify-between gap-2 break-all font-mono text-xs text-ink">
                      <span>{deposit.txHash ?? '—'}</span>
                      {deposit.method === DepositMethod.BEP20_USDT && deposit.txHash && (
                        <a
                          href={buildBscScanTxUrl(deposit.txHash)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 text-[11px] font-medium text-cyan-400 transition-colors hover:bg-cyan-500/20"
                        >
                          View on BscScan
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </dd>
                  </div>

                  <div className="rounded-lg border border-border/70 bg-surfaceElevated/60 px-3 py-2">
                    <dt className="text-[11px] text-muted">Block Number</dt>
                    <dd className="mt-0.5 font-mono text-xs tabular-nums text-ink">
                      {deposit.blockNumber !== null ? deposit.blockNumber : '—'}
                    </dd>
                  </div>

                  <div className="rounded-lg border border-border/70 bg-surfaceElevated/60 px-3 py-2">
                    <dt className="text-[11px] text-muted">Confirmations</dt>
                    <dd className="mt-0.5 font-mono text-xs tabular-nums text-ink">
                      {deposit.confirmations !== null
                        ? deposit.method === DepositMethod.BEP20_USDT
                          ? `${deposit.confirmations} / ${BSC_MIN_CONFIRMATIONS}`
                          : String(deposit.confirmations)
                        : '—'}
                    </dd>
                  </div>

                  <div className="rounded-lg border border-border/70 bg-surfaceElevated/60 px-3 py-2">
                    <dt className="text-[11px] text-muted">Provider Timestamp</dt>
                    <dd className="mt-0.5 font-mono text-xs tabular-nums text-ink">
                      {deposit.providerTimestamp
                        ? new Date(deposit.providerTimestamp).toLocaleString()
                        : '—'}
                    </dd>
                  </div>

                  <div className="rounded-lg border border-border/70 bg-surfaceElevated/60 px-3 py-2">
                    <dt className="text-[11px] text-muted">Expires At / Reconciled By</dt>
                    <dd className="mt-0.5 font-mono text-xs text-ink">
                      {deposit.expiresAt ? new Date(deposit.expiresAt).toLocaleString() : '—'}
                      {deposit.reconciledByStaffId
                        ? ` · Staff ${deposit.reconciledByStaffId}`
                        : ''}
                    </dd>
                  </div>
                </dl>
              </div>

              {deposit.providerMeta && Object.keys(deposit.providerMeta).length > 0 && (
                <div className="rounded-xl border border-border bg-[#0B1120] p-4">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-ink">
                    Provider Metadata
                  </h4>
                  <pre className="mt-2.5 max-h-60 overflow-auto rounded-lg border border-border/70 bg-surface p-3 font-mono text-[11px] text-slate-300">
                    {JSON.stringify(deposit.providerMeta, null, 2)}
                  </pre>
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
