'use client';

import { ManualCompleteOrderDto, manualCompleteOrderSchema } from '@dsdukan/shared';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, apiFetch } from '@/lib/api-client';
import { OrderDetailView } from './order-detail-drawer';

interface ManualCompleteModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: OrderDetailView | null;
  onCompleted: () => void;
}

export function ManualCompleteModal({
  open,
  onOpenChange,
  order,
  onCompleted,
}: ManualCompleteModalProps) {
  const [deliveredNote, setDeliveredNote] = useState('');
  const [note, setNote] = useState('Manual fulfillment completed');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDeliveredNote('');
    setNote('Manual fulfillment completed');
    setError(null);
  }, [open, order?.id]);

  if (!order) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsed = manualCompleteOrderSchema.safeParse({
      deliveredNote: deliveredNote.trim() || undefined,
      note: note.trim(),
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(issue ? issue.message : 'Invalid completion details');
      return;
    }

    setBusy(true);
    try {
      await apiFetch<OrderDetailView>(`/orders/${order.id}/complete`, {
        method: 'POST',
        body: JSON.stringify(parsed.data as ManualCompleteOrderDto),
      });
      onCompleted();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to complete order');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Manual Complete: ${order.orderCode}`}
      description="Marks this manual fulfillment order COMPLETED, triggers tiered referral commission (from order profit) if eligible, and notifies the customer."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div>
          <label htmlFor="manual-delivered-note" className="mb-1 block text-xs font-medium text-ink">
            Delivered reference / customer note (optional)
          </label>
          <Textarea
            id="manual-delivered-note"
            placeholder="Receipt ID, top-up reference, or delivery confirmation shown to customer..."
            value={deliveredNote}
            onChange={(e) => setDeliveredNote(e.target.value)}
          />
        </div>

        <div>
          <label htmlFor="manual-audit-note" className="mb-1 block text-xs font-medium text-ink">
            Internal audit note
          </label>
          <Input
            id="manual-audit-note"
            placeholder="Reason or verification note (min 3 chars)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            required
          />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Completing...' : 'Confirm Completion'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
