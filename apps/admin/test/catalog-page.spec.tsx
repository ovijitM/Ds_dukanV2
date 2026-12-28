import { getEffectivePermissions, StaffRole } from '@dsdukan/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CatalogPage from '../src/app/(dashboard)/catalog/page';
import { AuthContext, StaffSession } from '../src/lib/auth-context';

describe('/catalog seed button', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('has one seed button that only runs the full seed after confirmation', async () => {
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    globalThis.fetch = fetchMock as typeof fetch;
    const confirmMock = vi.spyOn(window, 'confirm').mockReturnValue(false);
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
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AuthContext.Provider
          value={{
            staff,
            isLoading: false,
            refreshMe: vi.fn(),
            setStaffSession: vi.fn(),
            logout: vi.fn(),
          }}
        >
          <CatalogPage />
        </AuthContext.Provider>
      </QueryClientProvider>,
    );
    const posts = () =>
      fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST').map(([url]) => String(url));

    const seedButtons = await screen.findAllByRole('button', { name: /seed/i });
    expect(seedButtons).toHaveLength(1);

    fireEvent.click(seedButtons[0]!);
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(posts()).toEqual([]);

    confirmMock.mockReturnValue(true);
    fireEvent.click(seedButtons[0]!);
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toMatch(/\/catalog\/seed$/);
  });
});
