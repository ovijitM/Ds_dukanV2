import { FulfillmentMode, getEffectivePermissions, OrderBotStatus, StaffRole } from '@dsdukan/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import FulfillmentGroupsPage from '../src/app/(dashboard)/fulfillment-groups/page';
import { AuthContext, StaffSession } from '../src/lib/auth-context';

const BOT_ID = '507f1f77bcf86cd799439081';
const GROUP_ID = '507f1f77bcf86cd799439082';
const ROOT_CAT_ID = '507f1f77bcf86cd799439080';
const CAT_ID = '507f1f77bcf86cd799439083';
const PROD_ID = '507f1f77bcf86cd799439084';
const AUTO_STOCK_CAT_ID = '507f1f77bcf86cd799439085';
const AUTO_STOCK_PROD_ID = '507f1f77bcf86cd799439086';
const VALID_TOKEN = '123456789:AAH_valid_bot_token_1234567890';
const ROTATED_TOKEN = '987654321:BBH_rotated_token_9876543210';

const mockBot = {
  id: BOT_ID,
  name: 'PUBG Desk Bot',
  botTelegramId: '123456789',
  botUsername: 'pubg_desk_bot',
  status: OrderBotStatus.ACTIVE,
  isWebhookEnabled: true,
  lastError: null,
  lastHealthCheckAt: '2026-12-06T10:00:00.000Z',
  createdAt: '2026-12-06T09:00:00.000Z',
  updatedAt: '2026-12-06T10:00:00.000Z',
};

const mockGroup = {
  id: GROUP_ID,
  name: 'PUBG Manual Desk',
  orderBotId: BOT_ID,
  orderBotName: 'PUBG Desk Bot',
  telegramChatId: '-1001999888777',
  messageThreadId: 12,
  assignedCategoryIds: [CAT_ID],
  assignedProductIds: [PROD_ID],
  isActive: true,
  createdAt: '2026-12-06T09:05:00.000Z',
  updatedAt: '2026-12-06T09:05:00.000Z',
};

function renderPage(role: StaffRole) {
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
        <FulfillmentGroupsPage />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe('/fulfillment-groups Order Bots & Routing Console', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('denies access to FINANCE without calling API', () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as typeof fetch;

    renderPage(StaffRole.FINANCE);
    expect(screen.getByText(/Access denied/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('adds an Order Bot, rotates token via masked modal, tests connection, tests post, and renders live SLA metrics', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/v1/order-bots') && init?.method === 'POST') {
        return new Response(JSON.stringify(mockBot), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes(`/order-bots/${BOT_ID}/rotate-token`) && init?.method === 'POST') {
        return new Response(JSON.stringify(mockBot), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes(`/order-bots/${BOT_ID}/test`) && init?.method === 'POST') {
        return new Response(JSON.stringify(mockBot), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/fulfillment-groups/seed-defaults') && init?.method === 'POST') {
        return new Response(JSON.stringify({ created: 20, existing: 1, total: 21 }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes(`/fulfillment-groups/${GROUP_ID}`) && init?.method === 'PATCH') {
        return new Response(JSON.stringify(mockGroup), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes(`/fulfillment-groups/${GROUP_ID}/test-post`) && init?.method === 'POST') {
        return new Response(JSON.stringify({ sent: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes(`/fulfillment-groups/${GROUP_ID}/sla`)) {
        return new Response(
          JSON.stringify({ avgClaimMs: 95_000, avgCompleteMs: 240_000, openCount: 3 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/order-bots')) {
        return new Response(JSON.stringify({ items: [mockBot] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/fulfillment-groups')) {
        return new Response(JSON.stringify({ items: [mockGroup] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/catalog/categories')) {
        return new Response(
          JSON.stringify({
            items: [
              { id: ROOT_CAT_ID, parentId: null, name: 'Game Top-Up', fallbackEmoji: '🎮' },
              { id: CAT_ID, parentId: ROOT_CAT_ID, name: 'Core Top-ups', fallbackEmoji: '⚡' },
              { id: AUTO_STOCK_CAT_ID, parentId: null, name: 'Gift Cards', fallbackEmoji: '🎁' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/catalog/products')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: PROD_ID,
                categoryId: CAT_ID,
                name: 'PUBG CN Web / Razer',
                fallbackEmoji: '🇨🇳',
                fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
                fulfillmentGroupId: GROUP_ID,
                isActive: true,
              },
              {
                id: AUTO_STOCK_PROD_ID,
                categoryId: AUTO_STOCK_CAT_ID,
                name: 'Apple Gift Card',
                fallbackEmoji: '🍎',
                fulfillmentMode: FulfillmentMode.AUTO_STOCK,
                fulfillmentGroupId: null,
                isActive: true,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderPage(StaffRole.SUPER_ADMIN);

    expect(await screen.findByText('PUBG Desk Bot')).toBeInTheDocument();

    // Add Order Bot via modal
    fireEvent.click(screen.getByRole('button', { name: /Add Order Bot/i }));
    const nameInput = await screen.findByLabelText(/Bot display name/i);
    const tokenInput = screen.getByLabelText(/Telegram bot token/i) as HTMLInputElement;
    expect(tokenInput.type).toBe('password');
    fireEvent.change(nameInput, { target: { value: 'Yalla Bot' } });
    fireEvent.change(tokenInput, { target: { value: VALID_TOKEN } });
    const submitButtons = screen.getAllByRole('button', { name: /Add Order Bot/i });
    fireEvent.click(submitButtons[submitButtons.length - 1]!);

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([u, i]) => String(u).endsWith('/api/v1/order-bots') && i?.method === 'POST',
        ),
      ).toBe(true);
    });

    // Rotate Token via password-masked modal (no window.prompt)
    fireEvent.click(screen.getByRole('button', { name: /Rotate Token/i }));
    const rotateInput = (await screen.findByLabelText(/New Telegram bot token/i)) as HTMLInputElement;
    expect(rotateInput.type).toBe('password');
    fireEvent.change(rotateInput, { target: { value: ROTATED_TOKEN } });
    const rotateButtons = screen.getAllByRole('button', { name: /^Rotate token$/i });
    fireEvent.click(rotateButtons[rotateButtons.length - 1]!);

    await waitFor(() => {
      const rotateCall = fetchMock.mock.calls.find(
        ([u, i]) => String(u).includes(`/order-bots/${BOT_ID}/rotate-token`) && i?.method === 'POST',
      );
      expect(rotateCall).toBeDefined();
      expect(JSON.parse(String(rotateCall?.[1]?.body))).toEqual({ token: ROTATED_TOKEN });
    });

    // Test Connection
    fireEvent.click(screen.getByRole('button', { name: /Test Connection/i }));
    await screen.findByText(/is healthy/i);

    // Switch to Fulfillment Groups tab, test post, and refresh live SLA stats
    fireEvent.click(screen.getByRole('button', { name: /Fulfillment Groups & Routing/i }));
    expect(await screen.findByText('PUBG Manual Desk')).toBeInTheDocument();
    expect(screen.getByText(/Game Top-Up → Core Top-ups/i)).toBeInTheDocument();
    expect(screen.getByText(/Variant: PUBG CN Web \/ Razer/i)).toBeInTheDocument();

    // Open Edit modal and verify 3-column Category -> Sub-Category -> Variants picker excludes AUTO_STOCK
    fireEvent.click(screen.getByRole('button', { name: /^Edit$/i }));
    expect(await screen.findByText(/1\. Category/i)).toBeInTheDocument();
    expect(screen.getByText(/2\. Sub-Category/i)).toBeInTheDocument();
    expect(screen.getByText(/3\. Variants/i)).toBeInTheDocument();
    expect(screen.queryByText('Gift Cards')).not.toBeInTheDocument();
    expect(screen.queryByText('Apple Gift Card')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search routing targets'), { target: { value: 'PUBG CN' } });
    expect(screen.getByText('Variants (1)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Cancel/i }));

    // Load 21 Default Groups in 1 click
    fireEvent.click(screen.getByRole('button', { name: /Load 21 Default Groups/i }));
    await screen.findByText(/Loaded 21 default groups/i);

    // Inline Assign Order Bot dropdown
    fireEvent.change(screen.getByLabelText(/Assign Order Bot for PUBG Manual Desk/i), {
      target: { value: BOT_ID },
    });
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([u, i]) => String(u).includes(`/fulfillment-groups/${GROUP_ID}`) && i?.method === 'PATCH',
        ),
      ).toBe(true);
    });

    fireEvent.click(screen.getByRole('button', { name: /Test Post/i }));
    await screen.findByText(/Test message sent/i);

    fireEvent.click(screen.getByRole('button', { name: /Refresh SLA/i }));
    expect(await screen.findByText('1m 35s')).toBeInTheDocument();
    expect(screen.getByText('4m')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('toggles all manual groups off/on via Master Switch and individual group via inline switch', async () => {
    let manualEnabled = true;
    let offlineMessage = 'Team away — back shortly.';
    let groupActive = true;

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/fulfillment-groups/manual-status') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as { enabled: boolean; offlineMessage?: string };
        manualEnabled = body.enabled;
        if (body.offlineMessage) offlineMessage = body.offlineMessage;
        return new Response(
          JSON.stringify({
            manualFulfillmentEnabled: manualEnabled,
            manualFulfillmentOfflineMessage: offlineMessage,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes(`/fulfillment-groups/${GROUP_ID}`) && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as { isActive?: boolean };
        if (typeof body.isActive === 'boolean') groupActive = body.isActive;
        return new Response(JSON.stringify({ ...mockGroup, isActive: groupActive }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/order-bots')) {
        return new Response(JSON.stringify({ items: [mockBot] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/fulfillment-groups')) {
        return new Response(
          JSON.stringify({
            items: [{ ...mockGroup, isActive: groupActive }],
            manualFulfillmentEnabled: manualEnabled,
            manualFulfillmentOfflineMessage: offlineMessage,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/catalog/categories')) {
        return new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/catalog/products')) {
        return new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderPage(StaffRole.SUPER_ADMIN);

    expect(await screen.findByText(/All Manual Fulfillment Groups/i)).toBeInTheDocument();
    expect(screen.getByText(/^ONLINE$/i)).toBeInTheDocument();

    // Turn all manual groups OFF via button
    fireEvent.click(screen.getByRole('button', { name: /Turn All Off/i }));
    await screen.findByText(/All manual fulfillment groups are now OFFLINE/i);

    await waitFor(() => {
      const patchCall = fetchMock.mock.calls.find(
        ([u, i]) => String(u).includes('/fulfillment-groups/manual-status') && i?.method === 'PATCH',
      );
      expect(patchCall).toBeDefined();
      expect(JSON.parse(String(patchCall?.[1]?.body)).enabled).toBe(false);
    });

    // Switch to Fulfillment Groups tab: active group shows PAUSED (ALL OFF), and individual switch turns it OFF
    fireEvent.click(screen.getByRole('button', { name: /Fulfillment Groups & Routing/i }));
    expect(await screen.findByText(/PAUSED \(ALL OFF\)/i)).toBeInTheDocument();

    const groupToggle = screen.getByRole('switch', {
      name: /Toggle PUBG Manual Desk active status/i,
    });
    fireEvent.click(groupToggle);

    await screen.findByText(/"PUBG Manual Desk" is now OFF \(Inactive\)\./i);
    await waitFor(() => {
      const groupPatch = fetchMock.mock.calls.find(
        ([u, i]) => String(u).includes(`/fulfillment-groups/${GROUP_ID}`) && i?.method === 'PATCH',
      );
      expect(groupPatch).toBeDefined();
      expect(JSON.parse(String(groupPatch?.[1]?.body))).toEqual({ isActive: false });
    });
  });

  it('supports Select All, unmarking a specific group, and bulk switching selected groups ON/OFF', async () => {
    const GROUP_2_ID = '507f1f77bcf86cd799439092';
    const mockGroup2 = {
      ...mockGroup,
      id: GROUP_2_ID,
      name: 'Mobile Legends Desk',
      telegramChatId: '-1001999888778',
      isActive: false,
    };

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/fulfillment-groups/bulk-active') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as { groupIds: string[]; isActive: boolean };
        return new Response(
          JSON.stringify({
            updatedCount: body.groupIds.length,
            skippedCount: 0,
            updatedIds: body.groupIds,
            skippedNames: [],
            isActive: body.isActive,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/order-bots')) {
        return new Response(JSON.stringify({ items: [mockBot] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/fulfillment-groups')) {
        return new Response(
          JSON.stringify({
            items: [mockGroup, mockGroup2],
            manualFulfillmentEnabled: true,
            manualFulfillmentOfflineMessage: 'Away',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/catalog/categories') || url.includes('/api/v1/catalog/products')) {
        return new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderPage(StaffRole.SUPER_ADMIN);
    fireEvent.click(await screen.findByRole('button', { name: /Fulfillment Groups & Routing/i }));

    // Select All marks both groups
    const selectAll = await screen.findByLabelText(/Select all manual groups/i);
    fireEvent.click(selectAll);
    expect(screen.getByRole('button', { name: /Switch Selected ON \(2\)/i })).toBeEnabled();

    // Unmark PUBG Manual Desk so only Mobile Legends Desk stays selected
    fireEvent.click(screen.getByLabelText(/Select PUBG Manual Desk/i));
    expect(screen.getByRole('button', { name: /Switch Selected ON \(1\)/i })).toBeEnabled();

    // Switch Selected ON
    fireEvent.click(screen.getByRole('button', { name: /Switch Selected ON \(1\)/i }));
    await screen.findByText(/Switched 1 fulfillment group ON\./i);

    await waitFor(() => {
      const bulkCall = fetchMock.mock.calls.find(
        ([u, i]) => String(u).includes('/fulfillment-groups/bulk-active') && i?.method === 'PATCH',
      );
      expect(bulkCall).toBeDefined();
      expect(JSON.parse(String(bulkCall?.[1]?.body))).toEqual({
        groupIds: [GROUP_2_ID],
        isActive: true,
      });
    });
  });
});
