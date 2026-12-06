import { getEffectivePermissions, StaffRole } from '@dsdukan/shared';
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

  it('validates updateSettingsSchema on /settings and submits valid PATCH payload as SUPER_ADMIN', async () => {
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

    const minDepositInput = await screen.findByLabelText(/Minimum deposit/i);
    expect((minDepositInput as HTMLInputElement).value).toBe('1.0000');

    // Invalid negative value should be blocked by Zod
    fireEvent.change(minDepositInput, { target: { value: '-1' } });
    fireEvent.click(screen.getByRole('button', { name: /Save settings/i }));

    await waitFor(() => {
      expect(screen.getByText(/non-negative USDT string/i)).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1); // Only initial GET

    // Valid value submits PATCH
    fireEvent.change(minDepositInput, { target: { value: '2.5000' } });
    fireEvent.click(screen.getByRole('button', { name: /Save settings/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
    const [, patchInit] = fetchMock.mock.calls[1];
    expect(patchInit?.method).toBe('PATCH');
    expect(JSON.parse(String(patchInit?.body)).minDepositUsdt).toBe('2.5000');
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
        ...initialIntegrations.items.slice(0, 2),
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
    expect(screen.getByText('Receiving wallet address missing')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Refresh status/i }));

    expect(await screen.findByText('Block #45,000,123 synced')).toBeInTheDocument();
    expect(screen.getByText('92ms')).toBeInTheDocument();
  });
});
