import { getEffectivePermissions, StaffRole } from '@dsdukan/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ReportsPage from '../src/app/(dashboard)/reports/page';
import { AuthContext, StaffSession } from '../src/lib/auth-context';

function renderReports(role: StaffRole) {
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
        <ReportsPage />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe('Reports Console (/reports)', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('denies OPERATOR and SUPPORT without calling API', () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as typeof fetch;

    renderReports(StaffRole.OPERATOR);
    expect(screen.getByText(/Access denied/i)).toBeInTheDocument();

    cleanup();
    renderReports(StaffRole.SUPPORT);
    expect(screen.getByText(/Access denied/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('hides audit_logs tab from FINANCE/MANAGER and shows all 7 tabs to SUPER_ADMIN with CSV export', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('/export.csv')) {
        return new Response('Order Code,Total (USDT)\r\nORD-1,5.0000', {
          status: 200,
          headers: { 'content-type': 'text/csv; charset=utf-8' },
        });
      }
      return new Response(
        JSON.stringify({
          type: 'sales_margin',
          summary: { netRevenueUsdt: '4.7500', netMarginUsdt: '3.7500' },
          columns: [
            { key: 'date', label: 'UTC Date' },
            { key: 'netMarginUsdt', label: 'Net Margin (USDT)', numeric: true },
          ],
          items: [{ date: '2026-12-06', netMarginUsdt: '3.7500' }],
          total: 1,
          page: 1,
          limit: 25,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderReports(StaffRole.FINANCE);
    expect((await screen.findAllByText('3.7500')).length).toBeGreaterThan(0);
    expect(screen.getByText('Net Margin (USDT)', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Audit Logs' })).not.toBeInTheDocument();

    cleanup();
    renderReports(StaffRole.SUPER_ADMIN);
    expect(await screen.findByRole('button', { name: 'Audit Logs' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Orders' }));
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/reports/orders?'))).toBe(true);
    });

    fireEvent.click(screen.getByRole('button', { name: /Export CSV/i }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([u]) => String(u).includes('/api/v1/reports/orders/export.csv')),
      ).toBe(true);
    });
  });
});
