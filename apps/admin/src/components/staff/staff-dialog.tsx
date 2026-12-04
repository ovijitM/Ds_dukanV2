'use client';

import {
  CreateStaffDto,
  createStaffSchema,
  StaffRole,
  UpdateStaffDto,
  updateStaffSchema,
} from '@dsdukan/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { ApiError, apiFetch } from '@/lib/api-client';
import { StaffSession } from '@/lib/auth-context';

export type StaffRow = Omit<StaffSession, 'permissions'>;

interface StaffDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: StaffRow | null;
  onSaved: () => void;
}

interface StaffFormValues {
  email: string;
  name: string;
  password: string;
  role: StaffRole;
  telegramUserId: string;
  operatorAutoRefundCap: string;
  isActive: boolean;
}

export function StaffDialog({ open, onOpenChange, editing, onSaved }: StaffDialogProps) {
  const [serverError, setServerError] = useState<string | null>(null);
  const isEdit = Boolean(editing);

  const schema = isEdit ? updateStaffSchema : createStaffSchema;

  const form = useForm<StaffFormValues>({
    defaultValues: {
      email: '',
      name: '',
      password: '',
      role: StaffRole.OPERATOR,
      telegramUserId: '',
      operatorAutoRefundCap: '',
      isActive: true,
    },
  });

  useEffect(() => {
    setServerError(null);
    if (editing) {
      form.reset({
        email: editing.email,
        name: editing.name,
        password: '',
        role: editing.role,
        telegramUserId: editing.telegramUserId ?? '',
        operatorAutoRefundCap: editing.operatorAutoRefundCap ?? '',
        isActive: editing.isActive,
      });
    } else {
      form.reset({
        email: '',
        name: '',
        password: '',
        role: StaffRole.OPERATOR,
        telegramUserId: '',
        operatorAutoRefundCap: '',
        isActive: true,
      });
    }
  }, [editing, open, form]);

  const onSubmit = async (values: StaffFormValues) => {
    setServerError(null);
    const rawPayload: Record<string, unknown> = {
      name: values.name,
      role: values.role,
      telegramUserId: values.telegramUserId.trim() ? values.telegramUserId.trim() : null,
      operatorAutoRefundCap: values.operatorAutoRefundCap.trim()
        ? values.operatorAutoRefundCap.trim()
        : null,
      isActive: values.isActive,
    };

    if (!isEdit) {
      rawPayload.email = values.email;
      rawPayload.password = values.password;
    } else if (values.password.trim().length > 0) {
      rawPayload.password = values.password;
    }

    const parsed = schema.safeParse(rawPayload);
    if (!parsed.success) {
      const firstErr = parsed.error.issues[0];
      setServerError(
        firstErr ? `${firstErr.path.join('.') || 'field'}: ${firstErr.message}` : 'Invalid input',
      );
      return;
    }

    try {
      if (editing) {
        await apiFetch<StaffRow>(`/staff/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(parsed.data as UpdateStaffDto),
        });
      } else {
        await apiFetch<StaffRow>('/staff', {
          method: 'POST',
          body: JSON.stringify(parsed.data as CreateStaffDto),
        });
      }
      onSaved();
      onOpenChange(false);
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Unable to save staff member');
    }
  };

  // Validate resolver integration stays accessible when needed
  void zodResolver;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? `Edit ${editing?.name}` : 'Create staff member'}
      description="Configure RBAC role, Telegram fulfillment ID, and operator refund cap."
    >
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
        {serverError && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
            {serverError}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="staff-name" className="mb-1 block text-xs font-medium text-ink">
              Full name
            </label>
            <Input id="staff-name" {...form.register('name', { required: true })} />
          </div>

          <div>
            <label htmlFor="staff-email" className="mb-1 block text-xs font-medium text-ink">
              Email
            </label>
            <Input
              id="staff-email"
              type="email"
              disabled={isEdit}
              {...form.register('email', { required: !isEdit })}
            />
          </div>

          <div>
            <label htmlFor="staff-role" className="mb-1 block text-xs font-medium text-ink">
              Role
            </label>
            <Select id="staff-role" {...form.register('role')}>
              {Object.values(StaffRole).map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label htmlFor="staff-password" className="mb-1 block text-xs font-medium text-ink">
              {isEdit ? 'New password (optional)' : 'Password (min 10 chars)'}
            </label>
            <Input
              id="staff-password"
              type="password"
              {...form.register('password', { required: !isEdit })}
            />
          </div>

          <div>
            <label htmlFor="staff-tg-id" className="mb-1 block text-xs font-medium text-ink">
              Telegram User ID (group whitelist)
            </label>
            <Input
              id="staff-tg-id"
              placeholder="e.g. 123456789"
              className="font-mono"
              {...form.register('telegramUserId')}
            />
          </div>

          <div>
            <label htmlFor="staff-cap" className="mb-1 block text-xs font-medium text-ink">
              Operator auto-refund cap (USDT)
            </label>
            <Input
              id="staff-cap"
              placeholder="e.g. 25.0000"
              className="font-mono tabular-nums"
              {...form.register('operatorAutoRefundCap')}
            />
          </div>
        </div>

        <div className="flex items-center justify-between rounded-xl border border-border bg-[#0B1120] px-3 py-2.5">
          <div>
            <p className="text-xs font-medium text-ink">Account active</p>
            <p className="text-[11px] text-muted">
              Deactivating immediately blocks API access and refresh tokens.
            </p>
          </div>
          <Controller
            control={form.control}
            name="isActive"
            render={({ field }) => (
              <Switch
                aria-label="Account active"
                checked={field.value}
                onCheckedChange={field.onChange}
              />
            )}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={form.formState.isSubmitting}>
            {form.formState.isSubmitting
              ? 'Saving...'
              : isEdit
                ? 'Save changes'
                : 'Create staff'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
