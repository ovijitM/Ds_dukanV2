import { DepositMethod, getEffectivePermissions, StaffRole } from '@dsdukan/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import OverviewPage from '../src/app/(dashboard)/overview/page';
import type { OverviewAnalyticsResponse } from '../src/components/overview/overview.types';
import { AuthContext, StaffSession } from '../src/lib/auth-context';

const mockOverviewFinancial: OverviewAnalyticsResponse = {
  days: 14,
  range: '14d',
  includeFinancials: true,
  generatedAt: '2026-12-22T00:00:00.000Z',
  kpis: {
    totalUsers: 42,
    newUsersInRange: 9,
    totalOrders: 28,
    completedOrders: 24,
    pendingOrders: 2,
    failedOrders: 2,
    totalDepositsUsdt: '320.5000',
    grossRevenueUsdt: '295.0000',
    refundedUsdt: '15.0000',
    netRevenueUsdt: '280.0000',
    estimatedCogsUsdt: '210.0000',
    netMarginUsdt: '70.0000',
    referralCommissionsUsdt: '5.5000',
    trueNetProfitUsdt: '64.5000',
    profitMarginPct: 23.0,
    averageOrderValueUsdt: '11.6667',
    deltas: {
      netRevenuePct: 14.5,
      trueNetProfitPct: 18.2,
      totalDepositsPct: 9.1,
      totalOrdersPct: 12.0,
    },
  },
  dailySeries: [
    {
      date: '2026-12-21',
      salesUsdt: '140.0000',
      profitUsdt: '32.2500',
      depositsUsdt: '160.2500',
      orderCount: 14,
      completedCount: 12,
      pendingCount: 1,
      failedCount: 1,
    },
  ],
  statusBreakdown: { completed: 24, inProgress: 1, queued: 1, failed: 1, refunded: 1 },
  fulfillmentBreakdown: {
    autoStock: { count: 10, revenueUsdt: '120.0000' },
    manualGroup: { count: 15, revenueUsdt: '140.0000' },
    autoApi: { count: 3, revenueUsdt: '20.0000' },
  },
  depositMethods: [
    { method: DepositMethod.BINANCE_PAY_RO, label: 'Binance Pay', amountUsdt: '180.0000', count: 5 },
    { method: DepositMethod.BYBIT_PAY_RO, label: 'Bybit Pay', amountUsdt: '90.5000', count: 3 },
    { method: DepositMethod.BEP20_USDT, label: 'BEP-20 USDT', amountUsdt: '50.0000', count: 2 },
  ],
  topProducts: [
    {
      productId: 'p1',
      productName: 'PUBG Via Card',
      ordersCount: 12,
      netRevenueUsdt: '140.0000',
      profitUsdt: '28.5000',
    },
  ],
  stockHealth: {
    lowStockThreshold: 5,
    totalAutoStockPackages: 10,
    totalAvailableUnits: 44,
    healthyCount: 7,
    lowStockCount: 2,
    outOfStockCount: 1,
    alerts: [
      {
        packageId: 'pkg1',
        productId: 'p2',
        productName: 'PSN Gift Card USA',
        packageName: '$50 PSN USA',
        regionLabel: 'USA',
        stockCountCached: 0,
        priceUsdt: '46.0000',
        severity: 'OUT_OF_STOCK',
      },
      {
        packageId: 'pkg2',
        productId: 'p3',
        productName: 'Xbox Gift Card',
        packageName: '$25 Xbox USA',
        regionLabel: 'USA',
        stockCountCached: 3,
        priceUsdt: '22.0000',
        severity: 'LOW_STOCK',
      },
    ],
  },
  operations: {
    queuedManualOrders: 3,
    inProgressManualOrders: 2,
    slaWarnedOrders: 1,
    pendingDepositExceptions: 2,
    openSupportTickets: 4,
    totalOrderBots: 20,
    activeOrderBots: 20,
    errorOrderBots: 0,
    activeFulfillmentGroups: 20,
    totalFulfillmentGroups: 21,
  },
  recentActivity: [
    {
      id: 'ord1',
      kind: 'ORDER',
      code: 'DSD-1001',
      label: 'PUBG Via Card',
      status: 'COMPLETED',
      amountUsdt: '42.5000',
      createdAt: '2026-12-21T23:45:00.000Z',
    },
  ],
};

function renderOverview(role: StaffRole) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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
        <OverviewPage />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe('Executive Bento Overview page', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('renders profit, sales, deposit method split, stock alerts, and timeframe switching for SUPER_ADMIN', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/health')) {
        return new Response(JSON.stringify({ status: 'ok', mongoReplicaSet: 'rs0', redis: 'ok' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(mockOverviewFinancial), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderOverview(StaffRole.SUPER_ADMIN);

    expect(await screen.findByText('$280.00')).toBeInTheDocument();
    expect(screen.getByText('$64.50')).toBeInTheDocument();
    expect(screen.getByText(/Binance Pay: \$180\.00/)).toBeInTheDocument();
    expect(screen.getByText(/Bybit Pay: \$90\.50/)).toBeInTheDocument();
    expect(screen.getByText('$50 PSN USA')).toBeInTheDocument();
    expect(screen.getByText('$25 Xbox USA')).toBeInTheDocument();
    expect(screen.getAllByText('PUBG Via Card').length).toBeGreaterThanOrEqual(1);

    // Filter stock alerts to Out of Stock only
    fireEvent.click(screen.getByRole('button', { name: /Out \(1\)/i }));
    expect(screen.getByText('$50 PSN USA')).toBeInTheDocument();
    expect(screen.queryByText('$25 Xbox USA')).not.toBeInTheDocument();

    // Switch timeframe to Today
    fireEvent.click(screen.getByRole('button', { name: /^Today$/i }));
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes('range=today'))).toBe(true);
    });
  });

  it('hides financial profit/revenue cards and shows operations-only view for OPERATOR', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/health')) {
        return new Response(JSON.stringify({ status: 'ok', mongoReplicaSet: 'rs0', redis: 'ok' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ ...mockOverviewFinancial, includeFinancials: false, depositMethods: [] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderOverview(StaffRole.OPERATOR);

    expect(await screen.findByText(/Live Fulfillment & Operations Overview/i)).toBeInTheDocument();
    expect(screen.queryByText(/TRUE NET PROFIT/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/VERIFIED DEPOSITS/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Stock & Low-Stock Alerts/i)).toBeInTheDocument();
  });
});
