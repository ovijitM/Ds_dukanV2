'use client';

import {
  CreateFulfillmentGroupDto,
  createFulfillmentGroupSchema,
  UpdateFulfillmentGroupDto,
  updateFulfillmentGroupSchema,
} from '@dsdukan/shared';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { ApiError, apiFetch } from '@/lib/api-client';
import { CategoryOption, FulfillmentGroupView, OrderBotSafeView } from './types';

interface FulfillmentGroupModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bots: OrderBotSafeView[];
  categories: CategoryOption[];
  editing: FulfillmentGroupView | null;
  onSaved: (message: string) => void;
}

export function FulfillmentGroupModal({
  open,
  onOpenChange,
  bots,
  categories,
  editing,
  onSaved,
}: FulfillmentGroupModalProps) {
  const [name, setName] = useState('');
  const [orderBotId, setOrderBotId] = useState('');
  const [telegramChatId, setTelegramChatId] = useState('');
  const [messageThreadId, setMessageThreadId] = useState('');
  const [assignedCategoryIds, setAssignedCategoryIds] = useState<string[]>([]);
  const [isActive, setIsActive] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setError(null);
    if (editing) {
      setName(editing.name);
      setOrderBotId(editing.orderBotId);
      setTelegramChatId(editing.telegramChatId);
      setMessageThreadId(editing.messageThreadId !== null ? String(editing.messageThreadId) : '');
      setAssignedCategoryIds(editing.assignedCategoryIds ?? []);
      setIsActive(editing.isActive);
    } else {
      setName('');
      setOrderBotId(bots[0]?.id ?? '');
      setTelegramChatId('');
      setMessageThreadId('');
      setAssignedCategoryIds([]);
      setIsActive(true);
    }
  }, [editing, open, bots]);

  const toggleCategory = (catId: string) => {
    setAssignedCategoryIds((prev) =>
      prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsedThread = messageThreadId.trim() ? Number(messageThreadId.trim()) : null;
    const payload = {
      name: name.trim(),
      orderBotId,
      telegramChatId: telegramChatId.trim(),
      messageThreadId: parsedThread,
      assignedCategoryIds,
      isActive,
    };

    const parsed = (editing ? updateFulfillmentGroupSchema : createFulfillmentGroupSchema).safeParse(
      payload,
    );
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(
        issue ? `${issue.path.join('.') || 'field'}: ${issue.message}` : 'Invalid group settings',
      );
      return;
    }

    setBusy(true);
    try {
      if (editing) {
        await apiFetch<FulfillmentGroupView>(`/fulfillment-groups/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(parsed.data as UpdateFulfillmentGroupDto),
        });
        onSaved(`Fulfillment Group "${payload.name}" updated.`);
      } else {
        await apiFetch<FulfillmentGroupView>('/fulfillment-groups', {
          method: 'POST',
          body: JSON.stringify(parsed.data as CreateFulfillmentGroupDto),
        });
        onSaved(`Fulfillment Group "${payload.name}" created.`);
      }
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save fulfillment group');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? `Edit Fulfillment Group: ${editing.name}` : 'Add Fulfillment Group'}
      description="Bind a Telegram staff group or forum topic to an active Order Bot and default categories."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="fg-name" className="mb-1 block text-xs font-medium text-ink">
              Group name
            </label>
            <Input
              id="fg-name"
              placeholder="e.g. PUBG Manual Desk"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="fg-bot" className="mb-1 block text-xs font-medium text-ink">
              Assigned Order Bot
            </label>
            <Select
              id="fg-bot"
              value={orderBotId}
              onChange={(e) => setOrderBotId(e.target.value)}
              required
            >
              <option value="">Select Order Bot</option>
              {bots.map((bot) => (
                <option key={bot.id} value={bot.id}>
                  {bot.name} (@{bot.botUsername}) · {bot.status}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label htmlFor="fg-chat" className="mb-1 block text-xs font-medium text-ink">
              Telegram group chat ID
            </label>
            <Input
              id="fg-chat"
              className="font-mono"
              placeholder="-1001234567890"
              value={telegramChatId}
              onChange={(e) => setTelegramChatId(e.target.value)}
              required
            />
          </div>

          <div>
            <label htmlFor="fg-thread" className="mb-1 block text-xs font-medium text-ink">
              Forum topic ID (optional)
            </label>
            <Input
              id="fg-thread"
              className="font-mono"
              inputMode="numeric"
              placeholder="Leave blank for general chat"
              value={messageThreadId}
              onChange={(e) => setMessageThreadId(e.target.value)}
            />
          </div>
        </div>

        {categories.length > 0 && (
          <div className="space-y-2 rounded-xl border border-border bg-[#0B1120] p-3.5">
            <p className="text-xs font-medium text-ink">
              Assigned categories ({assignedCategoryIds.length} selected)
            </p>
            <div className="grid max-h-40 gap-2 overflow-y-auto sm:grid-cols-2">
              {categories.map((cat) => {
                const checked = assignedCategoryIds.includes(cat.id);
                return (
                  <label
                    key={cat.id}
                    className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/70 bg-surfaceElevated/60 px-2.5 py-2 text-xs text-ink hover:border-emerald-500/40"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleCategory(cat.id)}
                      className="h-3.5 w-3.5 rounded border-border bg-[#0B1120] text-emerald-500"
                    />
                    <span className="truncate">
                      {cat.fallbackEmoji} {cat.name}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between rounded-xl border border-border bg-[#0B1120] px-3 py-2.5">
          <span className="text-xs font-medium text-ink">Group active for order routing</span>
          <Switch aria-label="Group active" checked={isActive} onCheckedChange={setIsActive} />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !orderBotId}>
            {busy ? 'Saving...' : editing ? 'Save changes' : 'Add Fulfillment Group'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
