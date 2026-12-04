'use client';

import { RejectOrderNoRefundDto, rejectOrderNoRefundSchema } from '@dsdukan/shared';
import { AlertTriangle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, apiFetch } from '@/lib/api-client';
import { OrderDetailView } from './order-detail-drawer';

interface RejectOrderModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: OrderDetailView | null;
  onRejected: () => void;
}

export function RejectOrderModal({
  open,
  onOpenChange,
  order,
  onRejected,
}: RejectOrderModalProps) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setReason('');
    setError(null);
  }, [open, order?.id]);

  if (!order) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsed = rejectOrderNoRefundSchema.safeParse({
      reason: reason.trim(),
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(
        issue ? `${issue.path.join('.') || 'field'}: ${issue.message}` : 'Invalid rejection reason',
      );
      return;
    }

    setBusy(true);
    try {
      await apiFetch(`/orders/${order.id}/reject-no-refund`, {
        method: 'POST',
        body: JSON.stringify(parsed.data as RejectOrderNoRefundDto),
      });
      onRejected();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to reject order');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Reject Without Refund: ${order.orderCode}`}
      description={`Order total: ${order.totalAmount} USDT · Current status: ${order.status}`}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-3 text-xs text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <div>
            <p className="font-semibold">Irreversible Final State</p>
            <p className="mt-0.5 text-rose-300/90">
              This transitions the order to REJECTED_NO_REFUND without returning USDT to the
              customer&apos;s wallet. Only use for verified abuse, chargeback, or invalid claims.
            </p>
          </div>
        </div>

        <div>
          <label htmlFor="reject-reason" className="mb-1 block text-xs font-medium text-ink">
            Rejection reason
          </label>
          <Textarea
            id="reject-reason"
            placeholder="Mandatory reason for rejecting without refund (min 5 characters)..."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" disabled={busy}>
            {busy ? 'Rejecting...' : 'Confirm Reject'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
