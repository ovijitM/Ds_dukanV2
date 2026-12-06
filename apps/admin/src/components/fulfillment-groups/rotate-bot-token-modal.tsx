'use client';

import { RotateOrderBotTokenDto, rotateOrderBotTokenSchema } from '@dsdukan/shared';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ApiError, apiFetch } from '@/lib/api-client';
import { OrderBotSafeView } from './types';

interface RotateBotTokenModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bot: OrderBotSafeView | null;
  onRotated: (message: string) => void;
}

export function RotateBotTokenModal({
  open,
  onOpenChange,
  bot,
  onRotated,
}: RotateBotTokenModalProps) {
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setToken('');
    setError(null);
  }, [open, bot?.id]);

  if (!bot) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsed = rotateOrderBotTokenSchema.safeParse({ token: token.trim() });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(issue ? issue.message : 'Enter a valid replacement Telegram bot token');
      return;
    }

    setBusy(true);
    try {
      await apiFetch<OrderBotSafeView>(`/order-bots/${bot.id}/rotate-token`, {
        method: 'POST',
        body: JSON.stringify(parsed.data as RotateOrderBotTokenDto),
      });
      onRotated(`Token rotated for "${bot.name}".`);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to rotate bot token');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Rotate token: ${bot.name}`}
      description="The replacement token is write-only, verified via Telegram getMe, and immediately updates the active bot runtime and webhook secret."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div>
          <label htmlFor="rotate-bot-token" className="mb-1 block text-xs font-medium text-ink">
            New Telegram bot token
          </label>
          <Input
            id="rotate-bot-token"
            type="password"
            autoComplete="new-password"
            placeholder="123456789:AA..."
            value={token}
            onChange={(e) => setToken(e.target.value)}
            required
          />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Rotating...' : 'Rotate token'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
