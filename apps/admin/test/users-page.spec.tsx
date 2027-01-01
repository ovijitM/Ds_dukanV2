import {
  getEffectivePermissions,
  StaffRole,
  UserStatus,
  WalletReferenceType,
  WalletTxType,
} from '@dsdukan/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import UsersPage from '../src/app/(dashboard)/users/page';
import { AuthContext, StaffSession } from '../src/lib/auth-context';

const USER_1_ID = '507f1f77bcf86cd799439021';
const USER_2_ID = '507f1f77bcf86cd799439022';

const mockUsers = [
  {
    id: USER_1_ID,
    telegramId: '100200300',
    username: 'alice_tg',
    firstName: 'Alice',
    lastName: 'Rahman',
    walletBalance: '-0.2500',
    referralCode: 'ALICE123',
    referredBy: null,
    referralStats: { totalReferred: 2, totalEarned: '1.5000' },
    status: UserStatus.ACTIVE,
    restrictionReason: null,
    lastActiveAt: '2026-12-04T12:00:00.000Z',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-04T12:00:00.000Z',
  },
  {
    id: USER_2_ID,
    telegramId: '400500600',
    username: 'bob_tg',
    firstName: 'Bob',
    lastName: null,
    walletBalance: '14.5000',
    referralCode: 'BOB45678',
    referredBy: USER_1_ID,
    referralStats: { totalReferred: 0, totalEarned: '0.0000' },
    status: UserStatus.RESTRICTED,
    restrictionReason: 'Chargeback review',
    lastActiveAt: '2026-12-04T11:00:00.000Z',
    createdAt: '2026-12-02T10:00:00.000Z',
    updatedAt: '2026-12-04T11:00:00.000Z',
  },
];

function renderUsersPage(role: StaffRole) {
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
        <UsersPage />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe('/users CRM & Balance Adjustment page', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('denies OPERATOR access without calling API', () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as typeof fetch;

    renderUsersPage(StaffRole.OPERATOR);
    expect(screen.getByText(/Access denied/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('renders negative balance warning, shows [Adjust Balance] and hides [Change Status] for FINANCE, and submits POST /wallet/adjustments', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/wallet/adjustments') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            userBalance: '4.7500',
            transaction: {
              id: '507f1f77bcf86cd799439099',
              txCode: 'WTX-1001',
              userId: USER_1_ID,
              type: WalletTxType.ADMIN_CREDIT,
              amount: '5.0000',
              balanceBefore: '-0.2500',
              balanceAfter: '4.7500',
              referenceType: WalletReferenceType.ADMIN_ADJUSTMENT,
              referenceId: 'adj-1',
              idempotencyKey: 'idem-12345678',
              performedByStaffId: '507f1f77bcf86cd799439011',
              note: 'Manual credit recovery',
              createdAt: '2026-12-04T12:10:00.000Z',
            },
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        );
      }

      if (url.includes('/api/v1/users')) {
        return new Response(
          JSON.stringify({ items: mockUsers, total: mockUsers.length, page: 1, limit: 20 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderUsersPage(StaffRole.FINANCE);

    const negBalance = await screen.findByText(/-0\.2500 USDT/i);
    expect(negBalance).toBeInTheDocument();
    expect(negBalance.className).toMatch(/rose/);
    expect(screen.getByText(/^Negative$/i)).toBeInTheDocument();

    const adjustButtons = screen.getAllByRole('button', { name: /Adjust Balance/i });
    expect(adjustButtons.length).toBe(2);
    expect(screen.queryByRole('button', { name: /Change Status/i })).not.toBeInTheDocument();

    fireEvent.click(adjustButtons[0]);

    const amountInput = await screen.findByLabelText(/Amount \(USDT\)/i);
    const noteInput = screen.getByLabelText(/Adjustment note/i);
    const idempotencyInput = screen.getByLabelText(/Idempotency key/i) as HTMLInputElement;
    expect(idempotencyInput.value.length).toBeGreaterThanOrEqual(8);

    fireEvent.change(amountInput, { target: { value: '5.0000' } });
    fireEvent.change(noteInput, { target: { value: 'Manual credit recovery' } });

    fireEvent.click(screen.getByRole('button', { name: /Submit Adjustment/i }));

    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find(
        ([u, i]) => String(u).includes('/wallet/adjustments') && i?.method === 'POST',
      );
      expect(postCall).toBeDefined();
      const body = JSON.parse(String(postCall?.[1]?.body)) as Record<string, unknown>;
      expect(body.userId).toBe(USER_1_ID);
      expect(body.direction).toBe('CREDIT');
      expect(body.amount).toBe('5.0000');
      expect(body.note).toBe('Manual credit recovery');
      expect(typeof body.idempotencyKey).toBe('string');
      expect((body.idempotencyKey as string).length).toBeGreaterThanOrEqual(8);
    });
  });

  it('shows [Change Status] and hides [Adjust Balance] for SUPPORT, and submits PATCH /users/:id/status', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes(`/users/${USER_1_ID}/status`) && init?.method === 'PATCH') {
        return new Response(
          JSON.stringify({
            ...mockUsers[0],
            status: UserStatus.RESTRICTED,
            restrictionReason: 'Suspicious referral activity',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      if (url.includes(`/users/${USER_1_ID}`)) {
        return new Response(
          JSON.stringify({
            ...mockUsers[0],
            referrer: null,
            referredUsers: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      if (url.includes(`/wallet/users/${USER_1_ID}/transactions`)) {
        return new Response(
          JSON.stringify({ items: [], total: 0, page: 1, limit: 20 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      if (url.includes('/api/v1/users')) {
        return new Response(
          JSON.stringify({ items: mockUsers, total: mockUsers.length, page: 1, limit: 20 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderUsersPage(StaffRole.SUPPORT);

    const statusButtons = await screen.findAllByRole('button', { name: /Change Status/i });
    expect(statusButtons.length).toBe(2);
    expect(screen.queryByRole('button', { name: /Adjust Balance/i })).not.toBeInTheDocument();

    fireEvent.click(statusButtons[0]);

    const statusSelect = await screen.findByLabelText(/Account status/i);
    const reasonInput = screen.getByLabelText(/Restriction reason/i);

    fireEvent.change(statusSelect, { target: { value: UserStatus.RESTRICTED } });
    fireEvent.change(reasonInput, { target: { value: 'Suspicious referral activity' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Status/i }));

    await waitFor(() => {
      const patchCall = fetchMock.mock.calls.find(
        ([u, i]) => String(u).includes(`/users/${USER_1_ID}/status`) && i?.method === 'PATCH',
      );
      expect(patchCall).toBeDefined();
      const body = JSON.parse(String(patchCall?.[1]?.body)) as Record<string, unknown>;
      expect(body.status).toBe(UserStatus.RESTRICTED);
      expect(body.restrictionReason).toBe('Suspicious referral activity');
    });
  });

  it('keeps UserDetailDrawer open when pressing Escape to dismiss an open modal', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes(`/wallet/users/${USER_1_ID}/transactions`)) {
        return new Response(
          JSON.stringify({ items: [], total: 0, page: 1, limit: 10 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes(`/users/${USER_1_ID}`)) {
        return new Response(
          JSON.stringify({
            ...mockUsers[0],
            referrer: null,
            referredUsers: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/users')) {
        return new Response(
          JSON.stringify({ items: mockUsers, total: mockUsers.length, page: 1, limit: 20 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderUsersPage(StaffRole.FINANCE);

    const detailsButtons = await screen.findAllByRole('button', { name: /Details/i });
    fireEvent.click(detailsButtons[0]);

    const drawer = await screen.findByRole('dialog', {
      name: /Customer profile and wallet ledger/i,
    });
    expect(drawer).toBeInTheDocument();

    // Open Adjust Balance modal from inside the drawer
    const adjustButtons = await screen.findAllByRole('button', { name: /Adjust Balance/i });
    fireEvent.click(adjustButtons[adjustButtons.length - 1]);

    const modal = await screen.findByRole('dialog', { name: /Adjust Balance:/i });
    expect(modal).toBeInTheDocument();

    // Pressing Escape closes only the modal, leaving UserDetailDrawer open
    fireEvent.keyDown(window, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Adjust Balance:/i })).not.toBeInTheDocument();
    });
    expect(
      screen.getByRole('dialog', { name: /Customer profile and wallet ledger/i }),
    ).toBeInTheDocument();

    // Pressing Escape again closes the drawer
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: /Customer profile and wallet ledger/i }),
      ).not.toBeInTheDocument();
    });
  });

  it('renders customer Net Profit card and full copyable order number in Wallet Ledger', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes(`/wallet/users/${USER_1_ID}/transactions`)) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: '507f1f77bcf86cd799439101',
                txCode: 'TX-20261221-9E223109C7',
                userId: USER_1_ID,
                type: WalletTxType.PURCHASE_DEBIT,
                amount: '-18.0000',
                balanceBefore: '99.1200',
                balanceAfter: '81.1200',
                referenceType: WalletReferenceType.ORDER,
                referenceId: '507f1f77bcf86cd799439201',
                idempotencyKey: 'ord_pay:1',
                performedByStaffId: null,
                note: 'Order ORD-20261221-CED890AB (PUBG Mobile - 660 UC x2)',
                createdAt: '2026-12-22T02:05:35.000Z',
              },
            ],
            total: 1,
            page: 1,
            limit: 10,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes(`/users/${USER_1_ID}`)) {
        return new Response(
          JSON.stringify({
            ...mockUsers[0],
            referrer: null,
            referredUsers: [],
            orderStats: {
              completedOrders: 4,
              totalOrders: 5,
              netRevenueUsdt: '42.5000',
              netProfitUsdt: '6.8500',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/users')) {
        return new Response(
          JSON.stringify({ items: mockUsers, total: mockUsers.length, page: 1, limit: 20 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderUsersPage(StaffRole.SUPER_ADMIN);

    const detailsButtons = await screen.findAllByRole('button', { name: /Details/i });
    fireEvent.click(detailsButtons[0]);

    expect(await screen.findByText('6.8500 USDT')).toBeInTheDocument();
    expect(screen.getByText(/Spent 42\.5000 USDT/i)).toBeInTheDocument();
    expect(screen.getByText(/4 completed orders/i)).toBeInTheDocument();

    // Full order number is rendered cleanly without truncation and can be copied
    expect(await screen.findByText('ORD-20261221-CED890AB')).toBeInTheDocument();
    const copyBtn = screen.getByRole('button', { name: 'Copy ORD-20261221-CED890AB' });
    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('ORD-20261221-CED890AB');
    });
    expect(screen.getByText('Copied')).toBeInTheDocument();
  });

  it('requests customers sorted by wallet balance from the sort dropdown', async () => {
    const fetchMock = vi.fn(
      async (_url: string) =>
        new Response(
          JSON.stringify({ items: mockUsers, total: mockUsers.length, page: 1, limit: 20 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    renderUsersPage(StaffRole.SUPER_ADMIN);
    await screen.findByText(/-0\.2500 USDT/i);
    expect(String(fetchMock.mock.calls[0]?.[0])).not.toContain('sort=');

    for (const value of ['balance_desc', 'balance_asc']) {
      fireEvent.change(screen.getByLabelText('Sort customers'), { target: { value } });
      await waitFor(() => {
        expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain(`sort=${value}`);
      });
    }
  });

  it('renders Total Customer Wallet Remaining and Total Customer Spend summary cards at the top', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/api/v1/users')) {
        return new Response(
          JSON.stringify({
            items: mockUsers,
            total: mockUsers.length,
            page: 1,
            limit: 20,
            summary: {
              totalWalletBalanceUsdt: '898.3100',
              totalCustomerSpendUsdt: '2450.7500',
              totalUsersCount: 4,
              fundedUsersCount: 3,
              negativeBalanceUsersCount: 0,
              completedOrdersCount: 19,
              spendingUsersCount: 3,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderUsersPage(StaffRole.SUPER_ADMIN);

    expect(screen.getByText(/Total Customer Wallet Remaining/i)).toBeInTheDocument();
    expect(await screen.findByText('898.3100 USDT')).toBeInTheDocument();
    expect(screen.getByText(/3 funded/i)).toBeInTheDocument();

    expect(screen.getByText(/Total Customer Spend/i)).toBeInTheDocument();
    expect(screen.getByText('2,450.7500 USDT')).toBeInTheDocument();
    expect(screen.getByText(/19/)).toBeInTheDocument();
  });
});
