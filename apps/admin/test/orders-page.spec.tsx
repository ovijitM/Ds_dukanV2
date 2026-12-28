import {
  FulfillmentMode,
  getEffectivePermissions,
  OrderStatus,
  StaffRole,
  StockItemStatus,
} from '@dsdukan/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import OrdersPage from '../src/app/(dashboard)/orders/page';
import { AuthContext, StaffSession } from '../src/lib/auth-context';

const ORDER_COMPLETED_ID = '507f1f77bcf86cd799439031';
const ORDER_FAILED_ID = '507f1f77bcf86cd799439032';
const STOCK_ITEM_1_ID = '507f1f77bcf86cd799439041';
const STOCK_ITEM_2_ID = '507f1f77bcf86cd799439042';

const baseOrderCompleted = {
  id: ORDER_COMPLETED_ID,
  orderCode: 'ORD-20261204-0001',
  idempotencyKey: 'idem-order-1',
  userId: '507f1f77bcf86cd799439021',
  userTelegramId: '100200300',
  userUsername: 'alice_tg',
  productId: '507f1f77bcf86cd799439051',
  productName: 'Steam Wallet Code',
  packageId: '507f1f77bcf86cd799439061',
  packageName: '$10 Voucher',
  quantity: 2,
  unitPrice: '10.0000',
  unitCostPrice: '8.0000',
  totalAmount: '20.0000',
  refundedAmount: '0.0000',
  refundedQuantity: 0,
  fulfillmentMode: FulfillmentMode.AUTO_STOCK,
  status: OrderStatus.COMPLETED,
  assignedGroupId: null,
  assignedOrderBotId: null,
  claimedByOperatorTelegramId: null,
  claimedByStaffId: null,
  claimedAt: null,
  failureReason: null,
  referralCommissionPaid: true,
  referralCommissionRatePct: 5,
  referralCommissionAmount: '0.2000',
  referralCommissionClawedBack: false,
  customerInputsPurgedAt: null,
  createdAt: '2026-12-04T12:00:00.000Z',
  updatedAt: '2026-12-04T12:00:05.000Z',
};

const detailOrderCompleted = {
  ...baseOrderCompleted,
  customerInputsPlain: { player_uid: '987654321' },
  hasSensitiveInputs: true,
  awaitingCustomerInfo: false,
  customerInfoRequestedAt: null,
  customerInfoPromptType: null,
  slaPausedDurationMs: 0,
  slaWarnedAt: null,
  externalApiRef: null,
  statusTimeline: [
    {
      status: OrderStatus.PAID,
      actor: 'customer:100200300',
      note: 'Wallet debited 20.0000 USDT',
      at: '2026-12-04T12:00:00.000Z',
    },
    {
      status: OrderStatus.COMPLETED,
      actor: 'system:auto_stock',
      note: 'Delivered 2 stock items',
      at: '2026-12-04T12:00:05.000Z',
    },
  ],
  stockItems: [
    {
      id: STOCK_ITEM_1_ID,
      maskedPreview: 'GATE••••DE-1',
      status: StockItemStatus.SOLD,
      assignedAt: '2026-12-04T12:00:04.000Z',
    },
    {
      id: STOCK_ITEM_2_ID,
      maskedPreview: 'GATE••••DE-2',
      status: StockItemStatus.SOLD,
      assignedAt: '2026-12-04T12:00:04.000Z',
    },
  ],
};

const baseOrderFailed = {
  ...baseOrderCompleted,
  id: ORDER_FAILED_ID,
  orderCode: 'ORD-20261204-0002',
  idempotencyKey: 'idem-order-2',
  quantity: 1,
  unitPrice: '5.0000',
  totalAmount: '5.0000',
  fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
  status: OrderStatus.FAILED_PENDING_REFUND,
  failureReason: 'Operator flagged suspicious chargeback risk',
  referralCommissionPaid: false,
};

const detailOrderFailed = {
  ...baseOrderFailed,
  customerInputsPlain: { account_email: 'user@example.com' },
  hasSensitiveInputs: false,
  awaitingCustomerInfo: false,
  customerInfoRequestedAt: null,
  customerInfoPromptType: null,
  slaPausedDurationMs: 0,
  slaWarnedAt: null,
  externalApiRef: null,
  statusTimeline: [
    {
      status: OrderStatus.FAILED_PENDING_REFUND,
      actor: 'operator:tg-77',
      note: 'Flagged for finance review',
      at: '2026-12-04T12:15:00.000Z',
    },
  ],
  stockItems: [],
};

function renderOrdersPage(role: StaffRole | null) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const staff: StaffSession | null = role
    ? {
        id: '507f1f77bcf86cd799439011',
        email: `${role.toLowerCase()}@dsdukan.local`,
        name: role,
        role,
        telegramUserId: null,
        operatorAutoRefundCap: role === StaffRole.OPERATOR ? '25.0000' : null,
        customPermissions: [],
        permissions: getEffectivePermissions(role),
        isTotpEnabled: false,
        isActive: true,
        lastLoginAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
    : null;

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
        <OrdersPage />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe('/orders Console & Partial Refund Modal', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('denies access when session lacks ORDERS_VIEW without calling API', () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as typeof fetch;

    renderOrdersPage(null);
    expect(screen.getByText(/Access denied/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('opens detail drawer on 2x AUTO_STOCK order, computes live PARTIAL_ITEMS refund + 1% clawback, and submits POST /orders/:id/refund', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes(`/orders/${ORDER_COMPLETED_ID}/refund`) && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            ...detailOrderCompleted,
            status: OrderStatus.PARTIALLY_REFUNDED,
            refundedAmount: '10.0000',
            refundedQuantity: 1,
            referralCommissionClawedBack: true,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      if (url.includes(`/orders/${ORDER_COMPLETED_ID}`)) {
        return new Response(JSON.stringify(detailOrderCompleted), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      if (url.includes('/api/v1/orders')) {
        return new Response(
          JSON.stringify({
            items: [baseOrderCompleted],
            total: 1,
            page: 1,
            limit: 20,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderOrdersPage(StaffRole.FINANCE);

    const orderCodeEl = await screen.findByText('ORD-20261204-0001');
    expect(orderCodeEl).toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: /Details/i }));

    expect(await screen.findByText('GATE••••DE-1')).toBeInTheDocument();
    expect(screen.getByText('GATE••••DE-2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Refund Order/i }));

    const modeSelect = await screen.findByLabelText(/Refund mode/i);
    fireEvent.change(modeSelect, { target: { value: 'PARTIAL_ITEMS' } });

    expect(
      screen.getByText(/Refunded stock items will be marked INVALID unless explicitly restocked/i),
    ).toBeInTheDocument();

    const item1Checkbox = screen.getByLabelText(/GATE••••DE-1/i) as HTMLInputElement;
    const item2Checkbox = screen.getByLabelText(/GATE••••DE-2/i) as HTMLInputElement;
    expect(item1Checkbox.checked).toBe(false);
    expect(item2Checkbox.checked).toBe(false);

    fireEvent.click(item1Checkbox);

    await waitFor(() => {
      expect(screen.getByTestId('refund-preview-amount')).toHaveTextContent('10.0000 USDT');
      expect(screen.getByTestId('refund-preview-clawback')).toHaveTextContent('0.1000 USDT');
    });

    const restockCheckbox = screen.getByLabelText(/Restock refunded items/i) as HTMLInputElement;
    expect(restockCheckbox.checked).toBe(false);

    const reasonInput = screen.getByLabelText(/Refund reason/i);
    fireEvent.change(reasonInput, { target: { value: 'Customer reported code #1 invalid' } });

    fireEvent.click(screen.getByRole('button', { name: /Confirm Refund/i }));

    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find(
        ([u, i]) => String(u).includes(`/orders/${ORDER_COMPLETED_ID}/refund`) && i?.method === 'POST',
      );
      expect(postCall).toBeDefined();
      const body = JSON.parse(String(postCall?.[1]?.body)) as Record<string, unknown>;
      expect(body).toEqual({
        mode: 'PARTIAL_ITEMS',
        stockItemIds: [STOCK_ITEM_1_ID],
        restockItems: false,
        reason: 'Customer reported code #1 invalid',
      });
    });
  });

  it('hides [Reject Without Refund] for OPERATOR and shows it for FINANCE with POST /orders/:id/reject-no-refund', async () => {
    const buildFetchMock = () =>
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes(`/orders/${ORDER_FAILED_ID}/reject-no-refund`) && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              ...detailOrderFailed,
              status: OrderStatus.REJECTED_NO_REFUND,
              failureReason: 'Abuse confirmed by finance review',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }

        if (url.includes(`/orders/${ORDER_FAILED_ID}`)) {
          return new Response(JSON.stringify(detailOrderFailed), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }

        if (url.includes('/api/v1/orders')) {
          return new Response(
            JSON.stringify({
              items: [baseOrderFailed],
              total: 1,
              page: 1,
              limit: 20,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }

        return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
      });

    globalThis.fetch = buildFetchMock() as typeof fetch;
    renderOrdersPage(StaffRole.OPERATOR);

    await screen.findByText('ORD-20261204-0002');
    fireEvent.click(await screen.findByRole('button', { name: /Details/i }));
    await screen.findByText('Operator flagged suspicious chargeback risk');

    expect(screen.getByRole('button', { name: /Refund Order/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reject Without Refund/i })).not.toBeInTheDocument();

    cleanup();

    const financeFetchMock = buildFetchMock();
    globalThis.fetch = financeFetchMock as typeof fetch;
    renderOrdersPage(StaffRole.FINANCE);

    await screen.findByText('ORD-20261204-0002');
    fireEvent.click(await screen.findByRole('button', { name: /Details/i }));

    const rejectBtn = await screen.findByRole('button', { name: /Reject Without Refund/i });
    expect(rejectBtn).toBeInTheDocument();

    fireEvent.click(rejectBtn);

    const rejectReason = await screen.findByLabelText(/Rejection reason/i);
    fireEvent.change(rejectReason, { target: { value: 'Abuse confirmed by finance review' } });
    fireEvent.click(screen.getByRole('button', { name: /Confirm Reject/i }));

    await waitFor(() => {
      const postCall = financeFetchMock.mock.calls.find(
        ([u, i]) =>
          String(u).includes(`/orders/${ORDER_FAILED_ID}/reject-no-refund`) && i?.method === 'POST',
      );
      expect(postCall).toBeDefined();
      const body = JSON.parse(String(postCall?.[1]?.body)) as Record<string, unknown>;
      expect(body).toEqual({
        reason: 'Abuse confirmed by finance review',
      });
    });
  });

  it('keeps OrderDetailDrawer open when pressing Escape to dismiss an open modal', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes(`/orders/${ORDER_COMPLETED_ID}`)) {
        return new Response(JSON.stringify(detailOrderCompleted), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/orders')) {
        return new Response(
          JSON.stringify({
            items: [baseOrderCompleted],
            total: 1,
            page: 1,
            limit: 20,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderOrdersPage(StaffRole.FINANCE);

    await screen.findByText('ORD-20261204-0001');
    fireEvent.click(await screen.findByRole('button', { name: /Details/i }));

    expect(
      await screen.findByRole('dialog', { name: /Order fulfillment details/i }),
    ).toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: /Refund Order/i }));
    expect(
      await screen.findByRole('dialog', { name: /Refund Order: ORD-20261204-0001/i }),
    ).toBeInTheDocument();

    // First Escape closes only the Refund modal, leaving OrderDetailDrawer open
    fireEvent.keyDown(window, { key: 'Escape' });

    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: /Refund Order: ORD-20261204-0001/i }),
      ).not.toBeInTheDocument();
    });
    expect(
      screen.getByRole('dialog', { name: /Order fulfillment details/i }),
    ).toBeInTheDocument();

    // Second Escape closes the drawer
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: /Order fulfillment details/i }),
      ).not.toBeInTheDocument();
    });
  });

  it('filters by Order Bot dropdown, renders Phase 4 telemetry + Refund button on open manual order, and submits Manual Complete & Force Reassign modals', async () => {
    const ORDER_BOT_ID = '507f1f77bcf86cd799439081';
    const GROUP_ID = '507f1f77bcf86cd799439082';
    const MANUAL_ORDER_ID = '507f1f77bcf86cd799439039';
    const TARGET_STAFF_ID = '507f1f77bcf86cd799439077';

    const manualSummary = {
      ...baseOrderCompleted,
      id: MANUAL_ORDER_ID,
      orderCode: 'ORD-20261206-M001',
      quantity: 1,
      unitPrice: '15.0000',
      totalAmount: '15.0000',
      fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
      status: OrderStatus.IN_PROGRESS_MANUAL,
      assignedOrderBotId: ORDER_BOT_ID,
      assignedGroupId: GROUP_ID,
      claimedByOperatorTelegramId: '777000111',
      claimedAt: '2026-12-06T12:01:00.000Z',
    };
    const manualDetail = {
      ...manualSummary,
      customerInputsPlain: { player_id: '55112233' },
      hasSensitiveInputs: true,
      awaitingCustomerInfo: true,
      customerInfoRequestedAt: '2026-12-06T12:02:00.000Z',
      customerInfoPromptType: 'OTP',
      slaPausedDurationMs: 125_000,
      slaWarnedAt: null,
      externalApiRef: 'pubg_mock-REF99',
      statusTimeline: [],
      stockItems: [],
    };

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/v1/order-bots')) {
        return new Response(
          JSON.stringify({
            items: [{ id: ORDER_BOT_ID, name: 'PUBG Manual Bot', botUsername: 'pubg_man_bot' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/orders/assignable-staff')) {
        return new Response(
          JSON.stringify([{ id: TARGET_STAFF_ID, name: 'Operator Two', role: StaffRole.OPERATOR }]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes(`/orders/${MANUAL_ORDER_ID}/reassign`) && init?.method === 'POST') {
        return new Response(JSON.stringify(manualDetail), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes(`/orders/${MANUAL_ORDER_ID}/complete`) && init?.method === 'POST') {
        return new Response(
          JSON.stringify({ ...manualDetail, status: OrderStatus.COMPLETED }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes(`/orders/${MANUAL_ORDER_ID}`)) {
        return new Response(JSON.stringify(manualDetail), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/orders')) {
        return new Response(
          JSON.stringify({ items: [manualSummary], total: 1, page: 1, limit: 20 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderOrdersPage(StaffRole.MANAGER);

    await screen.findByText('ORD-20261206-M001');
    const botSelect = await screen.findByLabelText(/Filter by assigned Order Bot/i);
    await screen.findByRole('option', { name: /PUBG Manual Bot/i });
    fireEvent.change(botSelect, { target: { value: ORDER_BOT_ID } });

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([u]) => String(u).includes(`assignedOrderBotId=${ORDER_BOT_ID}`)),
      ).toBe(true);
    });

    fireEvent.click(await screen.findByRole('button', { name: /Details/i }));
    expect(await screen.findByText('pubg_mock-REF99')).toBeInTheDocument();
    expect(screen.getByText('2m 5s')).toBeInTheDocument();
    expect(screen.getByText(/Awaiting customer info \(OTP\)/i)).toBeInTheDocument();
    // Refund Order button is now available for open IN_PROGRESS_MANUAL orders
    expect(screen.getByRole('button', { name: /Refund Order/i })).toBeInTheDocument();

    // Open Force Reassign modal and submit
    fireEvent.click(screen.getByRole('button', { name: /Force Reassign/i }));
    const targetSelect = await screen.findByLabelText(/Target operator/i);
    await screen.findByRole('option', { name: /Operator Two/i });
    fireEvent.change(targetSelect, { target: { value: TARGET_STAFF_ID } });
    fireEvent.change(screen.getByLabelText(/Reassignment reason/i), {
      target: { value: 'Shift handover' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirm Reassign/i }));

    await waitFor(() => {
      const reassignCall = fetchMock.mock.calls.find(
        ([u, i]) => String(u).includes(`/orders/${MANUAL_ORDER_ID}/reassign`) && i?.method === 'POST',
      );
      expect(reassignCall).toBeDefined();
      expect(JSON.parse(String(reassignCall?.[1]?.body))).toEqual({
        targetStaffId: TARGET_STAFF_ID,
        reason: 'Shift handover',
      });
    });

    // Open Manual Complete modal and submit
    fireEvent.click(screen.getByRole('button', { name: /Manual Complete/i }));
    fireEvent.change(await screen.findByLabelText(/Delivered reference/i), {
      target: { value: 'Top-up ref #8841' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirm Completion/i }));

    await waitFor(() => {
      const completeCall = fetchMock.mock.calls.find(
        ([u, i]) => String(u).includes(`/orders/${MANUAL_ORDER_ID}/complete`) && i?.method === 'POST',
      );
      expect(completeCall).toBeDefined();
      expect(JSON.parse(String(completeCall?.[1]?.body))).toEqual({
        deliveredNote: 'Top-up ref #8841',
        note: 'Manual fulfillment completed',
      });
    });
  });

  it('sends invoice screenshot to customer from completed OrderDetailDrawer and exposes preview link', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes(`/orders/${ORDER_COMPLETED_ID}/send-invoice`) && init?.method === 'POST') {
        return new Response(
          JSON.stringify({ orderCode: 'ORD-20261204-0001', sent: true }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes(`/orders/${ORDER_COMPLETED_ID}`)) {
        // Only the PUBG top-up products are invoice-eligible
        return new Response(JSON.stringify({ ...detailOrderCompleted, invoiceEligible: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/orders')) {
        return new Response(
          JSON.stringify({ items: [baseOrderCompleted], total: 1, page: 1, limit: 20 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderOrdersPage(StaffRole.SUPER_ADMIN);

    await screen.findByText('ORD-20261204-0001');
    fireEvent.click(await screen.findByRole('button', { name: /Details/i }));

    const sendBtn = await screen.findByRole('button', { name: /Send Invoice SS/i });
    const previewLink = screen.getByRole('link', { name: /View SS/i });
    expect(previewLink).toHaveAttribute('href', `/api/v1/orders/${ORDER_COMPLETED_ID}/invoice.png`);

    fireEvent.click(sendBtn);

    expect(
      await screen.findByText(/Invoice screenshot for ORD-20261204-0001 sent to customer/i),
    ).toBeInTheDocument();
  });
});
