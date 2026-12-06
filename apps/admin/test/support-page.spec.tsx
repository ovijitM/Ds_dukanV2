import { getEffectivePermissions, StaffRole, TicketStatus, TicketTopic } from '@dsdukan/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mockSearchParams = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useSearchParams: () => mockSearchParams,
}));

import SupportPage from '../src/app/(dashboard)/support/page';
import { AuthContext, StaffSession } from '../src/lib/auth-context';

const TICKET_ID = '507f1f77bcf86cd799439091';
const STAFF_SUPPORT_ID = '507f1f77bcf86cd799439099';

const mockTicket = {
  id: TICKET_ID,
  ticketCode: 'TKT-ABC123',
  topic: TicketTopic.ORDER,
  status: TicketStatus.OPEN,
  customerTelegramId: '777888999',
  assignedStaffId: null,
  relatedOrderId: '507f1f77bcf86cd799439031',
  relatedDepositId: null,
  messages: [
    {
      senderType: 'CUSTOMER',
      senderId: '507f1f77bcf86cd799439021',
      text: 'Attached payment screenshot and PDF invoice',
      at: '2026-12-06T11:00:00.000Z',
      attachments: [
        {
          telegramFileId: 'PHOTO_FILE_123',
          fileName: 'receipt.jpg',
          mimeType: 'image/jpeg',
          mediaType: 'PHOTO' as const,
        },
        {
          telegramFileId: 'DOC_FILE_456',
          fileName: 'invoice.pdf',
          mimeType: 'application/pdf',
          mediaType: 'DOCUMENT' as const,
        },
      ],
    },
  ],
  createdAt: '2026-12-06T11:00:00.000Z',
  updatedAt: '2026-12-06T11:00:00.000Z',
};

function renderSupportPage(role: StaffRole) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const staff: StaffSession = {
    id: STAFF_SUPPORT_ID,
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
        <SupportPage />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe('/support Customer Support Console', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    cleanup();
    mockSearchParams.delete('ticketId');
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('denies OPERATOR access without calling API', () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as typeof fetch;

    renderSupportPage(StaffRole.OPERATOR);
    expect(screen.getByText(/Access denied/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('auto-opens TicketDetailDrawer from ?ticketId=, renders inline photo preview & document link, assigns staff, and sends reply', async () => {
    mockSearchParams.set('ticketId', TICKET_ID);

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/support/tickets/assignable-staff')) {
        return new Response(
          JSON.stringify([{ id: STAFF_SUPPORT_ID, name: 'Sara Support', role: StaffRole.SUPPORT }]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes(`/support/tickets/${TICKET_ID}/reply`) && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            ...mockTicket,
            status: TicketStatus.IN_PROGRESS,
            messages: [
              ...mockTicket.messages,
              {
                senderType: 'STAFF',
                senderId: STAFF_SUPPORT_ID,
                text: 'We checked your order and resolved it.',
                at: '2026-12-06T11:05:00.000Z',
                attachments: [],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes(`/support/tickets/${TICKET_ID}`) && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ ...mockTicket, ...body }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes(`/support/tickets/${TICKET_ID}`)) {
        return new Response(JSON.stringify(mockTicket), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/support/tickets')) {
        return new Response(
          JSON.stringify({ items: [mockTicket], total: 1, page: 1, limit: 30 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderSupportPage(StaffRole.SUPPORT);

    // Deep-link auto-opened drawer
    const dialog = await screen.findByRole('dialog', { name: /Support ticket details/i });
    expect(dialog).toBeInTheDocument();

    // Photo renders inline <img> via authenticated proxy & document renders link
    const img = (await screen.findByAltText('receipt.jpg')) as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(
      `/api/v1/support/tickets/${TICKET_ID}/attachments/PHOTO_FILE_123`,
    );
    const docLink = screen.getByRole('link', { name: /invoice\.pdf/i });
    expect(docLink.getAttribute('href')).toBe(
      `/api/v1/support/tickets/${TICKET_ID}/attachments/DOC_FILE_456`,
    );

    // Assign staff member
    const assigneeSelect = screen.getByLabelText(/Assign staff member/i);
    fireEvent.change(assigneeSelect, { target: { value: STAFF_SUPPORT_ID } });
    await waitFor(() => {
      const patchCall = fetchMock.mock.calls.find(
        ([u, i]) => String(u).includes(`/support/tickets/${TICKET_ID}`) && i?.method === 'PATCH',
      );
      expect(patchCall).toBeDefined();
      expect(JSON.parse(String(patchCall?.[1]?.body))).toEqual({
        assignedStaffId: STAFF_SUPPORT_ID,
      });
    });

    // Send staff reply
    fireEvent.change(screen.getByLabelText(/Reply to customer/i), {
      target: { value: 'We checked your order and resolved it.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send reply/i }));

    await waitFor(() => {
      const replyCall = fetchMock.mock.calls.find(
        ([u, i]) =>
          String(u).includes(`/support/tickets/${TICKET_ID}/reply`) && i?.method === 'POST',
      );
      expect(replyCall).toBeDefined();
      expect(JSON.parse(String(replyCall?.[1]?.body))).toEqual({
        text: 'We checked your order and resolved it.',
        attachments: [],
      });
    });
  });
});
