import { getEffectivePermissions, StaffRole } from '@dsdukan/shared';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
    expect(screen.queryByRole('link', { name: /Catalog/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Stock Vault/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Staff$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Audit Logs/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /System Settings/i })).not.toBeInTheDocument();
  });

  it('shows Overview, Users (via WALLET_ADJUST_BALANCE), and Orders to FINANCE staff', () => {
    renderWithRole(StaffRole.FINANCE);
    expect(screen.getByRole('link', { name: /Overview/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Users/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Orders/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Catalog/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Stock Vault/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Staff$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Audit Logs/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /System Settings/i })).not.toBeInTheDocument();
  });

  it('shows Overview and Orders to OPERATOR while hiding Users and Stock Vault', () => {
    renderWithRole(StaffRole.OPERATOR);
    expect(screen.getByRole('link', { name: /Overview/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Orders/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Users/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Catalog/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Stock Vault/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Staff$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Audit Logs/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /System Settings/i })).not.toBeInTheDocument();
  });

  it('shows Overview, Catalog, Stock Vault, Orders, and Users to MANAGER while hiding Staff, Audit Logs, and System Settings', () => {
    renderWithRole(StaffRole.MANAGER);
    expect(screen.getByRole('link', { name: /Overview/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Catalog/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Stock Vault/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Orders/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Users/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Staff$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Audit Logs/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /System Settings/i })).not.toBeInTheDocument();
  });

  it('shows all sections to SUPER_ADMIN', () => {
    renderWithRole(StaffRole.SUPER_ADMIN);
    expect(screen.getByRole('link', { name: /Overview/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Catalog/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Stock Vault/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Orders/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Users/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Staff$/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Audit Logs/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /System Settings/i })).toBeInTheDocument();
  });
});
