'use client';

import { Permission, updateSettingsSchema } from '@dsdukan/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Wallet } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  IntegrationStatusGrid,
  IntegrationsStatusSnapshot,
} from '@/components/settings/integration-status-grid';
import { GleShopDiagnosticsCard } from '@/components/settings/gle-shop-diagnostics-card';
import { SparkDiagnosticsCard } from '@/components/settings/spark-diagnostics-card';
import { AccessDenied } from '@/components/ui/access-denied';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, apiFetch } from '@/lib/api-client';
import { usePermissions } from '@/lib/auth-context';

const systemOnlySettingsSchema = updateSettingsSchema.pick({
  maintenanceMode: true,
  maintenanceMessage: true,
  manualSlaMinutes: true,
  customerOtpReminderMinutes: true,
  customerOtpTimeoutMinutes: true,
  maxOpenTicketsPerUser: true,
  staffSupportGroupChatId: true,
  opsAlertChatId: true,
  tiktokContactUsername: true,
});

type SystemOnlySettingsFormValues = z.infer<typeof systemOnlySettingsSchema>;

interface SystemSettingsResponse {
  key: string;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  manualSlaMinutes: number;
  customerOtpReminderMinutes: number;
  customerOtpTimeoutMinutes: number;
  maxOpenTicketsPerUser: number;
  staffSupportGroupChatId: string | null;
  opsAlertChatId: string | null;
  tiktokContactUsername: string | null;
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

  const form = useForm<SystemOnlySettingsFormValues>({
    resolver: zodResolver(systemOnlySettingsSchema),
    defaultValues: {
      maintenanceMode: false,
      maintenanceMessage: '',
      manualSlaMinutes: 20,
      customerOtpReminderMinutes: 10,
      customerOtpTimeoutMinutes: 30,
      maxOpenTicketsPerUser: 3,
      staffSupportGroupChatId: '',
      opsAlertChatId: '',
      tiktokContactUsername: '',
    },
  });

  useEffect(() => {
    if (!settingsQuery.data) return;
    form.reset({
      maintenanceMode: settingsQuery.data.maintenanceMode,
      maintenanceMessage: settingsQuery.data.maintenanceMessage,
      manualSlaMinutes: settingsQuery.data.manualSlaMinutes,
      customerOtpReminderMinutes: settingsQuery.data.customerOtpReminderMinutes,
      customerOtpTimeoutMinutes: settingsQuery.data.customerOtpTimeoutMinutes,
      maxOpenTicketsPerUser: settingsQuery.data.maxOpenTicketsPerUser,
      staffSupportGroupChatId: settingsQuery.data.staffSupportGroupChatId ?? '',
      opsAlertChatId: settingsQuery.data.opsAlertChatId ?? '',
      tiktokContactUsername: settingsQuery.data.tiktokContactUsername ?? '',
    });
  }, [settingsQuery.data, form]);

  const mutation = useMutation({
    mutationFn: (payload: SystemOnlySettingsFormValues) =>
      apiFetch<SystemSettingsResponse>('/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          ...payload,
          staffSupportGroupChatId: payload.staffSupportGroupChatId?.trim() || null,
          opsAlertChatId: payload.opsAlertChatId?.trim() || null,
          tiktokContactUsername: payload.tiktokContactUsername?.trim() || null,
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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">System settings</h1>
          <p className="mt-1 text-sm text-muted">
            Storefront availability, fulfillment SLA timers, support routing, and core platform
            integrations.
          </p>
        </div>

        <Link href="/payment-settings">
          <Button type="button" variant="outline" size="sm">
            <Wallet className="h-3.5 w-3.5" />
            Payment Settings
          </Button>
        </Link>
      </div>

      {integrationsSnapshot && (
        <IntegrationStatusGrid
          snapshot={integrationsSnapshot}
          categories={['infrastructure', 'bots', 'apis']}
          description="Live connectivity for MongoDB, Redis, Telegram bots, top-up providers, and alerts."
          isRefreshing={refreshIntegrationsMutation.isPending}
          onRefresh={() => refreshIntegrationsMutation.mutate()}
        />
      )}

      <SparkDiagnosticsCard enabled={allowed} />
      <GleShopDiagnosticsCard enabled={allowed} />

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
                {form.formState.errors.maintenanceMessage && (
                  <p className="mt-1 text-xs text-rose-400">
                    {form.formState.errors.maintenanceMessage.message}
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
                {form.formState.errors.manualSlaMinutes && (
                  <p className="mt-1 text-xs text-rose-400">
                    {form.formState.errors.manualSlaMinutes.message}
                  </p>
                )}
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

              <div className="sm:col-span-2">
                <label htmlFor="tiktok-contact" className="mb-1 block text-xs font-medium text-ink">
                  TikTok Coin Login Contact Username
                </label>
                <Input
                  id="tiktok-contact"
                  className="font-mono"
                  placeholder="@dsdukan_tiktok"
                  {...form.register('tiktokContactUsername')}
                />
                <p className="mt-1 text-[11px] text-muted">
                  Sent automatically to the customer when staff claims a TikTok Coin Login order.
                </p>
                {form.formState.errors.tiktokContactUsername && (
                  <p className="mt-1 text-xs text-rose-400">
                    {form.formState.errors.tiktokContactUsername.message}
                  </p>
                )}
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
