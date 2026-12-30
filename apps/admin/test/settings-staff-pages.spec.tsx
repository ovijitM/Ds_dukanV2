import { FulfillmentMode, getEffectivePermissions, OrderStatus, StaffRole } from '@dsdukan/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AuditLogsPage from '../src/app/(dashboard)/audit-logs/page';
import SettingsPage from '../src/app/(dashboard)/settings/page';
import StaffPage from '../src/app/(dashboard)/staff/page';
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

function renderPage(ui: React.ReactNode, role: StaffRole) {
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
        {ui}
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe('Staff & System Settings pages', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('denies SUPPORT access to /settings and /staff without calling API mutations', () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as typeof fetch;

    renderPage(<SettingsPage />, StaffRole.SUPPORT);
    expect(screen.getByText(/Access denied/i)).toBeInTheDocument();

    cleanup();
    renderPage(<StaffPage />, StaffRole.SUPPORT);
    expect(screen.getByText(/Access denied/i)).toBeInTheDocument();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('validates non-payment system settings on /settings and submits valid PATCH payload as SUPER_ADMIN', async () => {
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

    renderPage(<SettingsPage />, StaffRole.SUPER_ADMIN);

    const manualSlaInput = await screen.findByLabelText(/Manual claim SLA warning/i);
    expect((manualSlaInput as HTMLInputElement).value).toBe('20');
    expect(screen.queryByLabelText(/Minimum deposit/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Platform Binance Pay ID/i)).not.toBeInTheDocument();

    // Below minimum (5 minutes) should be blocked by Zod
    fireEvent.change(manualSlaInput, { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: /Save settings/i }));

    await waitFor(() => {
      expect(screen.getByText(/greater than or equal to 5/i)).toBeInTheDocument();
    });
    // The page also loads Spark diagnostics, so count saves rather than all requests
    const patchCalls = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH');
    expect(patchCalls()).toHaveLength(0);

    // Valid value submits PATCH without payment fields
    fireEvent.change(manualSlaInput, { target: { value: '35' } });
    fireEvent.click(screen.getByRole('button', { name: /Save settings/i }));

    await waitFor(() => {
      expect(patchCalls()).toHaveLength(1);
    });
    const [, patchInit] = patchCalls()[0];
    const submitted = JSON.parse(String(patchInit?.body)) as Record<string, unknown>;
    expect(submitted.manualSlaMinutes).toBe(35);
    expect(submitted.minDepositUsdt).toBeUndefined();
    expect(submitted.binancePayId).toBeUndefined();
    expect(await screen.findByText(/Settings saved/i)).toBeInTheDocument();
  });

  it('includes Phase 2 audit modules (users, wallet, stock, orders) in /audit-logs module filter', async () => {
    const fetchMock = vi.fn(async (_url: string) =>
      new Response(JSON.stringify({ items: [], total: 0, page: 1, limit: 20 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    renderPage(<AuditLogsPage />, StaffRole.SUPER_ADMIN);

    const moduleSelect = await screen.findByLabelText(/Filter by module/i);
    const optionValues = Array.from((moduleSelect as HTMLSelectElement).options).map(
      (opt) => opt.value,
    );
    expect(optionValues).toEqual(
      expect.arrayContaining([
        '',
        'auth',
        'staff',
        'settings',
        'catalog',
        'users',
        'wallet',
        'stock',
        'orders',
        'reports',
      ]),
    );

    fireEvent.change(moduleSelect, { target: { value: 'orders' } });

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([u]) => String(u).includes('/audit-logs') && String(u).includes('module=orders')),
      ).toBe(true);
    });
  });

  it('renders card-wise integration statuses on /settings and refreshes via GET /settings/integrations', async () => {
    const initialIntegrations = {
      checkedAt: '2026-12-06T15:30:00.000Z',
      items: [
        {
          id: 'mongodb',
          name: 'MongoDB Replica Set',
          category: 'infrastructure',
          status: 'CONNECTED',
          summary: 'Replica set "rs0" online',
          details: ['Database: dsdukanpro', 'Role: Primary (writable)'],
          latencyMs: 14,
        },
        {
          id: 'customer_bot',
          name: 'Main Customer Bot',
          category: 'bots',
          status: 'CONNECTED',
          summary: 'Online (@dsdukan_bot)',
          details: ['Mode: POLLING'],
          latencyMs: null,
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
      ],
    };

    const refreshedIntegrations = {
      checkedAt: '2026-12-06T15:31:00.000Z',
      items: [
        {
          id: 'mongodb',
          name: 'MongoDB Replica Set',
          category: 'infrastructure',
          status: 'CONNECTED',
          summary: 'Replica set "rs0" healthy',
          details: ['Database: dsdukanpro', 'Role: Primary (writable)'],
          latencyMs: 9,
        },
        initialIntegrations.items[1],
        {
          id: 'bsc_rpc',
          name: 'BSC / BEP-20 On-Chain RPC',
          category: 'payments',
          status: 'CONNECTED',
          summary: 'Block #45,000,123 synced',
          details: ['3 RPC endpoint(s) with failover'],
          latencyMs: 92,
        },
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

    renderPage(<SettingsPage />, StaffRole.SUPER_ADMIN);

    expect(await screen.findByText('MongoDB Replica Set')).toBeInTheDocument();
    expect(screen.getByText('Replica set "rs0" online')).toBeInTheDocument();
    expect(screen.getByText('14ms')).toBeInTheDocument();
    expect(screen.getByText('Online (@dsdukan_bot)')).toBeInTheDocument();
    // Payment & blockchain cards belong to /payment-settings, not /settings
    expect(screen.queryByText('BSC / BEP-20 On-Chain RPC')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Refresh status/i }));

    expect(await screen.findByText('Replica set "rs0" healthy')).toBeInTheDocument();
    expect(screen.getByText('9ms')).toBeInTheDocument();
    expect(screen.queryByText('Block #45,000,123 synced')).not.toBeInTheDocument();
  });

  it('opens Staff Details drawer showing processed order value and processed orders list', async () => {
    const staffRow = {
      id: '507f1f77bcf86cd799439055',
      email: 'cn3@dsdukan.local',
      name: 'cn 3',
      role: StaffRole.OPERATOR,
      telegramUserId: '9128640678',
      operatorAutoRefundCap: '25000.0000',
      customPermissions: [],
      isTotpEnabled: false,
      isActive: true,
      lastLoginAt: '2026-12-30T10:00:00.000Z',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-30T10:00:00.000Z',
    };

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes(`/staff/${staffRow.id}/details`)) {
        return new Response(
          JSON.stringify({
            staff: staffRow,
            stats: {
              totalProcessedOrders: 5,
              completedOrders: 4,
              inProgressOrders: 1,
              refundedOrders: 0,
              rejectedOrders: 0,
              grossProcessedValueUsdt: '320.0000',
              netProcessedValueUsdt: '310.5000',
              refundedValueUsdt: '9.5000',
            },
            orders: {
              items: [
                {
                  id: 'ord-1',
                  orderCode: 'ORD-20261230-CN001',
                  productName: 'PUBG Mobile',
                  packageName: '660 UC',
                  customerDisplay: 'ROSGAY LLC',
                  customerTelegramId: '6509687071',
                  quantity: 2,
                  totalAmountUsdt: '40.0000',
                  refundedAmountUsdt: '0.0000',
                  netAmountUsdt: '40.0000',
                  status: OrderStatus.COMPLETED,
                  fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
                  claimedAt: '2026-12-30T09:00:00.000Z',
                  processedAt: '2026-12-30T09:05:00.000Z',
                  createdAt: '2026-12-30T08:59:00.000Z',
                },
              ],
              total: 1,
              page: 1,
              limit: 15,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/staff')) {
        return new Response(JSON.stringify({ items: [staffRow] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderPage(<StaffPage />, StaffRole.SUPER_ADMIN);

    const detailsBtn = await screen.findByRole('button', { name: /Details/i });
    fireEvent.click(detailsBtn);

    expect(
      await screen.findByRole('dialog', { name: /Staff details and processed orders/i }),
    ).toBeInTheDocument();
    expect(await screen.findByText('310.5000 USDT')).toBeInTheDocument();
    expect(screen.getByText('ORD-20261230-CN001')).toBeInTheDocument();
    expect(screen.getByText('PUBG Mobile')).toBeInTheDocument();
    expect(screen.getByText('ROSGAY LLC')).toBeInTheDocument();
    expect(screen.getByText('40.0000 USDT')).toBeInTheDocument();
  });
});
