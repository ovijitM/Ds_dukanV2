import { getEffectivePermissions, StaffRole, UserStatus } from '@dsdukan/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LeaderboardPage from '../src/app/(dashboard)/leaderboard/page';
import { AuthContext, StaffSession } from '../src/lib/auth-context';

const MOCK_LEADERBOARD = {
  month: '2026-12',
  summary: {
    month: '2026-12',
    totalCustomers: 3,
    vipCustomers: 1,
    totalRevenueUsdt: '185.5000',
    totalProfitUsdt: '29.4000',
    fulfilledOrders: 18,
    monthlyAvgUsdt: '61.8333',
  },
  topThree: [
    {
      rank: 1,
      userId: '507f1f77bcf86cd799439021',
      telegramId: '100001',
      username: 'yousuf_tg',
      firstName: 'Yousuf',
      lastName: null,
      status: UserStatus.ACTIVE,
      isVip: true,
      totalSpentUsdt: '110.0000',
      netProfitUsdt: '18.5000',
      totalOrders: 7,
      completedOrders: 7,
      accountUids: ['5921590009'],
      latestUid: '5921590009',
      lastOrderAt: '2026-12-18T10:00:00.000Z',
    },
    {
      rank: 2,
      userId: '507f1f77bcf86cd799439022',
      telegramId: '100002',
      username: 'yeasin_tg',
      firstName: 'Ahameed',
      lastName: 'Yeasin',
      status: UserStatus.ACTIVE,
      isVip: false,
      totalSpentUsdt: '45.5000',
      netProfitUsdt: '6.9000',
      totalOrders: 4,
      completedOrders: 3,
      accountUids: ['5163902340', '88776655'],
      latestUid: '5163902340',
      lastOrderAt: '2026-12-13T10:00:00.000Z',
    },
    {
      rank: 3,
      userId: '507f1f77bcf86cd799439023',
      telegramId: '100003',
      username: null,
      firstName: 'Tajrian',
      lastName: null,
      status: UserStatus.ACTIVE,
      isVip: false,
      totalSpentUsdt: '30.0000',
      netProfitUsdt: '4.0000',
      totalOrders: 8,
      completedOrders: 8,
      accountUids: ['51889744146'],
      latestUid: '51889744146',
      lastOrderAt: '2026-12-21T10:00:00.000Z',
    },
  ],
  items: [] as unknown[],
};
MOCK_LEADERBOARD.items = MOCK_LEADERBOARD.topThree;

function renderLeaderboard(role: StaffRole) {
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
        <LeaderboardPage />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe('/leaderboard Monthly Customer Leaderboard page', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('denies OPERATOR access without calling API', () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as typeof fetch;

    renderLeaderboard(StaffRole.OPERATOR);
    expect(screen.getByText(/Access denied/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('renders monthly KPIs, top 3 podium, VIP filter, month navigation, and VIP toggle mutation', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/vip') && init?.method === 'PATCH') {
        return new Response(JSON.stringify({ id: '507f1f77bcf86cd799439022', isVip: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/users/leaderboard')) {
        return new Response(JSON.stringify(MOCK_LEADERBOARD), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderLeaderboard(StaffRole.SUPER_ADMIN);

    expect(await screen.findByText(/Customer Leaderboard/i)).toBeInTheDocument();
    expect(await screen.findByText(/185\.50/)).toBeInTheDocument();
    expect(screen.getByText(/1 VIP members/i)).toBeInTheDocument();
    expect(screen.getAllByText('Yousuf').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('5921590009').length).toBeGreaterThanOrEqual(2);

    // Filter by VIP narrows table rows to VIP customers only
    fireEvent.click(screen.getByRole('button', { name: /VIP \(1\)/i }));
    await waitFor(() => {
      expect(screen.queryByRole('link', { name: /Telegram/i })).toBeInTheDocument();
    });

    // Switch back to All and toggle VIP on #2 customer
    fireEvent.click(screen.getByRole('button', { name: /All \(3\)/i }));
    const tierSelect = await screen.findByLabelText(/Loyalty tier for Ahameed Yeasin/i);
    fireEvent.change(tierSelect, { target: { value: 'VIP' } });

    await waitFor(() => {
      const patchCall = fetchMock.mock.calls.find(
        ([u, i]) => String(u).includes('/users/507f1f77bcf86cd799439022/vip') && i?.method === 'PATCH',
      );
      expect(patchCall).toBeDefined();
      expect(JSON.parse(String(patchCall?.[1]?.body))).toEqual({ isVip: true });
    });

    // Stepping to previous month requests the previous YYYY-MM
    fireEvent.click(screen.getByRole('button', { name: /Previous month/i }));
    await waitFor(() => {
      const prevMonthCall = fetchMock.mock.calls.find(([u]) =>
        String(u).includes('/users/leaderboard?month='),
      );
      expect(prevMonthCall).toBeDefined();
    });
  });
});
