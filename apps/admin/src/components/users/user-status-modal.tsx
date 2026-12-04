'use client';

import { UpdateUserStatusDto, updateUserStatusSchema, UserStatus } from '@dsdukan/shared';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, apiFetch } from '@/lib/api-client';
import { formatUserDisplayName, UserView } from './user-detail-drawer';

interface UserStatusModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user: UserView | null;
  onUpdated: () => void;
}

export function UserStatusModal({
  open,
  onOpenChange,
  user,
  onUpdated,
}: UserStatusModalProps) {
  const [status, setStatus] = useState<UserStatus>(UserStatus.ACTIVE);
  const [restrictionReason, setRestrictionReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !user) return;
    setStatus(user.status);
    setRestrictionReason(user.restrictionReason ?? '');
    setError(null);
  }, [open, user]);

  if (!user) return null;

  const requiresReason =
    status === UserStatus.RESTRICTED || status === UserStatus.BLOCKED;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const payload: UpdateUserStatusDto = {
      status,
      restrictionReason: requiresReason
        ? restrictionReason.trim()
        : restrictionReason.trim() || null,
    };

    const parsed = updateUserStatusSchema.safeParse(payload);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(
        issue
          ? `${issue.path.join('.') || 'field'}: ${issue.message}`
          : 'Invalid status update',
      );
      return;
    }

    setBusy(true);
    try {
      await apiFetch<UserView>(`/users/${user.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify(parsed.data),
      });
      onUpdated();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update user status');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Change Status: ${formatUserDisplayName(user)}`}
      description={`Telegram ID ${user.telegramId} · Current status: ${user.status}`}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div>
          <label htmlFor="user-status" className="mb-1 block text-xs font-medium text-ink">
            Account status
          </label>
          <Select
            id="user-status"
            value={status}
            onChange={(e) => setStatus(e.target.value as UserStatus)}
          >
            <option value={UserStatus.ACTIVE}>ACTIVE</option>
            <option value={UserStatus.RESTRICTED}>RESTRICTED</option>
            <option value={UserStatus.BLOCKED}>BLOCKED</option>
          </Select>
        </div>

        <div>
          <label
            htmlFor="user-restriction-reason"
            className="mb-1 block text-xs font-medium text-ink"
          >
            Restriction reason {requiresReason ? '(required, min 3 chars)' : '(optional)'}
          </label>
          <Textarea
            id="user-restriction-reason"
            placeholder="Explain why this customer is restricted or blocked..."
            value={restrictionReason}
            onChange={(e) => setRestrictionReason(e.target.value)}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving...' : 'Save Status'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
