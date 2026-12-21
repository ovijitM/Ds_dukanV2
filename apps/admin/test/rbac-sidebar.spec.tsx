import { getEffectivePermissions, StaffRole } from '@dsdukan/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import OverviewPage from '../src/app/(dashboard)/overview/page';
import { Sidebar } from '../src/components/layout/sidebar';
import { AuthContext, StaffSession } from '../src/lib/auth-context';

vi.mock('next/navigation', () => ({
  usePathname: () => '/overview',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

function renderWithRole(role: StaffRole) {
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
    <AuthContext.Provider
      value={{
        staff,
        isLoading: false,
        refreshMe: vi.fn(),
        setStaffSession: vi.fn(),
        logout: vi.fn(),
      }}
    >
      <Sidebar />
    </AuthContext.Provider>,
  );
}

describe('RBAC Sidebar Navigation', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows Overview, Users, and Orders to SUPPORT staff', () => {
    renderWithRole(StaffRole.SUPPORT);
    expect(screen.getByRole('link', { name: /Overview/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Users/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Orders/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Payments/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Payment Settings/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Catalog/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Stock Vault/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Staff$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Audit Logs/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /System Settings/i })).not.toBeInTheDocument();
  });

  it('shows Overview, Users (via WALLET_ADJUST_BALANCE), Orders, and Payments to FINANCE staff', () => {
    renderWithRole(StaffRole.FINANCE);
    expect(screen.getByRole('link', { name: /Overview/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Users/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Orders/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Payments/i })).toHaveAttribute('href', '/payments');
    expect(screen.queryByRole('link', { name: /Payment Settings/i })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Reports/i })).toHaveAttribute('href', '/reports');
    expect(screen.queryByRole('link', { name: /Catalog/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Stock Vault/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Staff$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Audit Logs/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /System Settings/i })).not.toBeInTheDocument();
  });

  it('shows Overview and Orders to OPERATOR while hiding Users, Payments, and Stock Vault', () => {
    renderWithRole(StaffRole.OPERATOR);
    expect(screen.getByRole('link', { name: /Overview/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Orders/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Payments/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Users/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Catalog/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Stock Vault/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Staff$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Audit Logs/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /System Settings/i })).not.toBeInTheDocument();
  });

  it('shows Overview, Catalog, Stock Vault, Orders, and Users to MANAGER while hiding Payments, Staff, Audit Logs, and System Settings', () => {
    renderWithRole(StaffRole.MANAGER);
    expect(screen.getByRole('link', { name: /Overview/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Catalog/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Stock Vault/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Orders/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Users/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Reports/i })).toHaveAttribute('href', '/reports');
    expect(screen.queryByRole('link', { name: /Payments/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Staff$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Audit Logs/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /System Settings/i })).not.toBeInTheDocument();
  });

  it('shows all sections including Payments to SUPER_ADMIN', () => {
    renderWithRole(StaffRole.SUPER_ADMIN);
    expect(screen.getByRole('link', { name: /Overview/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Catalog/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Stock Vault/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Orders/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Payments/i })).toHaveAttribute('href', '/payments');
    expect(screen.getByRole('link', { name: /Payment Settings/i })).toHaveAttribute(
      'href',
      '/payment-settings',
    );
    expect(screen.getByRole('link', { name: /Users/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Reports/i })).toHaveAttribute('href', '/reports');
    expect(screen.getByRole('link', { name: /^Staff$/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Audit Logs/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /System Settings/i })).toBeInTheDocument();
  });

  it('supports mobile/tablet slide-over sidebar drawer closing via close button, backdrop, nav link, and Escape', () => {
    const onMobileClose = vi.fn();
    const staff: StaffSession = {
      id: '507f1f77bcf86cd799439011',
      email: 'admin@dsdukan.local',
      name: 'Admin',
      role: StaffRole.SUPER_ADMIN,
      telegramUserId: null,
      operatorAutoRefundCap: null,
      customPermissions: [],
      permissions: getEffectivePermissions(StaffRole.SUPER_ADMIN),
      isTotpEnabled: false,
      isActive: true,
      lastLoginAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    render(
      <AuthContext.Provider
        value={{
          staff,
          isLoading: false,
          refreshMe: vi.fn(),
          setStaffSession: vi.fn(),
          logout: vi.fn(),
        }}
      >
        <Sidebar mobileOpen={true} onMobileClose={onMobileClose} />
      </AuthContext.Provider>,
    );

    expect(screen.getByTestId('sidebar-backdrop')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Close navigation menu/i }));
    fireEvent.click(screen.getByTestId('sidebar-backdrop'));
    fireEvent.click(screen.getByRole('link', { name: /Overview/i }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onMobileClose).toHaveBeenCalledTimes(4);
  });

  it('gates Overview quick actions by RBAC permissions for /orders, /payments, /stock, and /users', () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ status: 'ok', mongoReplicaSet: 'rs0', redis: 'ok', items: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ) as typeof fetch;

    const renderOverview = (role: StaffRole) => {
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
    };

    try {
      renderOverview(StaffRole.OPERATOR);
      expect(screen.getByRole('link', { name: /Orders & Fulfillment/i })).toHaveAttribute(
        'href',
        '/orders',
      );
      expect(screen.queryByRole('link', { name: /Payments & Reconciliation/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Encrypted Stock Vault/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Customers & Wallets/i })).not.toBeInTheDocument();

      cleanup();
      renderOverview(StaffRole.MANAGER);
      expect(screen.getByRole('link', { name: /Orders & Fulfillment/i })).toHaveAttribute(
        'href',
        '/orders',
      );
      expect(screen.queryByRole('link', { name: /Payments & Reconciliation/i })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Encrypted Stock Vault/i })).toHaveAttribute(
        'href',
        '/stock',
      );
      expect(screen.getByRole('link', { name: /Customers & Wallets/i })).toHaveAttribute(
        'href',
        '/users',
      );

      cleanup();
      renderOverview(StaffRole.FINANCE);
      expect(screen.getByRole('link', { name: /Payments & Reconciliation/i })).toHaveAttribute(
        'href',
        '/payments',
      );

      cleanup();
      renderOverview(StaffRole.SUPER_ADMIN);
      expect(screen.getByRole('link', { name: /Payments & Reconciliation/i })).toHaveAttribute(
        'href',
        '/payments',
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
