'use client';

import {
  computeOrderNetProfit,
  computeReferralCommission,
  FulfillmentMode,
  multiplyUsdt,
  RefundOrderDto,
  refundOrderSchema,
  StockItemStatus,
  subUsdt,
} from '@dsdukan/shared';
import { useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, apiFetch } from '@/lib/api-client';
import { OrderDetailView } from './order-detail-drawer';

interface RefundOrderModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: OrderDetailView | null;
  onRefunded: () => void;
}

export function RefundOrderModal({
  open,
  onOpenChange,
  order,
  onRefunded,
}: RefundOrderModalProps) {
  const [mode, setMode] = useState<'FULL' | 'PARTIAL_ITEMS'>('FULL');
  const [selectedStockIds, setSelectedStockIds] = useState<string[]>([]);
  const [restockItems, setRestockItems] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMode('FULL');
    setSelectedStockIds([]);
    setRestockItems(false);
    setReason('');
    setError(null);
  }, [open, order?.id]);

  const soldItems = useMemo(
    () => (order ? order.stockItems.filter((item) => item.status === StockItemStatus.SOLD) : []),
    [order],
  );

  const canPartialItems = Boolean(
    order && order.fulfillmentMode === FulfillmentMode.AUTO_STOCK && soldItems.length > 0,
  );

  const remainingAmount = useMemo(() => {
    if (!order) return '0.0000';
    return subUsdt(order.totalAmount, order.refundedAmount);
  }, [order]);

  const previewRefundQty = useMemo(() => {
    if (!order) return 0;
    const remainingQty = order.quantity - order.refundedQuantity;
    if (mode === 'FULL') return remainingQty;
    return Math.min(selectedStockIds.length, remainingQty);
  }, [order, mode, selectedStockIds.length]);

  const previewRefund = useMemo(() => {
    if (!order) return '0.0000';
    if (mode === 'FULL') return remainingAmount;
    if (selectedStockIds.length === 0) return '0.0000';
    const remainingQty = order.quantity - order.refundedQuantity;
    if (selectedStockIds.length >= remainingQty) return remainingAmount;
    return multiplyUsdt(order.unitPrice, selectedStockIds.length);
  }, [order, mode, remainingAmount, selectedStockIds.length]);

  const effectiveRatePct =
    order && order.referralCommissionRatePct && order.referralCommissionRatePct > 0
      ? order.referralCommissionRatePct
      : 1;

  const previewClawback = useMemo(() => {
    if (
      !order ||
      (!order.referralCommissionPaid && order.referralCommissionStatus !== 'PENDING') ||
      previewRefundQty <= 0
    ) {
      return '0.0000';
    }
    const refundCost = multiplyUsdt(order.unitCostPrice ?? '0.0000', previewRefundQty);
    const refundProfit = computeOrderNetProfit(previewRefund, refundCost);
    return computeReferralCommission(refundProfit, effectiveRatePct);
  }, [order, previewRefund, previewRefundQty, effectiveRatePct]);

  if (!order) return null;

  const toggleStockItem = (id: string) => {
    setSelectedStockIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const payloadCandidate = {
      mode,
      ...(mode === 'PARTIAL_ITEMS' ? { stockItemIds: selectedStockIds } : {}),
      restockItems,
      reason: reason.trim(),
    };

    const parsed = refundOrderSchema.safeParse(payloadCandidate);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(
        issue ? `${issue.path.join('.') || 'field'}: ${issue.message}` : 'Invalid refund input',
      );
      return;
    }

    setBusy(true);
    try {
      await apiFetch(`/orders/${order.id}/refund`, {
        method: 'POST',
        body: JSON.stringify(parsed.data as RefundOrderDto),
      });
      onRefunded();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to process refund');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Refund Order: ${order.orderCode}`}
      description={`Remaining refundable: ${remainingAmount} USDT (${order.quantity - order.refundedQuantity} of ${order.quantity} item(s))`}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div>
          <label htmlFor="refund-mode" className="mb-1 block text-xs font-medium text-ink">
            Refund mode
          </label>
          <Select
            id="refund-mode"
            value={mode}
            onChange={(e) => {
              const next = e.target.value as 'FULL' | 'PARTIAL_ITEMS';
              setMode(next);
              setError(null);
            }}
          >
            <option value="FULL">Full Remaining Refund ({remainingAmount} USDT)</option>
            {canPartialItems && (
              <option value="PARTIAL_ITEMS">Item-Level Partial Refund (Select Stock Items)</option>
            )}
          </Select>
        </div>

        {mode === 'PARTIAL_ITEMS' && (
          <div className="space-y-2 rounded-xl border border-border bg-[#0B1120] p-3.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-ink">
                Select SOLD stock items to refund ({selectedStockIds.length} selected)
              </p>
              <span className="font-mono text-[11px] tabular-nums text-muted">
                Unit: {order.unitPrice} USDT
              </span>
            </div>
            <div className="max-h-44 space-y-2 overflow-y-auto">
              {soldItems.map((item) => {
                const checked = selectedStockIds.includes(item.id);
                return (
                  <label
                    key={item.id}
                    className="flex cursor-pointer items-center justify-between rounded-lg border border-border/70 bg-surfaceElevated/60 px-3 py-2 text-xs transition-colors hover:border-emerald-500/40"
                  >
                    <span className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleStockItem(item.id)}
                        className="h-4 w-4 rounded border-border bg-[#0B1120] text-emerald-500 focus:ring-emerald-500/60"
                      />
                      <span className="font-mono text-ink">{item.maskedPreview}</span>
                    </span>
                    <Badge variant="info">{item.status}</Badge>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        <div className="grid gap-3 rounded-xl border border-border bg-[#0B1120] p-3.5 sm:grid-cols-2">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-muted">Live Refund Total</p>
            <p
              data-testid="refund-preview-amount"
              className="mt-1 font-mono text-base font-semibold tabular-nums text-emerald-400"
            >
              {previewRefund} USDT
            </p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-wider text-muted">
              Referral Clawback ({effectiveRatePct}%)
            </p>
            <p
              data-testid="refund-preview-clawback"
              className="mt-1 font-mono text-base font-semibold tabular-nums text-amber-400"
            >
              {previewClawback} USDT
            </p>
          </div>
        </div>

        {order.fulfillmentMode === FulfillmentMode.AUTO_STOCK && (
          <div className="space-y-1.5 rounded-xl border border-border bg-[#0B1120] p-3.5">
            <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-ink">
              <input
                type="checkbox"
                checked={restockItems}
                onChange={(e) => setRestockItems(e.target.checked)}
                className="h-4 w-4 rounded border-border bg-[#0B1120] text-emerald-500 focus:ring-emerald-500/60"
              />
              Restock refunded items back to AVAILABLE
            </label>
            <p className="text-[11px] text-amber-300/90">
              Refunded stock items will be marked INVALID unless explicitly restocked
            </p>
          </div>
        )}

        <div>
          <label htmlFor="refund-reason" className="mb-1 block text-xs font-medium text-ink">
            Refund reason
          </label>
          <Textarea
            id="refund-reason"
            placeholder="Reason for refund (min 3 characters)..."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Processing...' : 'Confirm Refund'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
