'use client';

import { Permission, UpdateSettingsDto, updateSettingsSchema } from '@dsdukan/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import {
  IntegrationStatusGrid,
  IntegrationsStatusSnapshot,
} from '@/components/settings/integration-status-grid';
import { AccessDenied } from '@/components/ui/access-denied';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, apiFetch } from '@/lib/api-client';
import { usePermissions } from '@/lib/auth-context';

interface SystemSettingsResponse {
  key: string;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  minDepositUsdt: string;
  binanceNoteGraceMinutes: number;
  depositLookbackHours: number;
  binancePayId: string;
  bybitUid: string;
  bep20ReceivingAddress: string;
  manualSlaMinutes: number;
  customerOtpReminderMinutes: number;
  customerOtpTimeoutMinutes: number;
  maxOpenTicketsPerUser: number;
  staffSupportGroupChatId: string | null;
  opsAlertChatId: string | null;
  integrations?: IntegrationsStatusSnapshot;
}

export default function SettingsPage() {
  const { can } = usePermissions();
  const allowed = can(Permission.SETTINGS_MANAGE);
  const queryClient = useQueryClient();
  const [savedNotice, setSavedNotice] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [liveIntegrations, setLiveIntegrations] = useState<IntegrationsStatusSnapshot | null>(null);

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    enabled: allowed,
    queryFn: () => apiFetch<SystemSettingsResponse>('/settings'),
  });

  const refreshIntegrationsMutation = useMutation({
    mutationFn: () => apiFetch<IntegrationsStatusSnapshot>('/settings/integrations'),
    onSuccess: (snapshot) => {
      setLiveIntegrations(snapshot);
    },
  });

  const form = useForm<UpdateSettingsDto>({
    resolver: zodResolver(updateSettingsSchema),
    defaultValues: {
      maintenanceMode: false,
      maintenanceMessage: '',
      minDepositUsdt: '1.0000',
      binanceNoteGraceMinutes: 120,
      depositLookbackHours: 24,
      binancePayId: '',
      bybitUid: '',
      bep20ReceivingAddress: '',
      manualSlaMinutes: 20,
      customerOtpReminderMinutes: 10,
      customerOtpTimeoutMinutes: 30,
      maxOpenTicketsPerUser: 3,
      staffSupportGroupChatId: '',
      opsAlertChatId: '',
    },
  });

  useEffect(() => {
    if (!settingsQuery.data) return;
    form.reset({
      maintenanceMode: settingsQuery.data.maintenanceMode,
      maintenanceMessage: settingsQuery.data.maintenanceMessage,
      minDepositUsdt: settingsQuery.data.minDepositUsdt,
      binanceNoteGraceMinutes: settingsQuery.data.binanceNoteGraceMinutes,
      depositLookbackHours: settingsQuery.data.depositLookbackHours,
      binancePayId: settingsQuery.data.binancePayId,
      bybitUid: settingsQuery.data.bybitUid,
      bep20ReceivingAddress: settingsQuery.data.bep20ReceivingAddress,
      manualSlaMinutes: settingsQuery.data.manualSlaMinutes,
      customerOtpReminderMinutes: settingsQuery.data.customerOtpReminderMinutes,
      customerOtpTimeoutMinutes: settingsQuery.data.customerOtpTimeoutMinutes,
      maxOpenTicketsPerUser: settingsQuery.data.maxOpenTicketsPerUser,
      staffSupportGroupChatId: settingsQuery.data.staffSupportGroupChatId ?? '',
      opsAlertChatId: settingsQuery.data.opsAlertChatId ?? '',
    });
  }, [settingsQuery.data, form]);

  const mutation = useMutation({
    mutationFn: (payload: UpdateSettingsDto) =>
      apiFetch<SystemSettingsResponse>('/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          ...payload,
          staffSupportGroupChatId: payload.staffSupportGroupChatId?.trim() || null,
          opsAlertChatId: payload.opsAlertChatId?.trim() || null,
        }),
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['settings'], updated);
      if (updated.integrations) {
        setLiveIntegrations(updated.integrations);
      }
      setSavedNotice(true);
      setServerError(null);
    },
    onError: (err) => {
      setSavedNotice(false);
      setServerError(err instanceof ApiError ? err.message : 'Unable to save settings');
    },
  });

  if (!allowed) {
    return <AccessDenied requiredPermission={Permission.SETTINGS_MANAGE} />;
  }

  const integrationsSnapshot = liveIntegrations ?? settingsQuery.data?.integrations ?? null;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-ink">System settings</h1>
        <p className="mt-1 text-sm text-muted">
          Live operational parameters. Exchange API keys and encryption secrets remain strictly in
          server environment variables.
        </p>
      </div>

      {integrationsSnapshot && (
        <IntegrationStatusGrid
          snapshot={integrationsSnapshot}
          isRefreshing={refreshIntegrationsMutation.isPending}
          onRefresh={() => refreshIntegrationsMutation.mutate()}
        />
      )}

      {settingsQuery.isLoading ? (
        <Card className="p-6 text-sm text-muted">Loading settings...</Card>
      ) : (
        <form
          onSubmit={form.handleSubmit((values) => {
            setSavedNotice(false);
            mutation.mutate(values);
          })}
          className="space-y-5"
        >
          {serverError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-4 py-2.5 text-xs text-rose-300">
              {serverError}
            </div>
          )}
          {savedNotice && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/40 px-4 py-2.5 text-xs text-emerald-300">
              Settings saved
            </div>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Storefront availability</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between rounded-xl border border-border bg-[#0B1120] px-3.5 py-3">
                <div>
                  <p className="text-xs font-medium text-ink">Maintenance mode</p>
                  <p className="text-[11px] text-muted">
                    Pause customer purchases in the Main Customer Bot while displaying the notice
                    below.
                  </p>
                </div>
                <Controller
                  control={form.control}
                  name="maintenanceMode"
                  render={({ field }) => (
                    <Switch
                      aria-label="Maintenance mode"
                      checked={Boolean(field.value)}
                      onCheckedChange={field.onChange}
                    />
                  )}
                />
              </div>

              <div>
                <label
                  htmlFor="maintenance-msg"
                  className="mb-1 block text-xs font-medium text-ink"
                >
                  Maintenance message
                </label>
                <Textarea id="maintenance-msg" {...form.register('maintenanceMessage')} />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Deposit thresholds & receiving endpoints</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="min-deposit" className="mb-1 block text-xs font-medium text-ink">
                  Minimum deposit (USDT)
                </label>
                <Input
                  id="min-deposit"
                  className="font-mono tabular-nums"
                  {...form.register('minDepositUsdt')}
                />
                {form.formState.errors.minDepositUsdt && (
                  <p className="mt-1 text-xs text-rose-400">
                    {form.formState.errors.minDepositUsdt.message}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="binance-grace" className="mb-1 block text-xs font-medium text-ink">
                  Binance note grace window (minutes)
                </label>
                <Input
                  id="binance-grace"
                  type="number"
                  className="font-mono tabular-nums"
                  {...form.register('binanceNoteGraceMinutes', { valueAsNumber: true })}
                />
              </div>

              <div>
                <label htmlFor="lookback-hours" className="mb-1 block text-xs font-medium text-ink">
                  TxHash / TxID lookback window (hours)
                </label>
                <Input
                  id="lookback-hours"
                  type="number"
                  className="font-mono tabular-nums"
                  {...form.register('depositLookbackHours', { valueAsNumber: true })}
                />
              </div>

              <div>
                <label htmlFor="binance-pay-id" className="mb-1 block text-xs font-medium text-ink">
                  Platform Binance Pay ID
                </label>
                <Input
                  id="binance-pay-id"
                  className="font-mono"
                  {...form.register('binancePayId')}
                />
              </div>

              <div>
                <label htmlFor="bybit-uid" className="mb-1 block text-xs font-medium text-ink">
                  Platform Bybit UID
                </label>
                <Input id="bybit-uid" className="font-mono" {...form.register('bybitUid')} />
              </div>

              <div>
                <label htmlFor="bep20-addr" className="mb-1 block text-xs font-medium text-ink">
                  BEP-20 receiving address (BSC)
                </label>
                <Input
                  id="bep20-addr"
                  placeholder="0x..."
                  className="font-mono text-xs"
                  {...form.register('bep20ReceivingAddress')}
                />
                {form.formState.errors.bep20ReceivingAddress && (
                  <p className="mt-1 text-xs text-rose-400">
                    {form.formState.errors.bep20ReceivingAddress.message}
                  </p>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Fulfillment SLA & support controls</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="manual-sla" className="mb-1 block text-xs font-medium text-ink">
                  Manual claim SLA warning (minutes)
                </label>
                <Input
                  id="manual-sla"
                  type="number"
                  className="font-mono tabular-nums"
                  {...form.register('manualSlaMinutes', { valueAsNumber: true })}
                />
              </div>

              <div>
                <label htmlFor="otp-reminder" className="mb-1 block text-xs font-medium text-ink">
                  Customer OTP reminder (minutes)
                </label>
                <Input
                  id="otp-reminder"
                  type="number"
                  className="font-mono tabular-nums"
                  {...form.register('customerOtpReminderMinutes', { valueAsNumber: true })}
                />
              </div>

              <div>
                <label htmlFor="otp-timeout" className="mb-1 block text-xs font-medium text-ink">
                  Customer OTP fail threshold (minutes)
                </label>
                <Input
                  id="otp-timeout"
                  type="number"
                  className="font-mono tabular-nums"
                  {...form.register('customerOtpTimeoutMinutes', { valueAsNumber: true })}
                />
              </div>

              <div>
                <label htmlFor="max-tickets" className="mb-1 block text-xs font-medium text-ink">
                  Max open tickets per customer
                </label>
                <Input
                  id="max-tickets"
                  type="number"
                  className="font-mono tabular-nums"
                  {...form.register('maxOpenTicketsPerUser', { valueAsNumber: true })}
                />
              </div>

              <div>
                <label htmlFor="support-chat" className="mb-1 block text-xs font-medium text-ink">
                  Staff Support Group Chat ID
                </label>
                <Input
                  id="support-chat"
                  className="font-mono"
                  {...form.register('staffSupportGroupChatId')}
                />
              </div>

              <div>
                <label htmlFor="ops-chat" className="mb-1 block text-xs font-medium text-ink">
                  Ops Alert Group Chat ID
                </label>
                <Input id="ops-chat" className="font-mono" {...form.register('opsAlertChatId')} />
              </div>
            </CardContent>
          </Card>

          <div className="flex justify-end">
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? 'Saving...' : 'Save settings'}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
