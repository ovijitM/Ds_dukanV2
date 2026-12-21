import { getEffectivePermissions, StaffRole } from '@dsdukan/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PaymentSettingsPage from '../src/app/(dashboard)/payment-settings/page';
import { AuthContext, StaffSession } from '../src/lib/auth-context';

const mockSettings = {
  key: 'global',
  maintenanceMode: false,
  maintenanceMessage: 'Maintenance notice',
  minDepositUsdt: '1.0000',
  binanceNoteGraceMinutes: 120,
  depositLookbackHours: 24,
  binancePayId: '12345678',
  bybitUid: '87654321',
  bep20ReceivingAddress: '0x1111111111111111111111111111111111111111',
  manualSlaMinutes: 20,
  customerOtpReminderMinutes: 10,
  customerOtpTimeoutMinutes: 30,
  maxOpenTicketsPerUser: 3,
  staffSupportGroupChatId: null,
  opsAlertChatId: null,
  updatedByStaffId: null,
  updatedAt: new Date().toISOString(),
};

function renderPage(role: StaffRole) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const staff: StaffSession = {
    id: '507f1f77bcf86cd799439011',
    email: `${role.toLowerCase()}@dsdukan.local`,
    name: role,
    role,
    telegramUserId: null,
    operatorAutoRefundCap: null,
    customPermissions: [],
    permissions: getEffectivePermissions(role),
    isTotpEnabled: false,
    isActive: true,
    lastLoginAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  return render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider
        value={{
          staff,
          isLoading: false,
          refreshMe: vi.fn(),
          setStaffSession: vi.fn(),
          logout: vi.fn(),
        }}
      >
        <PaymentSettingsPage />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe('Payment Settings page', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('denies SUPPORT access to /payment-settings without calling API', () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as typeof fetch;

    renderPage(StaffRole.SUPPORT);
    expect(screen.getByText(/Access denied/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('validates payment fields and submits only payment payload via PATCH /settings', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ ...mockSettings, ...body }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(mockSettings), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderPage(StaffRole.SUPER_ADMIN);

    const minDepositInput = await screen.findByLabelText(/Minimum deposit/i);
    expect((minDepositInput as HTMLInputElement).value).toBe('1.0000');
    expect(screen.queryByLabelText(/Maintenance mode/i)).not.toBeInTheDocument();

    // Negative USDT deposit blocked by Zod
    fireEvent.change(minDepositInput, { target: { value: '-1' } });
    fireEvent.click(screen.getByRole('button', { name: /Save payment settings/i }));

    await waitFor(() => {
      expect(screen.getByText(/non-negative USDT string/i)).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Invalid EVM address blocked by Zod
    fireEvent.change(minDepositInput, { target: { value: '2.5000' } });
    const bep20Input = screen.getByLabelText(/BEP-20 receiving address/i);
    fireEvent.change(bep20Input, { target: { value: 'invalid-wallet' } });
    fireEvent.click(screen.getByRole('button', { name: /Save payment settings/i }));

    await waitFor(() => {
      expect(screen.getByText(/valid EVM 0x address/i)).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Valid values submit PATCH with payment fields only
    fireEvent.change(bep20Input, {
      target: { value: '0x2222222222222222222222222222222222222222' },
    });
    fireEvent.change(screen.getByLabelText(/Platform Binance Pay ID/i), {
      target: { value: '99887766' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save payment settings/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
    const [, patchInit] = fetchMock.mock.calls[1];
    expect(patchInit?.method).toBe('PATCH');
    const submitted = JSON.parse(String(patchInit?.body)) as Record<string, unknown>;
    expect(submitted.minDepositUsdt).toBe('2.5000');
    expect(submitted.binancePayId).toBe('99887766');
    expect(submitted.bep20ReceivingAddress).toBe('0x2222222222222222222222222222222222222222');
    expect(submitted.maintenanceMode).toBeUndefined();
    expect(submitted.manualSlaMinutes).toBeUndefined();
    expect(await screen.findByText(/Payment settings saved/i)).toBeInTheDocument();
  });

  it('shows only payment & blockchain gateway cards and refreshes them live', async () => {
    const initialIntegrations = {
      checkedAt: '2026-12-06T15:30:00.000Z',
      items: [
        {
          id: 'mongodb',
          name: 'MongoDB Replica Set',
          category: 'infrastructure',
          status: 'CONNECTED',
          summary: 'Replica set "rs0" online',
          details: ['Database: dsdukanpro'],
          latencyMs: 14,
        },
        {
          id: 'bsc_rpc',
          name: 'BSC / BEP-20 On-Chain RPC',
          category: 'payments',
          status: 'DEGRADED',
          summary: 'Receiving wallet address missing',
          details: ['RPC endpoints: 3'],
          latencyMs: null,
        },
        {
          id: 'binance_pay',
          name: 'Binance Pay',
          category: 'payments',
          status: 'CONFIGURED',
          summary: 'Pay ID configured',
          details: ['RO API key active'],
          latencyMs: null,
        },
      ],
    };

    const refreshedIntegrations = {
      checkedAt: '2026-12-06T15:31:00.000Z',
      items: [
        initialIntegrations.items[0],
        {
          id: 'bsc_rpc',
          name: 'BSC / BEP-20 On-Chain RPC',
          category: 'payments',
          status: 'CONNECTED',
          summary: 'Block #45,000,123 synced',
          details: ['3 RPC endpoint(s) with failover'],
          latencyMs: 92,
        },
        initialIntegrations.items[2],
      ],
    };

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/settings/integrations')) {
        return new Response(JSON.stringify(refreshedIntegrations), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ ...mockSettings, integrations: initialIntegrations }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      );
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderPage(StaffRole.SUPER_ADMIN);

    expect(await screen.findByText('BSC / BEP-20 On-Chain RPC')).toBeInTheDocument();
    expect(screen.getByText('Binance Pay')).toBeInTheDocument();
    expect(screen.getByText('Receiving wallet address missing')).toBeInTheDocument();
    // Non-payment infrastructure cards stay in /settings
    expect(screen.queryByText('MongoDB Replica Set')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Refresh status/i }));

    expect(await screen.findByText('Block #45,000,123 synced')).toBeInTheDocument();
    expect(screen.getByText('92ms')).toBeInTheDocument();
  });
});
