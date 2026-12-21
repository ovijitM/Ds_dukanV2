'use client';

import { Permission, updateSettingsSchema } from '@dsdukan/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CreditCard, ShieldCheck, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  IntegrationStatusGrid,
  IntegrationsStatusSnapshot,
} from '@/components/settings/integration-status-grid';
import { AccessDenied } from '@/components/ui/access-denied';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ApiError, apiFetch } from '@/lib/api-client';
import { usePermissions } from '@/lib/auth-context';

const paymentSettingsSchema = updateSettingsSchema.pick({
  minDepositUsdt: true,
  binanceNoteGraceMinutes: true,
  depositLookbackHours: true,
  binancePayId: true,
  bybitUid: true,
  bep20ReceivingAddress: true,
});

type PaymentSettingsFormValues = z.infer<typeof paymentSettingsSchema>;

interface PaymentSettingsResponse {
  key: string;
  minDepositUsdt: string;
  binanceNoteGraceMinutes: number;
  depositLookbackHours: number;
  binancePayId: string;
  bybitUid: string;
  bep20ReceivingAddress: string;
  integrations?: IntegrationsStatusSnapshot;
}

export default function PaymentSettingsPage() {
  const { can } = usePermissions();
  const allowed = can(Permission.SETTINGS_MANAGE);
  const canViewPayments = can(Permission.PAYMENTS_VIEW);
  const queryClient = useQueryClient();
  const [savedNotice, setSavedNotice] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [liveIntegrations, setLiveIntegrations] = useState<IntegrationsStatusSnapshot | null>(null);

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    enabled: allowed,
    queryFn: () => apiFetch<PaymentSettingsResponse>('/settings'),
  });

  const refreshIntegrationsMutation = useMutation({
    mutationFn: () => apiFetch<IntegrationsStatusSnapshot>('/settings/integrations'),
    onSuccess: (snapshot) => {
      setLiveIntegrations(snapshot);
    },
  });

  const form = useForm<PaymentSettingsFormValues>({
    resolver: zodResolver(paymentSettingsSchema),
    defaultValues: {
      minDepositUsdt: '1.0000',
      binanceNoteGraceMinutes: 120,
      depositLookbackHours: 24,
      binancePayId: '',
      bybitUid: '',
      bep20ReceivingAddress: '',
    },
  });

  useEffect(() => {
    if (!settingsQuery.data) return;
    form.reset({
      minDepositUsdt: settingsQuery.data.minDepositUsdt,
      binanceNoteGraceMinutes: settingsQuery.data.binanceNoteGraceMinutes,
      depositLookbackHours: settingsQuery.data.depositLookbackHours,
      binancePayId: settingsQuery.data.binancePayId,
      bybitUid: settingsQuery.data.bybitUid,
      bep20ReceivingAddress: settingsQuery.data.bep20ReceivingAddress,
    });
  }, [settingsQuery.data, form]);

  const mutation = useMutation({
    mutationFn: (payload: PaymentSettingsFormValues) =>
      apiFetch<PaymentSettingsResponse>('/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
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
      setServerError(err instanceof ApiError ? err.message : 'Unable to save payment settings');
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
          <h1 className="text-xl font-semibold text-ink">Payment settings</h1>
          <p className="mt-1 text-sm text-muted">
            Configure Binance Pay, Bybit Pay, and BEP-20 receiving accounts, deposit thresholds, and
            verification windows.
          </p>
        </div>

        {canViewPayments && (
          <Link href="/payments">
            <Button type="button" variant="outline" size="sm">
              <CreditCard className="h-3.5 w-3.5" />
              View Deposits Console
            </Button>
          </Link>
        )}
      </div>

      {integrationsSnapshot && (
        <IntegrationStatusGrid
          snapshot={integrationsSnapshot}
          categories={['payments']}
          title="Payment & blockchain gateways"
          description="Live status for Binance Pay, Bybit Pay, and BSC / BEP-20 on-chain verification."
          isRefreshing={refreshIntegrationsMutation.isPending}
          onRefresh={() => refreshIntegrationsMutation.mutate()}
        />
      )}

      {settingsQuery.isLoading ? (
        <Card className="p-6 text-sm text-muted">Loading payment settings...</Card>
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
              Payment settings saved
            </div>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Wallet className="h-4 w-4 text-emerald-400" />
                Receiving accounts &amp; wallet addresses
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="binance-pay-id"
                    className="mb-1 block text-xs font-medium text-ink"
                  >
                    Platform Binance Pay ID
                  </label>
                  <Input
                    id="binance-pay-id"
                    placeholder="e.g. 123456789"
                    className="font-mono"
                    {...form.register('binancePayId')}
                  />
                  {form.formState.errors.binancePayId && (
                    <p className="mt-1 text-xs text-rose-400">
                      {form.formState.errors.binancePayId.message}
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="bybit-uid" className="mb-1 block text-xs font-medium text-ink">
                    Platform Bybit UID
                  </label>
                  <Input
                    id="bybit-uid"
                    placeholder="e.g. 987654321"
                    className="font-mono"
                    {...form.register('bybitUid')}
                  />
                  {form.formState.errors.bybitUid && (
                    <p className="mt-1 text-xs text-rose-400">
                      {form.formState.errors.bybitUid.message}
                    </p>
                  )}
                </div>

                <div className="sm:col-span-2">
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
              </div>

              <div className="flex items-start gap-2.5 rounded-xl border border-border bg-[#0B1120] px-3.5 py-2.5 text-[11px] text-muted">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
                <p>
                  Read-only exchange API keys and BSC RPC endpoints remain strictly in server
                  environment variables and are never exposed in the admin console.
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Deposit thresholds &amp; verification windows</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
                {form.formState.errors.binanceNoteGraceMinutes && (
                  <p className="mt-1 text-xs text-rose-400">
                    {form.formState.errors.binanceNoteGraceMinutes.message}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="lookback-hours"
                  className="mb-1 block text-xs font-medium text-ink"
                >
                  TxHash / TxID lookback window (hours)
                </label>
                <Input
                  id="lookback-hours"
                  type="number"
                  className="font-mono tabular-nums"
                  {...form.register('depositLookbackHours', { valueAsNumber: true })}
                />
                {form.formState.errors.depositLookbackHours && (
                  <p className="mt-1 text-xs text-rose-400">
                    {form.formState.errors.depositLookbackHours.message}
                  </p>
                )}
              </div>
            </CardContent>
          </Card>

          <div className="flex justify-end">
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? 'Saving...' : 'Save payment settings'}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
