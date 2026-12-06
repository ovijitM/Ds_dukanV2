'use client';

import { ForceReassignOrderDto, forceReassignOrderSchema } from '@dsdukan/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, apiFetch } from '@/lib/api-client';
import { OrderDetailView } from './order-detail-drawer';

interface AssignableStaffOption {
  id: string;
  name: string;
  role: string;
}

interface ReassignOrderModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: OrderDetailView | null;
  onReassigned: () => void;
}

export function ReassignOrderModal({
  open,
  onOpenChange,
  order,
  onReassigned,
}: ReassignOrderModalProps) {
  const [targetStaffId, setTargetStaffId] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const staffQuery = useQuery({
    queryKey: ['orders', 'assignable-staff'],
    enabled: open && Boolean(order),
    queryFn: () => apiFetch<AssignableStaffOption[]>('/orders/assignable-staff'),
  });

  useEffect(() => {
    if (!open) return;
    setTargetStaffId('');
    setReason('');
    setError(null);
  }, [open, order?.id]);

  if (!order) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsed = forceReassignOrderSchema.safeParse({
      targetStaffId,
      reason: reason.trim(),
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(issue ? issue.message : 'Select an eligible staff member and provide a reason');
      return;
    }

    setBusy(true);
    try {
      await apiFetch<OrderDetailView>(`/orders/${order.id}/reassign`, {
        method: 'POST',
        body: JSON.stringify(parsed.data as ForceReassignOrderDto),
      });
      onReassigned();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to reassign order');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Force Reassign: ${order.orderCode}`}
      description="Transfers exclusive ownership of this manual fulfillment order to another active whitelisted staff member."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div>
          <label htmlFor="reassign-target-staff" className="mb-1 block text-xs font-medium text-ink">
            Target operator / manager
          </label>
          <Select
            id="reassign-target-staff"
            value={targetStaffId}
            onChange={(e) => setTargetStaffId(e.target.value)}
            required
          >
            <option value="">Select eligible staff</option>
            {(staffQuery.data ?? []).map((staff) => (
              <option key={staff.id} value={staff.id}>
                {staff.name} ({staff.role})
              </option>
            ))}
          </Select>
        </div>

        <div>
          <label htmlFor="reassign-reason" className="mb-1 block text-xs font-medium text-ink">
            Reassignment reason
          </label>
          <Textarea
            id="reassign-reason"
            placeholder="Reason for force-reassignment (min 3 chars)..."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
          />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !targetStaffId}>
            {busy ? 'Reassigning...' : 'Confirm Reassign'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
