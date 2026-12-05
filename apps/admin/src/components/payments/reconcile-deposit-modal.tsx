'use client';

import {
  DepositStatus,
  ReconcileDepositDto,
  reconcileDepositSchema,
} from '@dsdukan/shared';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, apiFetch } from '@/lib/api-client';
import { DepositDetailView } from './deposit-detail-drawer';

interface ReconcileDepositModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deposit: DepositDetailView | null;
  onReconciled: () => void;
}

export function ReconcileDepositModal({
  open,
  onOpenChange,
  deposit,
  onReconciled,
}: ReconcileDepositModalProps) {
  const [action, setAction] = useState<'CREDIT' | 'MARK_EXPIRED'>('CREDIT');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !deposit) return;
    setAction('CREDIT');
    setAmount(deposit.observedAmount ?? deposit.requestedAmount ?? '');
    setNote('');
    setError(null);
  }, [open, deposit]);

  if (!deposit) return null;

  const canMarkExpired = deposit.status !== DepositStatus.EXPIRED;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const candidate =
      action === 'CREDIT'
        ? {
            action,
            amount: amount.trim(),
            note: note.trim(),
          }
        : {
            action,
            note: note.trim(),
          };

    const parsed = reconcileDepositSchema.safeParse(candidate);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(
        issue ? `${issue.path.join('.') || 'field'}: ${issue.message}` : 'Invalid reconciliation input',
      );
      return;
    }

    setBusy(true);
    try {
      await apiFetch(`/payments/deposits/${deposit.id}/reconcile`, {
        method: 'POST',
        body: JSON.stringify(parsed.data as ReconcileDepositDto),
      });
      onReconciled();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to reconcile deposit');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Reconcile Deposit: ${deposit.depositCode}`}
      description={`Status: ${deposit.status} · Method: ${deposit.method}`}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div>
          <label htmlFor="reconcile-action" className="mb-1 block text-xs font-medium text-ink">
            Reconciliation action
          </label>
          <Select
            id="reconcile-action"
            value={action}
            onChange={(e) => {
              const next = e.target.value as 'CREDIT' | 'MARK_EXPIRED';
              setAction(next);
              setError(null);
            }}
          >
            <option value="CREDIT">Credit Customer Wallet (VERIFIED_CREDITED)</option>
            {canMarkExpired && (
              <option value="MARK_EXPIRED">Mark Expired / Dismiss (EXPIRED)</option>
            )}
          </Select>
        </div>

        {action === 'CREDIT' ? (
          <div>
            <label htmlFor="reconcile-amount" className="mb-1 block text-xs font-medium text-ink">
              Credit amount (USDT)
            </label>
            <Input
              id="reconcile-amount"
              placeholder="e.g. 25.0000"
              className="font-mono tabular-nums"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <p className="mt-1 text-[11px] text-muted">
              Pre-filled from observed/requested USDT amount. Credited atomically to user wallet.
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-200">
            Marking this deposit as <span className="font-mono font-semibold">EXPIRED</span> closes
            it without crediting the customer wallet and sends a rejection notice.
          </div>
        )}

        <div>
          <label htmlFor="reconcile-note" className="mb-1 block text-xs font-medium text-ink">
            Reconciliation note
          </label>
          <Textarea
            id="reconcile-note"
            placeholder="Explain verification evidence or dismissal reason (min 3 characters)..."
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Submitting...' : 'Confirm Reconciliation'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
