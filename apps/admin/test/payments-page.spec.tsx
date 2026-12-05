import {
  BSC_MIN_CONFIRMATIONS,
  BSC_USDT_CONTRACT,
  DepositExceptionCode,
  DepositMethod,
  DepositStatus,
  getEffectivePermissions,
  Permission,
  StaffRole,
} from '@dsdukan/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PaymentsPage from '../src/app/(dashboard)/payments/page';
import { isDepositRecheckable } from '../src/components/payments/deposit-detail-drawer';
import { AuthContext, StaffSession } from '../src/lib/auth-context';

const DEP_EXC_ID = '507f1f77bcf86cd799439071';
const DEP_BEP20_CONFIRMING_ID = '507f1f77bcf86cd799439072';
const DEP_RECONCILED_HIST_ID = '507f1f77bcf86cd799439073';
const DEP_NON_USDT_ID = '507f1f77bcf86cd799439074';
const DEP_SENDER_MISMATCH_ID = '507f1f77bcf86cd799439075';

const BEP20_TX_HASH = `0x${'ab'.repeat(32)}`;
const NON_USDT_TX_HASH = `0x${'cd'.repeat(32)}`;

const summaryFixture = {
  pending: 2,
  confirming: 1,
  exception: 3,
  verifiedCredited: 4,
  expired: 1,
  totalVerifiedUsdt: '142.5000',
};

const depositExceptionBelowMin = {
  id: DEP_EXC_ID,
  depositCode: 'DEP-AA11BB',
  userId: '507f1f77bcf86cd799439021',
  userTelegramId: '100200301',
  userUsername: 'alice_pay',
  method: DepositMethod.BINANCE_PAY_RO,
  requestedAmount: '5.0000',
  creditedAmount: '0.0000',
  observedAmount: '0.4000',
  network: null,
  tokenContract: null,
  receivingAddress: 'BINANCE-PAY-888111',
  senderAccountId: 'BN-SENDER-101',
  providerOrderId: 'BN-ORD-9001',
  providerTxId: 'BN-TX-9001',
  txHash: null,
  blockNumber: null,
  confirmations: null,
  status: DepositStatus.EXCEPTION,
  exceptionCode: DepositExceptionCode.BELOW_MIN_DEPOSIT,
  verifiedAt: null,
  reconciledByStaffId: null,
  exceptionReason: 'Observed 0.4000 USDT is below minimum 1.0000 USDT',
  providerTimestamp: '2026-12-05T09:00:00.000Z',
  expiresAt: '2026-12-05T11:00:00.000Z',
  createdAt: '2026-12-05T09:00:00.000Z',
  updatedAt: '2026-12-05T09:05:00.000Z',
};

const depositBep20Confirming = {
  id: DEP_BEP20_CONFIRMING_ID,
  depositCode: 'DEP-CC22DD',
  userId: '507f1f77bcf86cd799439022',
  userTelegramId: '100200302',
  userUsername: 'bob_bep20',
  method: DepositMethod.BEP20_USDT,
  requestedAmount: '20.0000',
  creditedAmount: '0.0000',
  observedAmount: '20.0000',
  network: 'BSC',
  tokenContract: BSC_USDT_CONTRACT,
  receivingAddress: '0x1111111111111111111111111111111111111111',
  senderAccountId: '0x2222222222222222222222222222222222222222',
  providerOrderId: null,
  providerTxId: null,
  txHash: BEP20_TX_HASH,
  blockNumber: 44120500,
  confirmations: 14,
  status: DepositStatus.CONFIRMING,
  exceptionCode: null,
  verifiedAt: null,
  reconciledByStaffId: null,
  exceptionReason: null,
  providerTimestamp: '2026-12-05T09:10:00.000Z',
  expiresAt: null,
  createdAt: '2026-12-05T09:09:00.000Z',
  updatedAt: '2026-12-05T09:10:30.000Z',
};

const depositReconciledHistoricalException = {
  id: DEP_RECONCILED_HIST_ID,
  depositCode: 'DEP-EE33FF',
  userId: '507f1f77bcf86cd799439023',
  userTelegramId: '100200303',
  userUsername: 'charlie_hist',
  method: DepositMethod.BYBIT_PAY_RO,
  requestedAmount: '30.0000',
  creditedAmount: '30.0000',
  observedAmount: '30.0000',
  network: null,
  tokenContract: null,
  receivingAddress: 'BYBIT-UID-777222',
  senderAccountId: 'BYBIT-SENDER-303',
  providerOrderId: null,
  providerTxId: 'BYBIT-TX-303',
  txHash: null,
  blockNumber: null,
  confirmations: null,
  status: DepositStatus.VERIFIED_CREDITED,
  exceptionCode: DepositExceptionCode.EXPIRED_LOOKBACK,
  verifiedAt: '2026-12-05T08:30:00.000Z',
  reconciledByStaffId: '507f1f77bcf86cd799439011',
  exceptionReason: 'Transfer timestamp exceeded 24h lookback window (historically reconciled)',
  providerTimestamp: '2026-12-04T07:00:00.000Z',
  expiresAt: null,
  createdAt: '2026-12-05T08:00:00.000Z',
  updatedAt: '2026-12-05T08:30:00.000Z',
};

const depositNonUsdt = {
  id: DEP_NON_USDT_ID,
  depositCode: 'DEP-GG44HH',
  userId: '507f1f77bcf86cd799439024',
  userTelegramId: '100200304',
  userUsername: null,
  method: DepositMethod.BEP20_USDT,
  requestedAmount: '15.0000',
  creditedAmount: '0.0000',
  observedAmount: null,
  network: 'BSC',
  tokenContract: '0xe9e7cea3dedca5984780bafc599bd69add087d56',
  receivingAddress: '0x1111111111111111111111111111111111111111',
  senderAccountId: '0x3333333333333333333333333333333333333333',
  providerOrderId: null,
  providerTxId: null,
  txHash: NON_USDT_TX_HASH,
  blockNumber: 44120512,
  confirmations: 16,
  status: DepositStatus.EXCEPTION,
  exceptionCode: DepositExceptionCode.NON_USDT_ASSET,
  verifiedAt: null,
  reconciledByStaffId: null,
  exceptionReason: 'Detected BUSD instead of BEP-20 USDT',
  providerTimestamp: '2026-12-05T09:15:00.000Z',
  expiresAt: null,
  createdAt: '2026-12-05T09:14:00.000Z',
  updatedAt: '2026-12-05T09:15:30.000Z',
};

const depositSenderMismatch = {
  id: DEP_SENDER_MISMATCH_ID,
  depositCode: 'DEP-JJ55KK',
  userId: '507f1f77bcf86cd799439025',
  userTelegramId: '100200305',
  userUsername: 'eve_mismatch',
  method: DepositMethod.BINANCE_PAY_RO,
  requestedAmount: null,
  creditedAmount: '0.0000',
  observedAmount: '10.0000',
  network: null,
  tokenContract: null,
  receivingAddress: 'BINANCE-PAY-888111',
  senderAccountId: 'BN-ATTACKER-999',
  providerOrderId: 'BN-ORD-7777',
  providerTxId: 'BN-TX-7777',
  txHash: null,
  blockNumber: null,
  confirmations: null,
  status: DepositStatus.EXCEPTION,
  exceptionCode: DepositExceptionCode.SENDER_MISMATCH,
  verifiedAt: null,
  reconciledByStaffId: null,
  exceptionReason: 'Submitted sender Binance ID did not match payer',
  providerTimestamp: '2026-12-05T09:20:00.000Z',
  expiresAt: '2026-12-05T11:20:00.000Z',
  createdAt: '2026-12-05T09:19:00.000Z',
  updatedAt: '2026-12-05T09:20:30.000Z',
};

const detailExceptionBelowMin = {
  ...depositExceptionBelowMin,
  providerMeta: {
    reconciliationEligible: true,
    rawCurrency: 'USDT',
  },
};

const detailBep20Confirming = {
  ...depositBep20Confirming,
  providerMeta: {
    requiredConfirmations: BSC_MIN_CONFIRMATIONS,
    unminedPollCount: 0,
  },
};

const detailReconciledHist = {
  ...depositReconciledHistoricalException,
  providerMeta: {
    reconciliationAction: 'CREDIT',
    reconciliationNote: 'Verified lookback exception manually',
  },
};

function renderPaymentsPage(
  role: StaffRole | null,
  customPermissions: Permission[] = [],
) {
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
        operatorAutoRefundCap: null,
        customPermissions,
        permissions: getEffectivePermissions(role, customPermissions),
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
        <PaymentsPage />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe('/payments Console, Detail Drawer & Reconcile Modal', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('denies access to staff without PAYMENTS_VIEW (e.g. MANAGER) without calling API', () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as typeof fetch;

    renderPaymentsPage(StaffRole.MANAGER);
    expect(screen.getByText(/Access denied/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('renders KPI strip, filters, Exceptions Only toggle, monospace USDT, authoritative exception badges, and BscScan link', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/api/v1/payments/deposits')) {
        return new Response(
          JSON.stringify({
            items: [
              depositExceptionBelowMin,
              depositBep20Confirming,
              depositReconciledHistoricalException,
              depositNonUsdt,
              depositSenderMismatch,
            ],
            total: 5,
            page: 1,
            limit: 20,
            summary: summaryFixture,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderPaymentsPage(StaffRole.FINANCE);

    expect(await screen.findByText('DEP-AA11BB')).toBeInTheDocument();
    expect(screen.getByText('142.5000 USDT')).toBeInTheDocument();
    expect(screen.getByText('DEP-CC22DD')).toBeInTheDocument();
    expect(screen.getByText('DEP-EE33FF')).toBeInTheDocument();

    // Exception badges on active EXCEPTION rows (scoped to table so <select><option> labels don't collide)
    const table = screen.getByRole('table');
    expect(within(table).getByText(DepositExceptionCode.BELOW_MIN_DEPOSIT)).toBeInTheDocument();
    expect(within(table).getByText(DepositExceptionCode.NON_USDT_ASSET)).toBeInTheDocument();
    expect(within(table).getByText(DepositExceptionCode.SENDER_MISMATCH)).toBeInTheDocument();

    // Authoritative status check: DEP-EE33FF has status VERIFIED_CREDITED with historical EXPIRED_LOOKBACK,
    // so EXPIRED_LOOKBACK must NOT be rendered as an active exception badge in the table row.
    expect(within(table).queryByText(DepositExceptionCode.EXPIRED_LOOKBACK)).not.toBeInTheDocument();

    // BscScan link for BEP20_USDT rows
    const bscLinks = screen
      .getAllByRole('link', { name: /BscScan|0xabab/i })
      .filter((el) => el.getAttribute('href') === `https://bscscan.com/tx/${BEP20_TX_HASH}`);
    expect(bscLinks.length).toBeGreaterThan(0);
    expect(bscLinks[0]).toHaveAttribute('target', '_blank');
    expect(bscLinks[0]).toHaveAttribute('rel', 'noopener noreferrer');

    // Exceptions Only quick toggle triggers filtered API call with status=EXCEPTION
    const exceptionsToggle = screen.getByRole('button', { name: /Exceptions Only/i });
    fireEvent.click(exceptionsToggle);

    await waitFor(() => {
      const exceptionFilteredCall = fetchMock.mock.calls.find(([u]) =>
        String(u).includes('status=EXCEPTION'),
      );
      expect(exceptionFilteredCall).toBeDefined();
    });
  });

  it('opens DepositDetailDrawer with metadata, preserves drawer on Escape when ReconcileDepositModal is open, and submits CREDIT & MARK_EXPIRED + Recheck', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes(`/payments/deposits/${DEP_EXC_ID}/reconcile`) && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { action: string; amount?: string; note: string };
        return new Response(
          JSON.stringify({
            ...detailExceptionBelowMin,
            status:
              body.action === 'CREDIT' ? DepositStatus.VERIFIED_CREDITED : DepositStatus.EXPIRED,
            creditedAmount: body.action === 'CREDIT' ? body.amount : '0.0000',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      if (url.includes(`/payments/deposits/${DEP_BEP20_CONFIRMING_ID}/recheck`) && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            ...detailBep20Confirming,
            confirmations: 15,
            status: DepositStatus.VERIFIED_CREDITED,
            creditedAmount: '20.0000',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      if (url.includes(`/payments/deposits/${DEP_EXC_ID}`)) {
        return new Response(JSON.stringify(detailExceptionBelowMin), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      if (url.includes(`/payments/deposits/${DEP_BEP20_CONFIRMING_ID}`)) {
        return new Response(JSON.stringify(detailBep20Confirming), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      if (url.includes('/api/v1/payments/deposits')) {
        return new Response(
          JSON.stringify({
            items: [depositExceptionBelowMin, depositBep20Confirming],
            total: 2,
            page: 1,
            limit: 20,
            summary: summaryFixture,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderPaymentsPage(StaffRole.FINANCE);

    await screen.findByText('DEP-AA11BB');
    const inspectButtons = screen.getAllByRole('button', { name: /Inspect/i });
    fireEvent.click(inspectButtons[0]!);

    // Drawer opens with metadata
    expect(
      await screen.findByRole('dialog', { name: /Deposit details/i }),
    ).toBeInTheDocument();
    expect(await screen.findByText('BN-TX-9001')).toBeInTheDocument();
    expect(screen.getByText('BN-SENDER-101')).toBeInTheDocument();
    expect(
      screen.getByText('Observed 0.4000 USDT is below minimum 1.0000 USDT'),
    ).toBeInTheDocument();
    // BINANCE_PAY_RO in EXCEPTION is not recheckable on backend, so Recheck button is hidden
    expect(screen.queryByRole('button', { name: /Recheck/i })).not.toBeInTheDocument();

    // Open Reconcile modal
    fireEvent.click(screen.getByRole('button', { name: /Reconcile/i }));
    expect(
      await screen.findByRole('dialog', { name: /Reconcile Deposit: DEP-AA11BB/i }),
    ).toBeInTheDocument();

    // Pre-filled with observedAmount ('0.4000')
    const amountInput = screen.getByLabelText(/Credit amount \(USDT\)/i) as HTMLInputElement;
    expect(amountInput.value).toBe('0.4000');

    // Escape closes ONLY the modal, keeping DepositDetailDrawer open via escapeDisabled
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: /Reconcile Deposit: DEP-AA11BB/i }),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByRole('dialog', { name: /Deposit details/i })).toBeInTheDocument();

    // Re-open Reconcile modal and submit CREDIT
    fireEvent.click(screen.getByRole('button', { name: /Reconcile/i }));
    await screen.findByRole('dialog', { name: /Reconcile Deposit: DEP-AA11BB/i });
    const noteInput = screen.getByLabelText(/Reconciliation note/i);
    fireEvent.change(noteInput, { target: { value: 'Approved manual credit for partial transfer' } });
    fireEvent.click(screen.getByRole('button', { name: /Confirm Reconciliation/i }));

    await waitFor(() => {
      const creditCall = fetchMock.mock.calls.find(
        ([u, i]) =>
          String(u).includes(`/payments/deposits/${DEP_EXC_ID}/reconcile`) && i?.method === 'POST',
      );
      expect(creditCall).toBeDefined();
      expect(JSON.parse(String(creditCall?.[1]?.body))).toEqual({
        action: 'CREDIT',
        amount: '0.4000',
        note: 'Approved manual credit for partial transfer',
      });
    });

    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: /Reconcile Deposit: DEP-AA11BB/i }),
      ).not.toBeInTheDocument();
    });

    // Re-open Reconcile modal and submit MARK_EXPIRED
    fireEvent.click(screen.getByRole('button', { name: /Reconcile/i }));
    const actionSelect = await screen.findByLabelText(/Reconciliation action/i);
    fireEvent.change(actionSelect, { target: { value: 'MARK_EXPIRED' } });
    fireEvent.change(screen.getByLabelText(/Reconciliation note/i), {
      target: { value: 'Dismiss invalid below-min transfer' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirm Reconciliation/i }));

    await waitFor(() => {
      const expireCalls = fetchMock.mock.calls.filter(
        ([u, i]) =>
          String(u).includes(`/payments/deposits/${DEP_EXC_ID}/reconcile`) && i?.method === 'POST',
      );
      expect(expireCalls).toHaveLength(2);
      expect(JSON.parse(String(expireCalls[1]?.[1]?.body))).toEqual({
        action: 'MARK_EXPIRED',
        note: 'Dismiss invalid below-min transfer',
      });
    });

    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: /Reconcile Deposit: DEP-AA11BB/i }),
      ).not.toBeInTheDocument();
    });

    // Second Escape closes drawer when modal is closed
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Deposit details/i })).not.toBeInTheDocument();
    });

    // Open BEP-20 CONFIRMING deposit and inspect confirmations, blockNumber, and trigger Recheck
    fireEvent.click(inspectButtons[1]!);
    expect(await screen.findByText('44120500')).toBeInTheDocument();
    expect(screen.getByText(`14 / ${BSC_MIN_CONFIRMATIONS}`)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Recheck/i }));
    await waitFor(() => {
      const recheckCall = fetchMock.mock.calls.find(
        ([u, i]) =>
          String(u).includes(`/payments/deposits/${DEP_BEP20_CONFIRMING_ID}/recheck`) &&
          i?.method === 'POST',
      );
      expect(recheckCall).toBeDefined();
    });
  });

  it('hides Recheck and Reconcile buttons when user has PAYMENTS_VIEW without PAYMENTS_RECONCILE, and displays historical exception context neutrally', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes(`/payments/deposits/${DEP_RECONCILED_HIST_ID}`)) {
        return new Response(JSON.stringify(detailReconciledHist), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/payments/deposits')) {
        return new Response(
          JSON.stringify({
            items: [depositReconciledHistoricalException],
            total: 1,
            page: 1,
            limit: 20,
            summary: summaryFixture,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderPaymentsPage(StaffRole.SUPPORT, [Permission.PAYMENTS_VIEW]);

    await screen.findByText('DEP-EE33FF');
    fireEvent.click(screen.getByRole('button', { name: /Inspect/i }));

    expect(
      await screen.findByText(/Transfer timestamp exceeded 24h lookback window/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Recheck/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reconcile/i })).not.toBeInTheDocument();
  });

  it('aligns isDepositRecheckable and drawer Recheck button with backend recheck capabilities', async () => {
    expect(
      isDepositRecheckable({
        method: DepositMethod.BEP20_USDT,
        status: DepositStatus.PENDING,
        txHash: BEP20_TX_HASH,
        providerMeta: null,
      }),
    ).toBe(true);
    expect(
      isDepositRecheckable({
        method: DepositMethod.BEP20_USDT,
        status: DepositStatus.CONFIRMING,
        txHash: BEP20_TX_HASH,
        providerMeta: null,
      }),
    ).toBe(true);
    expect(
      isDepositRecheckable({
        method: DepositMethod.BEP20_USDT,
        status: DepositStatus.EXCEPTION,
        txHash: BEP20_TX_HASH,
        providerMeta: null,
      }),
    ).toBe(true);
    expect(
      isDepositRecheckable({
        method: DepositMethod.BEP20_USDT,
        status: DepositStatus.PENDING,
        txHash: null,
        providerMeta: null,
      }),
    ).toBe(false);
    expect(
      isDepositRecheckable({
        method: DepositMethod.BINANCE_PAY_RO,
        status: DepositStatus.PENDING,
        txHash: null,
        providerMeta: null,
      }),
    ).toBe(true);
    expect(
      isDepositRecheckable({
        method: DepositMethod.BINANCE_PAY_RO,
        status: DepositStatus.EXCEPTION,
        txHash: null,
        providerMeta: null,
      }),
    ).toBe(false);
    expect(
      isDepositRecheckable({
        method: DepositMethod.BYBIT_PAY_RO,
        status: DepositStatus.PENDING,
        txHash: null,
        providerMeta: { attemptedTxId: 'BYBIT-PROC-1' },
      }),
    ).toBe(true);
    expect(
      isDepositRecheckable({
        method: DepositMethod.BYBIT_PAY_RO,
        status: DepositStatus.PENDING,
        txHash: null,
        providerMeta: null,
      }),
    ).toBe(false);
    expect(
      isDepositRecheckable({
        method: DepositMethod.BYBIT_PAY_RO,
        status: DepositStatus.EXCEPTION,
        txHash: null,
        providerMeta: { attemptedTxId: 'BYBIT-EXC-1' },
      }),
    ).toBe(false);

    const bybitPendingWithTxIdId = '507f1f77bcf86cd799439076';
    const bybitPendingNoTxIdId = '507f1f77bcf86cd799439077';
    const bybitPendingWithTxId = {
      ...depositReconciledHistoricalException,
      id: bybitPendingWithTxIdId,
      depositCode: 'DEP-BYB111',
      status: DepositStatus.PENDING,
      exceptionCode: null,
      exceptionReason: null,
      reconciledByStaffId: null,
      verifiedAt: null,
      creditedAmount: '0.0000',
      observedAmount: null,
      providerTxId: null,
      providerMeta: { attemptedTxId: 'BYBIT-ATTEMPT-1', submittedSenderBybitUid: '77665544' },
    };
    const bybitPendingNoTxId = {
      ...bybitPendingWithTxId,
      id: bybitPendingNoTxIdId,
      depositCode: 'DEP-BYB222',
      providerMeta: null,
    };

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes(`/payments/deposits/${bybitPendingWithTxIdId}`)) {
        return new Response(JSON.stringify(bybitPendingWithTxId), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes(`/payments/deposits/${bybitPendingNoTxIdId}`)) {
        return new Response(JSON.stringify(bybitPendingNoTxId), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/payments/deposits')) {
        return new Response(
          JSON.stringify({
            items: [bybitPendingWithTxId, bybitPendingNoTxId],
            total: 2,
            page: 1,
            limit: 20,
            summary: summaryFixture,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    renderPaymentsPage(StaffRole.FINANCE);
    await screen.findByText('DEP-BYB111');
    const inspectButtons = screen.getAllByRole('button', { name: /Inspect/i });

    fireEvent.click(inspectButtons[0]!);
    const firstDialog = await screen.findByRole('dialog', { name: /Deposit details/i });
    expect(await within(firstDialog).findByText(/BYBIT-ATTEMPT-1/)).toBeInTheDocument();
    expect(within(firstDialog).getByRole('button', { name: /Recheck/i })).toBeInTheDocument();

    fireEvent.click(within(firstDialog).getByRole('button', { name: /Close drawer/i }));

    fireEvent.click(inspectButtons[1]!);
    const secondDialog = await screen.findByRole('dialog', { name: /Deposit details/i });
    expect(await within(secondDialog).findByText('DEP-BYB222')).toBeInTheDocument();
    expect(within(secondDialog).queryByRole('button', { name: /Recheck/i })).not.toBeInTheDocument();
  });
});
