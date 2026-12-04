'use client';

import { AdminWalletAdjustmentDto, adminWalletAdjustmentSchema } from '@dsdukan/shared';
import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, apiFetch } from '@/lib/api-client';
import { formatUserDisplayName, UserView } from './user-detail-drawer';

interface BalanceAdjustmentModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user: UserView | null;
  onAdjusted: () => void;
}

function createIdempotencyKey(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `adm-${globalThis.crypto.randomUUID()}`;
  }
  return `adm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function BalanceAdjustmentModal({
  open,
  onOpenChange,
  user,
  onAdjusted,
}: BalanceAdjustmentModalProps) {
  const [direction, setDirection] = useState<'CREDIT' | 'DEBIT'>('CREDIT');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDirection('CREDIT');
    setAmount('');
    setNote('');
    setIdempotencyKey(createIdempotencyKey());
    setError(null);
  }, [open, user?.id]);

  if (!user) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsed = adminWalletAdjustmentSchema.safeParse({
      userId: user.id,
      direction,
      amount: amount.trim(),
      note: note.trim(),
      idempotencyKey: idempotencyKey.trim(),
    });

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(
        issue
          ? `${issue.path.join('.') || 'field'}: ${issue.message}`
          : 'Invalid wallet adjustment input',
      );
      return;
    }

    setBusy(true);
    try {
      await apiFetch('/wallet/adjustments', {
        method: 'POST',
        body: JSON.stringify(parsed.data as AdminWalletAdjustmentDto),
      });
      onAdjusted();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to adjust wallet balance');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Adjust Balance: ${formatUserDisplayName(user)}`}
      description={`Current balance: ${user.walletBalance} USDT (TG ${user.telegramId})`}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="adj-direction" className="mb-1 block text-xs font-medium text-ink">
              Direction
            </label>
            <Select
              id="adj-direction"
              value={direction}
              onChange={(e) => setDirection(e.target.value as 'CREDIT' | 'DEBIT')}
            >
              <option value="CREDIT">CREDIT (+)</option>
              <option value="DEBIT">DEBIT (-)</option>
            </Select>
          </div>

          <div>
            <label htmlFor="adj-amount" className="mb-1 block text-xs font-medium text-ink">
              Amount (USDT)
            </label>
            <Input
              id="adj-amount"
              placeholder="e.g. 5.0000"
              className="font-mono tabular-nums"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
        </div>

        <div>
          <label htmlFor="adj-note" className="mb-1 block text-xs font-medium text-ink">
            Adjustment note
          </label>
          <Textarea
            id="adj-note"
            placeholder="Reason for manual credit or debit (min 3 characters)..."
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <label htmlFor="adj-idempotency" className="text-xs font-medium text-ink">
              Idempotency key
            </label>
            <button
              type="button"
              onClick={() => setIdempotencyKey(createIdempotencyKey())}
              className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:underline"
            >
              <RefreshCw className="h-3 w-3" />
              Regenerate
            </button>
          </div>
          <Input
            id="adj-idempotency"
            className="font-mono text-xs"
            value={idempotencyKey}
            onChange={(e) => setIdempotencyKey(e.target.value)}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Submitting...' : 'Submit Adjustment'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
