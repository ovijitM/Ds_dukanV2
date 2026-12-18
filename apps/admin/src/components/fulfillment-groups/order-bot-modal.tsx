'use client';

import {
  CreateOrderBotDto,
  createOrderBotSchema,
  OrderBotStatus,
  UpdateOrderBotDto,
  updateOrderBotSchema,
} from '@dsdukan/shared';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { ApiError, apiFetch } from '@/lib/api-client';
import { OrderBotSafeView } from './types';

interface OrderBotModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: OrderBotSafeView | null;
  onSaved: (message: string) => void;
}

export function OrderBotModal({ open, onOpenChange, editing, onSaved }: OrderBotModalProps) {
  const [name, setName] = useState('');
  const [token, setToken] = useState('');
  const [status, setStatus] = useState<OrderBotStatus>(OrderBotStatus.ACTIVE);
  const [isWebhookEnabled, setIsWebhookEnabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setError(null);
    if (editing) {
      setName(editing.name);
      setToken('');
      setStatus(
        editing.status === OrderBotStatus.INACTIVE ? OrderBotStatus.INACTIVE : OrderBotStatus.ACTIVE,
      );
      setIsWebhookEnabled(editing.isWebhookEnabled);
    } else {
      setName('');
      setToken('');
      setStatus(OrderBotStatus.ACTIVE);
      setIsWebhookEnabled(false);
    }
  }, [editing, open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (editing) {
      const payload = {
        name: name.trim(),
        status: status === OrderBotStatus.INACTIVE ? OrderBotStatus.INACTIVE : OrderBotStatus.ACTIVE,
        isWebhookEnabled,
      };
      const parsed = updateOrderBotSchema.safeParse(payload);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        setError(issue ? `${issue.path.join('.')}: ${issue.message}` : 'Invalid Order Bot details');
        return;
      }

      setBusy(true);
      try {
        await apiFetch<OrderBotSafeView>(`/order-bots/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(parsed.data as UpdateOrderBotDto),
        });
        onSaved(`Order Bot "${payload.name}" updated.`);
        onOpenChange(false);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Unable to update Order Bot');
      } finally {
        setBusy(false);
      }
      return;
    }

    const trimmedName = name.trim();
    const payload = {
      ...(trimmedName ? { name: trimmedName } : {}),
      token: token.trim(),
    };
    const parsed = createOrderBotSchema.safeParse(payload);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(issue ? `${issue.path.join('.')}: ${issue.message}` : 'Invalid Order Bot details');
      return;
    }

    setBusy(true);
    try {
      const created = await apiFetch<OrderBotSafeView>('/order-bots', {
        method: 'POST',
        body: JSON.stringify(parsed.data as CreateOrderBotDto),
      });
      onSaved(`Order Bot "${created.name}" (@${created.botUsername}) connected.`);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to add Order Bot');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? `Edit Order Bot: ${editing.name}` : 'Add Order Bot'}
      description={
        editing
          ? 'Update the bot label, operational status, or webhook toggle.'
          : 'Bot tokens are write-only, validated via Telegram getMe, and encrypted at rest.'
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        {!editing && (
          <div>
            <label htmlFor="order-bot-token" className="mb-1 block text-xs font-medium text-ink">
              Telegram bot token (write-only)
            </label>
            <Input
              id="order-bot-token"
              type="password"
              autoComplete="new-password"
              placeholder="123456789:AA..."
              value={token}
              onChange={(e) => setToken(e.target.value)}
              required
            />
          </div>
        )}

        <div>
          <label htmlFor="order-bot-name" className="mb-1 block text-xs font-medium text-ink">
            {editing ? 'Bot display name' : 'Bot display name (optional — auto-detected from Telegram)'}
          </label>
          <Input
            id="order-bot-name"
            autoComplete="off"
            placeholder={editing ? 'e.g. PUBG Manual Bot' : 'Leave blank to auto-detect from Telegram'}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required={Boolean(editing)}
          />
        </div>

        {editing && (
          <>
            <div>
              <label htmlFor="order-bot-status" className="mb-1 block text-xs font-medium text-ink">
                Bot status
              </label>
              <Select
                id="order-bot-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as OrderBotStatus)}
              >
                <option value={OrderBotStatus.ACTIVE}>ACTIVE</option>
                <option value={OrderBotStatus.INACTIVE}>INACTIVE</option>
              </Select>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-border bg-[#0B1120] px-3 py-2.5">
              <div>
                <p className="text-xs font-medium text-ink">Webhook delivery enabled</p>
                <p className="text-[11px] text-muted">
                  Uses /webhooks/telegram/order-bot/{editing.id} when API_PUBLIC_URL is set.
                </p>
              </div>
              <Switch
                aria-label="Webhook delivery enabled"
                checked={isWebhookEnabled}
                onCheckedChange={setIsWebhookEnabled}
              />
            </div>
          </>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving...' : editing ? 'Save changes' : 'Add Order Bot'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
