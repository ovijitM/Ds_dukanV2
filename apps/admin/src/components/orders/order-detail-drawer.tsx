'use client';

import {
  compareUsdt,
  CustomerInfoPromptType,
  FulfillmentMode,
  OrderStatus,
  StockItemStatus,
} from '@dsdukan/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  FileImage,
  KeyRound,
  Repeat2,
  RotateCcw,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/cn';

export interface OrderTimelineView {
  status: OrderStatus;
  actor: string;
  note: string;
  at: string;
}

export interface OrderStockItemSummary {
  id: string;
  maskedPreview: string;
  status: StockItemStatus;
  assignedAt: string | null;
}

export interface OrderSummaryView {
  id: string;
  orderCode: string;
  idempotencyKey: string;
  userId: string;
  userTelegramId: string | null;
  userUsername: string | null;
  productId: string;
  productName: string | null;
  productSlug?: string | null;
  invoiceEligible?: boolean;
  packageId: string;
  packageName: string | null;
  quantity: number;
  unitPrice: string;
  unitCostPrice?: string;
  totalAmount: string;
  refundedAmount: string;
  refundedQuantity: number;
  fulfillmentMode: FulfillmentMode;
  status: OrderStatus;
  assignedGroupId: string | null;
  assignedOrderBotId: string | null;
  claimedByOperatorTelegramId: string | null;
  claimedByStaffId: string | null;
  claimedAt: string | null;
  failureReason: string | null;
  referralCommissionPaid: boolean;
  referralCommissionStatus?: string;
  referralCommissionPaidAt?: string | null;
  referralCommissionRatePct?: number;
  referralCommissionAmount?: string;
  referralCommissionClawedBack: boolean;
  customerInputsPurgedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrderFulfillmentMeta {
  providerKey?: string;
  sparkJobId?: string;
  sparkPicks?: Record<string, number>;
  apiJobStartedAt?: string;
  midasbuyOrderNumbers?: string[];
  characName?: string;
  targetUc?: number;
  expectedCodes?: number;
  creditedUc?: number;
  remainingUc?: number;
  errorCodes?: string[];
  fallbackReason?: string;
}

export interface OrderDetailView extends OrderSummaryView {
  customerInputsPlain: Record<string, string>;
  hasSensitiveInputs: boolean;
  awaitingCustomerInfo: boolean;
  customerInfoRequestedAt: Date | string | null;
  customerInfoPromptType: CustomerInfoPromptType | null;
  slaPausedDurationMs: number;
  slaWarnedAt: string | null;
  externalApiRef: string | null;
  fulfillmentMeta?: OrderFulfillmentMeta | null;
  statusTimeline: OrderTimelineView[];
  stockItems: OrderStockItemSummary[];
}

export function orderStatusBadgeVariant(
  status: OrderStatus,
): 'success' | 'warning' | 'danger' | 'info' | 'default' {
  switch (status) {
    case OrderStatus.COMPLETED:
      return 'success';
    case OrderStatus.PARTIALLY_REFUNDED:
    case OrderStatus.FAILED_PENDING_REFUND:
      return 'warning';
    case OrderStatus.REFUNDED:
    case OrderStatus.REJECTED_NO_REFUND:
      return 'danger';
    case OrderStatus.PAID:
    case OrderStatus.PROCESSING_API:
    case OrderStatus.QUEUED_MANUAL:
    case OrderStatus.IN_PROGRESS_MANUAL:
      return 'info';
    default:
      return 'default';
  }
}

export function fulfillmentModeBadgeVariant(
  mode: FulfillmentMode,
): 'success' | 'warning' | 'info' | 'default' {
  switch (mode) {
    case FulfillmentMode.AUTO_STOCK:
      return 'success';
    case FulfillmentMode.AUTO_API:
      return 'info';
    case FulfillmentMode.MANUAL_GROUP:
      return 'warning';
    default:
      return 'default';
  }
}

function stockStatusBadgeVariant(
  status: StockItemStatus,
): 'success' | 'warning' | 'danger' | 'info' | 'default' {
  switch (status) {
    case StockItemStatus.AVAILABLE:
      return 'success';
    case StockItemStatus.RESERVED:
      return 'warning';
    case StockItemStatus.SOLD:
      return 'info';
    case StockItemStatus.INVALID:
      return 'danger';
    default:
      return 'default';
  }
}

const REFUNDABLE_STATUSES = new Set<OrderStatus>([
  OrderStatus.PROCESSING_API,
  OrderStatus.QUEUED_MANUAL,
  OrderStatus.IN_PROGRESS_MANUAL,
  OrderStatus.COMPLETED,
  OrderStatus.PARTIALLY_REFUNDED,
  OrderStatus.FAILED_PENDING_REFUND,
]);

const NON_REJECTABLE_STATUSES = new Set<OrderStatus>([
  OrderStatus.COMPLETED,
  OrderStatus.PARTIALLY_REFUNDED,
  OrderStatus.REFUNDED,
  OrderStatus.REJECTED_NO_REFUND,
]);

export function isOrderRefundable(order: OrderSummaryView): boolean {
  if (!REFUNDABLE_STATUSES.has(order.status)) return false;
  const remainingQty = order.quantity - order.refundedQuantity;
  return remainingQty > 0 && compareUsdt(order.totalAmount, order.refundedAmount) > 0;
}

export function isOrderRejectableWithoutRefund(order: OrderSummaryView): boolean {
  return !NON_REJECTABLE_STATUSES.has(order.status);
}

function formatPausedMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0s';
  const secs = Math.round(ms / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
}

interface OrderDetailDrawerProps {
  orderId: string | null;
  escapeDisabled?: boolean;
  onClose: () => void;
  canRefund: boolean;
  canCompleteManual: boolean;
  canReassignManual: boolean;
  canRejectNoRefund: boolean;
  onOpenRefund: (order: OrderDetailView) => void;
  onOpenReject: (order: OrderDetailView) => void;
  onOpenManualComplete: (order: OrderDetailView) => void;
  onOpenReassign: (order: OrderDetailView) => void;
}

export function OrderDetailDrawer({
  orderId,
  escapeDisabled = false,
  onClose,
  canRefund,
  canCompleteManual,
  canReassignManual,
  canRejectNoRefund,
  onOpenRefund,
  onOpenReject,
  onOpenManualComplete,
  onOpenReassign,
}: OrderDetailDrawerProps) {
  const [invoiceNotice, setInvoiceNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );

  useEffect(() => {
    setInvoiceNotice(null);
  }, [orderId]);

  useEffect(() => {
    if (!orderId || escapeDisabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [orderId, escapeDisabled, onClose]);

  const detailQuery = useQuery({
    queryKey: ['order-detail', orderId],
    enabled: Boolean(orderId),
    queryFn: () => apiFetch<OrderDetailView>(`/orders/${orderId}`),
  });

  const sendInvoiceMutation = useMutation({
    mutationFn: (targetOrderId: string) =>
      apiFetch<{ orderCode: string; sent: boolean }>(`/orders/${targetOrderId}/send-invoice`, {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setInvoiceNotice({
        kind: 'ok',
        text: `Invoice screenshot for ${res.orderCode} sent to customer on Telegram.`,
      });
    },
    onError: (err) => {
      setInvoiceNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to send invoice screenshot.',
      });
    },
  });

  const order = detailQuery.data;
  const isInvoiceReady = Boolean(
    order &&
      order.invoiceEligible &&
      (order.status === OrderStatus.COMPLETED || order.status === OrderStatus.PARTIALLY_REFUNDED),
  );
  const isOpenManual = Boolean(
    order &&
      order.fulfillmentMode === FulfillmentMode.MANUAL_GROUP &&
      [OrderStatus.QUEUED_MANUAL, OrderStatus.IN_PROGRESS_MANUAL].includes(order.status),
  );
  const isEscalatedAutoApi = Boolean(
    order &&
      order.fulfillmentMode === FulfillmentMode.AUTO_API &&
      order.status === OrderStatus.FAILED_PENDING_REFUND,
  );
  const showCompleteButton = Boolean((isOpenManual || isEscalatedAutoApi) && canCompleteManual);
  const showReassignButton = Boolean(isOpenManual && canReassignManual);
  const showRefundButton = Boolean(order && canRefund && isOrderRefundable(order));
  const showRejectButton = Boolean(
    order && canRejectNoRefund && isOrderRejectableWithoutRefund(order),
  );
  const inputEntries = order ? Object.entries(order.customerInputsPlain ?? {}) : [];

  if (!orderId) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Order fulfillment details"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-3xl flex-col border-l border-border bg-surface shadow-2xl"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate font-mono text-base font-semibold text-ink">
                {order ? order.orderCode : 'Loading order...'}
              </h3>
              {order && (
                <>
                  <Badge variant={orderStatusBadgeVariant(order.status)}>{order.status}</Badge>
                  <Badge variant={fulfillmentModeBadgeVariant(order.fulfillmentMode)}>
                    {order.fulfillmentMode}
                  </Badge>
                </>
              )}
            </div>
            {order && (
              <p className="mt-0.5 font-mono text-xs text-muted">
                Customer: {order.userTelegramId ? `TG ${order.userTelegramId}` : order.userId}
                {order.userUsername ? ` · @${order.userUsername}` : ''} ·{' '}
                {order.productName ?? order.productId} / {order.packageName ?? order.packageId}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isInvoiceReady && order && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={sendInvoiceMutation.isPending}
                  onClick={() => {
                    setInvoiceNotice(null);
                    sendInvoiceMutation.mutate(order.id);
                  }}
                >
                  <Send className="h-3.5 w-3.5 text-emerald-400" />
                  {sendInvoiceMutation.isPending ? 'Sending...' : 'Send Invoice SS'}
                </Button>
                <a
                  href={`/api/v1/orders/${order.id}/invoice.png`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-[#0B1120] px-2.5 text-xs font-medium text-slate-200 transition-colors hover:border-cyan-500/50 hover:text-ink"
                >
                  <FileImage className="h-3.5 w-3.5 text-cyan-400" />
                  View SS
                </a>
              </>
            )}
            {showCompleteButton && order && (
              <Button size="sm" onClick={() => onOpenManualComplete(order)}>
                <CheckCircle2 className="h-3.5 w-3.5" />
                Manual Complete
              </Button>
            )}
            {showReassignButton && order && (
              <Button size="sm" variant="outline" onClick={() => onOpenReassign(order)}>
                <Repeat2 className="h-3.5 w-3.5" />
                Force Reassign
              </Button>
            )}
            {showRefundButton && order && (
              <Button size="sm" onClick={() => onOpenRefund(order)}>
                <RotateCcw className="h-3.5 w-3.5" />
                Refund Order
              </Button>
            )}
            {showRejectButton && order && (
              <Button size="sm" variant="danger" onClick={() => onOpenReject(order)}>
                <Ban className="h-3.5 w-3.5" />
                Reject Without Refund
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
          {detailQuery.isLoading ? (
            <div className="rounded-xl border border-border bg-[#0B1120] p-4 text-xs text-muted">
              Loading order details...
            </div>
          ) : detailQuery.isError || !order ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 p-4 text-xs text-rose-300">
              Unable to load order details.
            </div>
          ) : (
            <>
              {invoiceNotice && (
                <div
                  className={cn(
                    'flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs',
                    invoiceNotice.kind === 'ok'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                      : 'border-rose-500/35 bg-rose-950/40 text-rose-200',
                  )}
                >
                  <FileImage className="h-4 w-4 shrink-0" />
                  <span>{invoiceNotice.text}</span>
                </div>
              )}

              {order.failureReason && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <div>
                    <p className="font-semibold">Order Note / Failure Reason</p>
                    <p className="mt-0.5 text-amber-300/90">{order.failureReason}</p>
                  </div>
                </div>
              )}

              {order.fulfillmentMeta && (
                <section className="space-y-3 rounded-xl border border-cyan-500/30 bg-cyan-950/20 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-cyan-200">
                      Spark Auto-Redeem Details
                    </h4>
                    {order.fulfillmentMeta.providerKey && (
                      <Badge variant="info">{order.fulfillmentMeta.providerKey}</Badge>
                    )}
                  </div>

                  {typeof order.fulfillmentMeta.creditedUc === 'number' &&
                    order.fulfillmentMeta.creditedUc > 0 &&
                    typeof order.fulfillmentMeta.remainingUc === 'number' &&
                    order.fulfillmentMeta.remainingUc > 0 && (
                      <div className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-3.5 py-2.5 text-xs text-amber-100">
                        <p className="font-semibold text-amber-200">
                          Partial Combo Credit — Manual Completion Required
                        </p>
                        <p className="mt-1 font-mono tabular-nums">
                          Already Credited: <strong>{order.fulfillmentMeta.creditedUc} UC</strong> ·
                          Remaining to Top-Up:{' '}
                          <strong>{order.fulfillmentMeta.remainingUc} UC</strong>
                          {order.fulfillmentMeta.targetUc
                            ? ` (Target: ${order.fulfillmentMeta.targetUc} UC)`
                            : ''}
                        </p>
                      </div>
                    )}

                  <dl className="grid gap-2 text-xs sm:grid-cols-2">
                    {order.fulfillmentMeta.sparkJobId && (
                      <div className="rounded-lg border border-border/70 bg-surface px-3 py-2">
                        <dt className="text-[11px] text-muted">Spark Job ID</dt>
                        <dd className="mt-0.5 break-all font-mono text-ink">
                          {order.fulfillmentMeta.sparkJobId}
                        </dd>
                      </div>
                    )}
                    {order.fulfillmentMeta.characName && (
                      <div className="rounded-lg border border-border/70 bg-surface px-3 py-2">
                        <dt className="text-[11px] text-muted">Character Name</dt>
                        <dd className="mt-0.5 font-mono text-ink">
                          {order.fulfillmentMeta.characName}
                        </dd>
                      </div>
                    )}
                    {order.fulfillmentMeta.midasbuyOrderNumbers &&
                      order.fulfillmentMeta.midasbuyOrderNumbers.length > 0 && (
                        <div className="rounded-lg border border-border/70 bg-surface px-3 py-2 sm:col-span-2">
                          <dt className="text-[11px] text-muted">Midasbuy Order Number(s)</dt>
                          <dd className="mt-0.5 break-all font-mono text-ink">
                            {order.fulfillmentMeta.midasbuyOrderNumbers.join(', ')}
                          </dd>
                        </div>
                      )}
                    {order.fulfillmentMeta.sparkPicks &&
                      Object.keys(order.fulfillmentMeta.sparkPicks).length > 0 && (
                        <div className="rounded-lg border border-border/70 bg-surface px-3 py-2">
                          <dt className="text-[11px] text-muted">Voucher Picks</dt>
                          <dd className="mt-0.5 font-mono text-ink">
                            {Object.entries(order.fulfillmentMeta.sparkPicks)
                              .map(([denom, qty]) => `${denom} UC × ${qty}`)
                              .join(', ')}
                          </dd>
                        </div>
                      )}
                    {order.fulfillmentMeta.errorCodes &&
                      order.fulfillmentMeta.errorCodes.length > 0 && (
                        <div className="rounded-lg border border-border/70 bg-surface px-3 py-2">
                          <dt className="text-[11px] text-muted">Spark Error Code(s)</dt>
                          <dd className="mt-0.5 break-all font-mono text-rose-300">
                            {order.fulfillmentMeta.errorCodes.join(', ')}
                          </dd>
                        </div>
                      )}
                  </dl>
                </section>
              )}

              {(order.fulfillmentMode === FulfillmentMode.MANUAL_GROUP ||
                order.fulfillmentMode === FulfillmentMode.AUTO_API ||
                order.externalApiRef ||
                order.assignedOrderBotId ||
                order.assignedGroupId) && (
                <section className="space-y-3 rounded-xl border border-border bg-[#0B1120] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-ink">
                      Fulfillment & SLA telemetry
                    </h4>
                    <div className="flex flex-wrap gap-1.5">
                      {order.awaitingCustomerInfo && (
                        <Badge variant="warning">
                          Awaiting customer info
                          {order.customerInfoPromptType
                            ? ` (${order.customerInfoPromptType})`
                            : ''}
                        </Badge>
                      )}
                      {order.slaWarnedAt && (
                        <Badge variant="danger">
                          SLA warned {new Date(order.slaWarnedAt).toLocaleTimeString()}
                        </Badge>
                      )}
                    </div>
                  </div>

                  <dl className="grid gap-2 text-xs sm:grid-cols-2">
                    {order.externalApiRef && (
                      <div className="rounded-lg border border-border/70 bg-surface px-3 py-2">
                        <dt className="text-[11px] text-muted">External API Ref</dt>
                        <dd className="mt-0.5 break-all font-mono text-ink">
                          {order.externalApiRef}
                        </dd>
                      </div>
                    )}
                    {order.assignedOrderBotId && (
                      <div className="rounded-lg border border-border/70 bg-surface px-3 py-2">
                        <dt className="text-[11px] text-muted">Assigned Order Bot</dt>
                        <dd className="mt-0.5 break-all font-mono text-ink">
                          {order.assignedOrderBotId}
                        </dd>
                      </div>
                    )}
                    {order.assignedGroupId && (
                      <div className="rounded-lg border border-border/70 bg-surface px-3 py-2">
                        <dt className="text-[11px] text-muted">Assigned Fulfillment Group</dt>
                        <dd className="mt-0.5 break-all font-mono text-ink">
                          {order.assignedGroupId}
                        </dd>
                      </div>
                    )}
                    {order.claimedByOperatorTelegramId && (
                      <div className="rounded-lg border border-border/70 bg-surface px-3 py-2">
                        <dt className="text-[11px] text-muted">Claimed By Operator TG</dt>
                        <dd className="mt-0.5 font-mono text-ink">
                          {order.claimedByOperatorTelegramId}
                          {order.claimedAt
                            ? ` · ${new Date(order.claimedAt).toLocaleTimeString()}`
                            : ''}
                        </dd>
                      </div>
                    )}
                    {order.fulfillmentMode === FulfillmentMode.MANUAL_GROUP && (
                      <div className="rounded-lg border border-border/70 bg-surface px-3 py-2">
                        <dt className="text-[11px] text-muted">SLA Paused Duration</dt>
                        <dd className="mt-0.5 font-mono tabular-nums text-ink">
                          {formatPausedMs(order.slaPausedDurationMs)}
                        </dd>
                      </div>
                    )}
                  </dl>
                </section>
              )}

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-muted">Order Total</p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-emerald-400">
                    {order.totalAmount} USDT
                  </p>
                  <p className="font-mono text-[11px] tabular-nums text-muted">
                    {order.quantity} × {order.unitPrice} USDT
                  </p>
                </div>

                <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-muted">Refunded</p>
                  <p
                    className={cn(
                      'mt-1 font-mono text-lg font-semibold tabular-nums',
                      compareUsdt(order.refundedAmount, '0') > 0
                        ? 'text-amber-400'
                        : 'text-slate-300',
                    )}
                  >
                    {order.refundedAmount} USDT
                  </p>
                  <p className="font-mono text-[11px] tabular-nums text-muted">
                    {order.refundedQuantity} / {order.quantity} item(s)
                  </p>
                </div>

                <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-muted">Referral</p>
                  <p className="mt-1 text-xs font-semibold text-ink">
                    {order.referralCommissionStatus === 'PENDING'
                      ? `${order.referralCommissionRatePct || 1}% Profit Commission Pending${order.referralCommissionAmount ? ` (${order.referralCommissionAmount} USDT)` : ''}`
                      : order.referralCommissionPaid
                        ? `${order.referralCommissionRatePct || 1}% Profit Commission Paid${order.referralCommissionAmount ? ` (${order.referralCommissionAmount} USDT)` : ''}`
                        : order.referralCommissionStatus === 'CANCELLED'
                          ? 'Pending Commission Cancelled'
                          : 'No Commission'}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted">
                    {order.referralCommissionClawedBack
                      ? 'Clawback recorded on refund'
                      : order.referralCommissionStatus === 'PENDING'
                        ? 'Queued for weekly payout (cancelled automatically if refunded)'
                        : order.referralCommissionPaid
                          ? `Subject to ${order.referralCommissionRatePct || 1}% profit clawback on refund`
                          : order.referralCommissionStatus === 'CANCELLED'
                            ? 'Cancelled when order was refunded before weekly payout'
                            : 'No referrer linked'}
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-[#0B1120] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-ink">
                    Customer Inputs
                  </h4>
                  {order.customerInputsPurgedAt ? (
                    <Badge variant="warning">
                      Purged at {new Date(order.customerInputsPurgedAt).toLocaleString()} (24h policy)
                    </Badge>
                  ) : order.hasSensitiveInputs ? (
                    <Badge variant="info">Sensitive inputs masked · 24h auto-purge</Badge>
                  ) : null}
                </div>

                {order.customerInputsPurgedAt ? (
                  <div className="mt-3 flex items-center gap-2 rounded-lg border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                    <ShieldAlert className="h-4 w-4 shrink-0 text-amber-400" />
                    <span>
                      Encrypted customer inputs were purged on{' '}
                      {new Date(order.customerInputsPurgedAt).toLocaleString()} under the 24-hour
                      retention schedule.
                    </span>
                  </div>
                ) : inputEntries.length === 0 ? (
                  <p className="mt-2 text-xs text-muted">
                    {order.hasSensitiveInputs
                      ? 'Only sensitive encrypted inputs were submitted (redacted from plain view).'
                      : 'No customer inputs required for this order.'}
                  </p>
                ) : (
                  <dl className="mt-3 grid gap-2 sm:grid-cols-2">
                    {inputEntries.map(([key, value]) => (
                      <div
                        key={key}
                        className="rounded-lg border border-border/70 bg-surfaceElevated/60 px-3 py-2"
                      >
                        <dt className="font-mono text-[11px] text-muted">{key}</dt>
                        <dd className="mt-0.5 break-all font-mono text-xs text-ink">{value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>

              {(order.stockItems.length > 0 ||
                order.fulfillmentMode === FulfillmentMode.AUTO_STOCK) && (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <KeyRound className="h-4 w-4 text-emerald-400" />
                    <h4 className="text-sm font-semibold text-ink">
                      Delivered Stock Items ({order.stockItems.length})
                    </h4>
                  </div>

                  <div className="overflow-hidden rounded-xl border border-border bg-[#0B1120]">
                    {order.stockItems.length === 0 ? (
                      <div className="p-4 text-xs text-muted">No stock items attached.</div>
                    ) : (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Masked Preview</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead>Assigned At</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {order.stockItems.map((item) => (
                            <TableRow key={item.id}>
                              <TableCell className="font-mono text-xs text-ink">
                                {item.maskedPreview}
                              </TableCell>
                              <TableCell>
                                <Badge variant={stockStatusBadgeVariant(item.status)}>
                                  {item.status}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-xs text-muted">
                                {item.assignedAt
                                  ? new Date(item.assignedAt).toLocaleString()
                                  : '—'}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                  </div>
                </div>
              )}

              <div className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4 text-sky-400" />
                  <h4 className="text-sm font-semibold text-ink">Status Timeline</h4>
                </div>

                <div className="space-y-2 rounded-xl border border-border bg-[#0B1120] p-4">
                  {order.statusTimeline.length === 0 ? (
                    <p className="text-xs text-muted">No timeline events recorded.</p>
                  ) : (
                    order.statusTimeline.map((entry, idx) => (
                      <div
                        key={`${entry.status}-${entry.at}-${idx}`}
                        className="flex flex-wrap items-start justify-between gap-2 border-b border-border/60 pb-2.5 last:border-b-0 last:pb-0"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant={orderStatusBadgeVariant(entry.status)}>
                              {entry.status}
                            </Badge>
                            <span className="font-mono text-[11px] text-muted">{entry.actor}</span>
                          </div>
                          <p className="text-xs text-slate-200">{entry.note}</p>
                        </div>
                        <span className="text-[11px] text-muted">
                          {new Date(entry.at).toLocaleString()}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
