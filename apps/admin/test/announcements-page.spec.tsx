import {
  AnnouncementAudience,
  AnnouncementButtonType,
  AnnouncementStatus,
  getEffectivePermissions,
  StaffRole,
} from '@dsdukan/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AnnouncementsPage from '../src/app/(dashboard)/announcements/page';
import { AuthContext, StaffSession } from '../src/lib/auth-context';

function renderAnnouncementsPage(role: StaffRole) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const staff: StaffSession = {
    id: '507f1f77bcf86cd799439011',
    email: `${role.toLowerCase()}@dsdukan.local`,
    name: role,
    role,
    telegramUserId: '555666777',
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
        <AnnouncementsPage />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe('/announcements Broadcast Console', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    cleanup();
  });

  it('denies access to OPERATOR without announcements:manage permission', () => {
    renderAnnouncementsPage(StaffRole.OPERATOR);
    expect(screen.getByText(/announcements:manage/i)).toBeInTheDocument();
  });

  it('renders composer, estimates recipients, sends test preview, and broadcasts an offer', async () => {
    const mockHistory = [
      {
        id: '507f1f77bcf86cd799439055',
        title: 'Previous Promo',
        messageHtml: '<b>Old deal</b>',
        bannerImageUrl: null,
        audience: AnnouncementAudience.ALL_ACTIVE,
        customTelegramIds: [],
        buttonType: AnnouncementButtonType.STORE,
        buttonText: '🛍 Open Store',
        buttonProductId: null,
        buttonUrl: null,
        status: AnnouncementStatus.COMPLETED,
        totalRecipients: 20,
        sentCount: 19,
        blockedCount: 1,
        failedCount: 0,
        lastError: null,
        createdByStaffId: '507f1f77bcf86cd799439011',
        createdByEmail: 'manager@dsdukan.local',
        startedAt: '2026-12-06T10:00:00.000Z',
        completedAt: '2026-12-06T10:00:05.000Z',
        cancelledAt: null,
        createdAt: '2026-12-06T10:00:00.000Z',
        updatedAt: '2026-12-06T10:00:05.000Z',
      },
    ];

    const calls: Array<{ url: string; method: string; body?: string }> = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });

      if (url.includes('/catalog/products')) {
        return new Response(
          JSON.stringify({
            items: [{ id: '507f1f77bcf86cd799439022', name: 'PUBG UC', isActive: true }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/announcements/estimate')) {
        return new Response(
          JSON.stringify({ audience: AnnouncementAudience.ALL_ACTIVE, estimatedRecipients: 42 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/announcements/test')) {
        return new Response(JSON.stringify({ sent: true, targetTelegramId: '555666777' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/announcements') && method === 'POST') {
        return new Response(
          JSON.stringify({
            ...mockHistory[0],
            id: '507f1f77bcf86cd799439099',
            title: 'Flash Offer',
            status: AnnouncementStatus.QUEUED,
            totalRecipients: 42,
            sentCount: 0,
            blockedCount: 0,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ items: mockHistory, total: 1, page: 1, limit: 25 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    renderAnnouncementsPage(StaffRole.MANAGER);

    await waitFor(() => {
      expect(screen.getByText('42')).toBeInTheDocument();
      expect(screen.getByText('Previous Promo')).toBeInTheDocument();
    });

    // Staff's telegramUserId should auto-populate Test Telegram ID
    expect((screen.getByLabelText(/Test Telegram ID/i) as HTMLInputElement).value).toBe('555666777');

    fireEvent.change(screen.getByLabelText(/Internal Title/i), {
      target: { value: 'Flash Offer' },
    });
    fireEvent.change(screen.getByLabelText(/Message \(Telegram HTML\)/i), {
      target: { value: '<b>10% OFF</b> PUBG UC today!' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Send Test/i }));
    await waitFor(() => {
      expect(screen.getByText(/Test announcement sent to Telegram ID 555666777/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Broadcast Now/i }));
    const confirmBtn = await screen.findByRole('button', { name: /Confirm & Send/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(screen.getByText(/queued for 42 recipient/i)).toBeInTheDocument();
    });
    expect(calls.some((c) => c.url.endsWith('/announcements') && c.method === 'POST')).toBe(true);
  });
});
