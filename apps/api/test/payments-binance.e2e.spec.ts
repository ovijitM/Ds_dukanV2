import { createHmac } from 'node:crypto';
import { DepositExceptionCode, DepositMethod, DepositStatus } from '@dsdukan/shared';
import { ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryNotificationTransport } from '../src/modules/notifications/notifications.service';
import { NOTIFICATION_TRANSPORT } from '../src/modules/notifications/notifications.types';
import { BinancePayClient } from '../src/modules/payments/clients/binance-pay.client';
import {
  BINANCE_LOOKBACK_MAX_PAGES,
  PaymentsService,
} from '../src/modules/payments/payments.service';
import { BinancePollSummary } from '../src/modules/payments/payments.types';
import { Deposit } from '../src/modules/payments/schemas/deposit.schema';
import { UsersService } from '../src/modules/users/users.service';
import { WalletTransaction } from '../src/modules/wallet/schemas/wallet-transaction.schema';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeConfigService(overrides: Record<string, string | undefined>): ConfigService {
  return {
    get: <T = string>(key: string) => overrides[key] as T | undefined,
  } as unknown as ConfigService;
}

describe('BinancePayClient (unit)', () => {
  const API_KEY = 'binance-ro-test-api-key';
  const API_SECRET = 'binance-ro-test-api-secret-super-sensitive';

  it('reports configuration state cleanly and rejects unconfigured calls', async () => {
    const unconfigured = new BinancePayClient(
      makeConfigService({
        BINANCE_RO_API_KEY: '   ',
        BINANCE_RO_API_SECRET: API_SECRET,
      }),
      vi.fn() as unknown as typeof fetch,
    );
    expect(unconfigured.isConfigured()).toBe(false);
    await expect(unconfigured.fetchRecentTransactions({})).rejects.toThrow(
      ServiceUnavailableException,
    );

    const configured = new BinancePayClient(
      makeConfigService({
        BINANCE_RO_API_KEY: API_KEY,
        BINANCE_RO_API_SECRET: API_SECRET,
      }),
      vi.fn() as unknown as typeof fetch,
    );
    expect(configured.isConfigured()).toBe(true);
  });

  it('signs SAPI query parameters using standard HMAC-SHA256 hex, sends X-MBX-APIKEY, and parses data[]', async () => {
    const stubFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.origin).toBe('https://api.binance.com');
      expect(url.pathname).toBe('/sapi/v1/pay/transactions');

      const headers = new Headers(init?.headers);
      expect(headers.get('X-MBX-APIKEY')).toBe(API_KEY);

      const signature = url.searchParams.get('signature');
      expect(signature).toMatch(/^[a-f0-9]{64}$/);

      const unsignedParams = new URLSearchParams(url.searchParams);
      unsignedParams.delete('signature');
      const expectedSig = createHmac('sha256', API_SECRET)
        .update(unsignedParams.toString())
        .digest('hex');
      expect(signature).toBe(expectedSig);

      expect(url.searchParams.get('startTime')).toBe('1733300000000');
      expect(url.searchParams.get('endTime')).toBe('1733390000000');
      expect(url.searchParams.get('limit')).toBe('50');

      return makeJsonResponse({
        code: '000000',
        message: 'success',
        success: true,
        data: [
          {
            orderType: 'C2C',
            transactionId: 'M_P_880011',
            orderId: '298347123',
            transactionTime: 1733380000123,
            amount: '15.25789',
            currency: 'usdt',
            note: 'topup dep-ab12cd thanks',
            payerInfo: {
              binanceId: 98765432,
              name: 'Alice',
            },
          },
          {
            orderType: 'C2C',
            transactionId: 'M_P_880012',
            orderId: '298347124',
            transactionTime: 1733380001000,
            amount: '-25.0000',
            currency: 'USDT',
            note: '   ',
            payerInfo: null,
          },
        ],
      });
    });

    const client = new BinancePayClient(
      makeConfigService({
        BINANCE_RO_API_KEY: API_KEY,
        BINANCE_RO_API_SECRET: API_SECRET,
        BINANCE_API_BASE_URL: 'https://api.binance.com/',
      }),
      stubFetch as unknown as typeof fetch,
    );

    const directSig = client.signQuery(
      { startTime: 1733300000000, endTime: 1733390000000, limit: 50, timestamp: 1733390000500 },
      API_SECRET,
    );
    expect(directSig).toBe(
      createHmac('sha256', API_SECRET)
        .update('startTime=1733300000000&endTime=1733390000000&limit=50&timestamp=1733390000500')
        .digest('hex'),
    );

    const txs = await client.fetchRecentTransactions({
      startTime: 1733300000000,
      endTime: 1733390000000,
      limit: 50,
    });

    expect(stubFetch).toHaveBeenCalledTimes(1);
    expect(txs).toHaveLength(2);
    expect(txs[0]).toMatchObject({
      transactionId: 'M_P_880011',
      orderId: '298347123',
      transactionTime: 1733380000123,
      amount: '15.25789',
      currency: 'USDT',
      note: 'topup dep-ab12cd thanks',
      payerBinanceId: '98765432',
    });
    expect(txs[1]).toMatchObject({
      transactionId: 'M_P_880012',
      orderId: '298347124',
      amount: '-25.0000',
      currency: 'USDT',
      note: null,
      payerBinanceId: null,
    });
  });

  it('throws ServiceUnavailableException on HTTP or Binance SAPI error responses', async () => {
    const failHttp = new BinancePayClient(
      makeConfigService({
        BINANCE_RO_API_KEY: API_KEY,
        BINANCE_RO_API_SECRET: API_SECRET,
      }),
      vi.fn(async () => makeJsonResponse({ msg: 'Invalid API-key' }, 401)) as unknown as typeof fetch,
    );
    await expect(failHttp.fetchRecentTransactions({})).rejects.toThrow(ServiceUnavailableException);

    const failCode = new BinancePayClient(
      makeConfigService({
        BINANCE_RO_API_KEY: API_KEY,
        BINANCE_RO_API_SECRET: API_SECRET,
      }),
      vi.fn(async () =>
        makeJsonResponse({ code: '100002', message: 'Signature invalid', success: false }),
      ) as unknown as typeof fetch,
    );
    await expect(failCode.fetchRecentTransactions({})).rejects.toThrow(ServiceUnavailableException);
  });
});

describe('PaymentsService Binance Pay Note Auto-Polling & Order ID Fallback (e2e)', () => {
  let ctx: TestApiContext;
  let paymentsService: PaymentsService;
  let usersService: UsersService;
  let notificationTransport: InMemoryNotificationTransport;
  let depositModel: Model<Deposit>;
  let walletTxModel: Model<WalletTransaction>;

  let mockedBinanceTxs: Array<{
    transactionId: string;
    orderId: string;
    transactionTime: number;
    amount: string;
    currency: string;
    note?: string | null;
    payerInfo?: { binanceId?: string | number | null } | null;
  }> = [];
  let customBinanceFetch: ((url: URL) => Response | Promise<Response>) | null = null;

  beforeAll(async () => {
    ctx = await createTestApiApp({
      env: {
        BINANCE_RO_API_KEY: 'e2e-binance-ro-key',
        BINANCE_RO_API_SECRET: 'e2e-binance-ro-secret',
        BINANCE_API_BASE_URL: 'https://api.binance.com',
      },
    });
    paymentsService = ctx.app.get(PaymentsService);
    usersService = ctx.app.get(UsersService);
    notificationTransport = ctx.app.get<InMemoryNotificationTransport>(NOTIFICATION_TRANSPORT);
    depositModel = ctx.app.get<Model<Deposit>>(getModelToken(Deposit.name));
    walletTxModel = ctx.app.get<Model<WalletTransaction>>(getModelToken(WalletTransaction.name));
    await Promise.all([depositModel.syncIndexes(), walletTxModel.syncIndexes()]);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const urlStr = String(input);
        if (urlStr.includes('/sapi/v1/pay/transactions')) {
          if (customBinanceFetch) {
            return customBinanceFetch(new URL(urlStr));
          }
          return makeJsonResponse({
            code: '000000',
            message: 'success',
            success: true,
            data: mockedBinanceTxs,
          });
        }
        throw new Error(`Unexpected external fetch URL in test: ${urlStr}`);
      }),
    );
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await ctx?.close();
  });

  beforeEach(() => {
    mockedBinanceTxs = [];
    customBinanceFetch = null;
    notificationTransport.clear();
  });

  it('auto-polls matching note (word-boundary, case-insensitive) within 2h grace, credits exact USDT, and ignores boundary collisions', async () => {
    const { user } = await usersService.registerOrLoad({
      telegramId: '400101',
      username: 'binance_poll_happy',
    });

    const baseNow = new Date('2026-12-05T10:00:00Z');
    const deposit = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BINANCE_PAY_RO,
      now: baseNow,
    });

    const pollNow = new Date(baseNow.getTime() + 15 * 60_000);
    mockedBinanceTxs = [
      // Prefix/suffix non-boundary collisions must NOT match this depositCode
      {
        transactionId: 'BN-COLLIDE-1',
        orderId: 'ORD-COLLIDE-1',
        transactionTime: baseNow.getTime() + 5_000,
        amount: '99.0000',
        currency: 'USDT',
        note: `X${deposit.depositCode}`,
        payerInfo: { binanceId: '111111' },
      },
      {
        transactionId: 'BN-COLLIDE-2',
        orderId: 'ORD-COLLIDE-2',
        transactionTime: baseNow.getTime() + 6_000,
        amount: '99.0000',
        currency: 'USDT',
        note: `${deposit.depositCode}9`,
        payerInfo: { binanceId: '111111' },
      },
      // Valid incoming transfer matching word-boundary case-insensitively
      {
        transactionId: 'BN-TX-HAPPY-1',
        orderId: 'BN-ORD-HAPPY-1',
        transactionTime: baseNow.getTime() + 10_000,
        amount: '15.25789',
        currency: 'USDT',
        note: `topup ${deposit.depositCode.toLowerCase()} thanks`,
        payerInfo: { binanceId: '55443322' },
      },
    ];

    const summary: BinancePollSummary = await paymentsService.pollBinancePayDeposits(pollNow);
    expect(summary.matchedCredited).toBe(1);
    expect(summary.exceptionsRecorded).toBe(0);

    const updated = await paymentsService.findById(deposit.id);
    expect(updated.status).toBe(DepositStatus.VERIFIED_CREDITED);
    expect(updated.creditedAmount).toBe('15.2578');
    expect(updated.observedAmount).toBe('15.2578');
    expect(updated.providerTxId).toBe('BN-TX-HAPPY-1');
    expect(updated.providerOrderId).toBe('BN-ORD-HAPPY-1');
    expect(updated.senderAccountId).toBe('55443322');

    expect((await usersService.findById(user.id)).walletBalance).toBe('15.2578');

    const jobs = notificationTransport.getJobs();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.chatId).toBe('400101');
    expect(jobs[0]!.html).toContain(deposit.depositCode);
    expect(jobs[0]!.html).toContain('15.2578 USDT');
  });

  it('strictly ignores outgoing negative and zero transfers even when note contains depositCode', async () => {
    const { user } = await usersService.registerOrLoad({
      telegramId: '400102',
      username: 'binance_negative_tx',
    });
    const baseNow = new Date('2026-12-05T10:10:00Z');
    const deposit = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BINANCE_PAY_RO,
      now: baseNow,
    });

    mockedBinanceTxs = [
      {
        transactionId: 'BN-OUT-NEG-1',
        orderId: 'BN-ORD-NEG-1',
        transactionTime: baseNow.getTime() + 5_000,
        amount: '-25.0000',
        currency: 'USDT',
        note: deposit.depositCode,
        payerInfo: { binanceId: '77777777' },
      },
      {
        transactionId: 'BN-OUT-ZERO-1',
        orderId: 'BN-ORD-ZERO-1',
        transactionTime: baseNow.getTime() + 6_000,
        amount: '0.0000',
        currency: 'USDT',
        note: deposit.depositCode,
        payerInfo: { binanceId: '77777777' },
      },
    ];

    const summary = await paymentsService.pollBinancePayDeposits(
      new Date(baseNow.getTime() + 30_000),
    );
    expect(summary.matchedCredited).toBe(0);
    expect(summary.exceptionsRecorded).toBe(0);
    expect(summary.ignoredCount).toBeGreaterThanOrEqual(2);

    const unchanged = await paymentsService.findById(deposit.id);
    expect(unchanged.status).toBe(DepositStatus.PENDING);
    expect(unchanged.creditedAmount).toBe('0.0000');
    expect((await usersService.findById(user.id)).walletBalance).toBe('0.0000');
    expect(notificationTransport.getJobs()).toHaveLength(0);
  });

  it('expires PENDING Binance deposits past 120m grace window and ignores them for note auto-matching', async () => {
    const { user } = await usersService.registerOrLoad({
      telegramId: '400103',
      username: 'binance_grace_expiry',
    });
    const createdAt = new Date('2026-12-05T08:00:00Z');
    const expiredDeposit = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BINANCE_PAY_RO,
      now: createdAt,
    });

    const afterGraceNow = new Date(createdAt.getTime() + 121 * 60_000);
    mockedBinanceTxs = [
      {
        transactionId: 'BN-TX-LATE-NOTE',
        orderId: 'BN-ORD-LATE-NOTE',
        transactionTime: createdAt.getTime() + 120 * 60_000 + 30_000,
        amount: '20.0000',
        currency: 'USDT',
        note: expiredDeposit.depositCode,
        payerInfo: { binanceId: '66554433' },
      },
    ];

    const summary = await paymentsService.pollBinancePayDeposits(afterGraceNow);
    expect(summary.expiredCount).toBeGreaterThanOrEqual(1);
    expect(summary.matchedCredited).toBe(0);

    const after = await paymentsService.findById(expiredDeposit.id);
    expect(after.status).toBe(DepositStatus.EXPIRED);
    expect(after.creditedAmount).toBe('0.0000');
    expect((await usersService.findById(user.id)).walletBalance).toBe('0.0000');
  });

  it('records BELOW_MIN_DEPOSIT and NON_USDT_ASSET exceptions during polling and notifies user', async () => {
    const { user } = await usersService.registerOrLoad({
      telegramId: '400104',
      username: 'binance_poll_exceptions',
    });

    const baseNow = new Date('2026-12-05T11:00:00Z');
    const subMinDeposit = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BINANCE_PAY_RO,
      now: baseNow,
    });
    const nonUsdtDeposit = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BINANCE_PAY_RO,
      now: baseNow,
    });

    mockedBinanceTxs = [
      {
        transactionId: 'BN-TX-SUBMIN',
        orderId: 'BN-ORD-SUBMIN',
        transactionTime: baseNow.getTime() + 10_000,
        amount: '0.5000',
        currency: 'USDT',
        note: subMinDeposit.depositCode,
        payerInfo: { binanceId: '10101010' },
      },
      {
        transactionId: 'BN-TX-BUSD',
        orderId: 'BN-ORD-BUSD',
        transactionTime: baseNow.getTime() + 15_000,
        amount: '12.5000',
        currency: 'BUSD',
        note: nonUsdtDeposit.depositCode,
        payerInfo: { binanceId: '20202020' },
      },
    ];

    const summary = await paymentsService.pollBinancePayDeposits(
      new Date(baseNow.getTime() + 30_000),
    );
    expect(summary.matchedCredited).toBe(0);
    expect(summary.exceptionsRecorded).toBe(2);

    const subMinAfter = await paymentsService.findById(subMinDeposit.id);
    expect(subMinAfter.status).toBe(DepositStatus.EXCEPTION);
    expect(subMinAfter.exceptionCode).toBe(DepositExceptionCode.BELOW_MIN_DEPOSIT);
    expect(subMinAfter.creditedAmount).toBe('0.0000');
    expect(subMinAfter.observedAmount).toBe('0.5000');

    const nonUsdtAfter = await paymentsService.findById(nonUsdtDeposit.id);
    expect(nonUsdtAfter.status).toBe(DepositStatus.EXCEPTION);
    expect(nonUsdtAfter.exceptionCode).toBe(DepositExceptionCode.NON_USDT_ASSET);
    expect(nonUsdtAfter.creditedAmount).toBe('0.0000');
    expect(nonUsdtAfter.observedAmount).toBe('12.5000');

    expect((await usersService.findById(user.id)).walletBalance).toBe('0.0000');
    const jobs = notificationTransport.getJobs();
    expect(jobs).toHaveLength(2);
    expect(jobs.some((j) => j.html.includes('BELOW_MIN_DEPOSIT'))).toBe(true);
    expect(jobs.some((j) => j.html.includes('NON_USDT_ASSET'))).toBe(true);
  });

  it('verifyBinanceFallback supports send-first 24h transfers, blocks hijack without locking out real owner, rejects replays, flags >24h EXPIRED_LOOKBACK, and prevents parallel race double-credit', async () => {
    const { user: realOwner } = await usersService.registerOrLoad({
      telegramId: '400105',
      username: 'binance_real_owner',
    });
    const { user: attacker } = await usersService.registerOrLoad({
      telegramId: '400106',
      username: 'binance_attacker',
    });

    const now = new Date('2026-12-05T12:00:00Z');

    // 1. Hijack attempt first -> SENDER_MISMATCH without claiming providerOrderId/providerTxId, then real owner claims send-first transfer
    const hijackOrderId = 'BIN-HIJACK-ORD-1';
    const hijackTxId = 'BIN-HIJACK-TX-1';
    mockedBinanceTxs = [
      {
        transactionId: hijackTxId,
        orderId: hijackOrderId,
        transactionTime: now.getTime() - 3 * 3_600_000, // send-first (3h before deposit createdAt)
        amount: '18.99999',
        currency: 'USDT',
        note: null,
        payerInfo: { binanceId: 'REAL_SENDER_888' },
      },
    ];

    const attackerDeposit = await paymentsService.createDepositIntent({
      userId: attacker.id,
      method: DepositMethod.BINANCE_PAY_RO,
      now,
    });

    const hijackRes = await paymentsService.verifyBinanceFallback({
      userId: attacker.id,
      depositId: attackerDeposit.id,
      orderId: hijackOrderId,
      senderBinanceId: 'ATTACKER_SENDER_999',
      now,
    });
    expect(hijackRes.outcome).toBe('EXCEPTION');
    expect(hijackRes.deposit?.status).toBe(DepositStatus.EXCEPTION);
    expect(hijackRes.deposit?.exceptionCode).toBe(DepositExceptionCode.SENDER_MISMATCH);
    expect((await usersService.findById(attacker.id)).walletBalance).toBe('0.0000');

    // Verify sparse-unique fields were NOT written on attacker's document
    const rawAttackerDoc = await depositModel.collection.findOne({
      _id: new Types.ObjectId(attackerDeposit.id),
    });
    expect(rawAttackerDoc).not.toBeNull();
    expect('providerOrderId' in rawAttackerDoc!).toBe(false);
    expect('providerTxId' in rawAttackerDoc!).toBe(false);

    // Real owner submits the same orderId + correct senderBinanceId (with fresh EXPIRED deposit)
    const ownerDeposit = await paymentsService.createDepositIntent({
      userId: realOwner.id,
      method: DepositMethod.BINANCE_PAY_RO,
      now: new Date(now.getTime() - 3 * 3_600_000), // already expired > 2h ago
    });
    await paymentsService.expireStaleBinanceDeposits(now);

    const ownerRes = await paymentsService.verifyBinanceFallback({
      userId: realOwner.id,
      depositId: ownerDeposit.id,
      orderId: `  ${hijackOrderId}  `,
      senderBinanceId: '  REAL_SENDER_888  ',
      now,
    });
    expect(ownerRes.outcome).toBe('CREDITED');
    expect(ownerRes.newlyCredited).toBe(true);
    expect(ownerRes.deposit?.status).toBe(DepositStatus.VERIFIED_CREDITED);
    expect(ownerRes.deposit?.creditedAmount).toBe('18.9999');
    expect(ownerRes.deposit?.providerOrderId).toBe(hijackOrderId);
    expect(ownerRes.deposit?.providerTxId).toBe(hijackTxId);
    expect(ownerRes.deposit?.senderAccountId).toBe('REAL_SENDER_888');
    expect((await usersService.findById(realOwner.id)).walletBalance).toBe('18.9999');

    // 2. Replay attack on already-claimed orderId -> 409 Conflict / ALREADY_CLAIMED, zero second credit
    await expect(
      paymentsService.verifyBinanceFallback({
        userId: attacker.id,
        orderId: hijackOrderId,
        senderBinanceId: 'REAL_SENDER_888',
        now,
      }),
    ).rejects.toThrow(ConflictException);
    expect((await usersService.findById(attacker.id)).walletBalance).toBe('0.0000');
    expect((await usersService.findById(realOwner.id)).walletBalance).toBe('18.9999');

    // 3. Transfer older than depositLookbackHours (25h ago) -> EXCEPTION (EXPIRED_LOOKBACK) with observedAmount
    const oldOrderId = 'BIN-OLD-25H-ORD';
    mockedBinanceTxs = [
      {
        transactionId: 'BIN-OLD-25H-TX',
        orderId: oldOrderId,
        transactionTime: now.getTime() - 25 * 3_600_000,
        amount: '33.4400',
        currency: 'USDT',
        note: null,
        payerInfo: { binanceId: 'REAL_SENDER_888' },
      },
    ];
    const expiredLookbackRes = await paymentsService.verifyBinanceFallback({
      userId: realOwner.id,
      orderId: oldOrderId,
      senderBinanceId: 'REAL_SENDER_888',
      now,
    });
    expect(expiredLookbackRes.outcome).toBe('EXCEPTION');
    expect(expiredLookbackRes.deposit?.status).toBe(DepositStatus.EXCEPTION);
    expect(expiredLookbackRes.deposit?.exceptionCode).toBe(DepositExceptionCode.EXPIRED_LOOKBACK);
    expect(expiredLookbackRes.deposit?.observedAmount).toBe('33.4400');
    expect(expiredLookbackRes.deposit?.creditedAmount).toBe('0.0000');
    expect((await usersService.findById(realOwner.id)).walletBalance).toBe('18.9999');

    // 4. Parallel race between pollBinancePayDeposits() and verifyBinanceFallback() on the same deposit
    notificationTransport.clear();
    const raceDeposit = await paymentsService.createDepositIntent({
      userId: realOwner.id,
      method: DepositMethod.BINANCE_PAY_RO,
      now,
    });
    const raceOrderId = 'BIN-RACE-ORD-1';
    const raceTxId = 'BIN-RACE-TX-1';
    mockedBinanceTxs = [
      {
        transactionId: raceTxId,
        orderId: raceOrderId,
        transactionTime: now.getTime() + 5_000,
        amount: '10.0000',
        currency: 'USDT',
        note: `pay ${raceDeposit.depositCode}`,
        payerInfo: { binanceId: 'RACE_SENDER_777' },
      },
    ];

    const racePollNow = new Date(now.getTime() + 10_000);
    const [pollOutcome, fallbackOutcome] = await Promise.all([
      paymentsService.pollBinancePayDeposits(racePollNow),
      paymentsService.verifyBinanceFallback({
        userId: realOwner.id,
        depositId: raceDeposit.id,
        orderId: raceOrderId,
        senderBinanceId: 'RACE_SENDER_777',
        now: racePollNow,
      }),
    ]);

    const totalCredits =
      pollOutcome.matchedCredited + (fallbackOutcome.newlyCredited === true ? 1 : 0);
    expect(totalCredits).toBe(1);
    expect((await usersService.findById(realOwner.id)).walletBalance).toBe('28.9999');
    expect(
      await walletTxModel.countDocuments({ idempotencyKey: `dep_credit:${raceDeposit.id}` }),
    ).toBe(1);
    expect(notificationTransport.getJobs()).toHaveLength(1);
  });

  it('verifyBinanceFallback handles NOT_FOUND (including negative orderId), ownership check, NON_USDT_ASSET, BELOW_MIN_DEPOSIT, and recheckDeposit hook', async () => {
    const { user: owner } = await usersService.registerOrLoad({
      telegramId: '400107',
      username: 'binance_edge_owner',
    });
    const { user: otherUser } = await usersService.registerOrLoad({
      telegramId: '400108',
      username: 'binance_edge_other',
    });

    const now = new Date('2026-12-05T13:00:00Z');
    const depositsBefore = await depositModel.countDocuments({
      userId: new Types.ObjectId(owner.id),
    });

    // Negative outgoing orderId + missing orderId return NOT_FOUND without creating orphan deposit
    mockedBinanceTxs = [
      {
        transactionId: 'BN-EDGE-NEG-TX',
        orderId: 'BN-EDGE-NEG-ORD',
        transactionTime: now.getTime() - 10_000,
        amount: '-50.0000',
        currency: 'USDT',
        note: null,
        payerInfo: { binanceId: 'EDGE_SENDER_1' },
      },
    ];
    const notFoundNeg = await paymentsService.verifyBinanceFallback({
      userId: owner.id,
      orderId: 'BN-EDGE-NEG-ORD',
      senderBinanceId: 'EDGE_SENDER_1',
      now,
    });
    expect(notFoundNeg.outcome).toBe('NOT_FOUND');
    expect(notFoundNeg.deposit).toBeNull();
    expect(await depositModel.countDocuments({ userId: new Types.ObjectId(owner.id) })).toBe(
      depositsBefore,
    );

    // Ownership check on existing depositId
    const ownerPending = await paymentsService.createDepositIntent({
      userId: owner.id,
      method: DepositMethod.BINANCE_PAY_RO,
      now,
    });
    await expect(
      paymentsService.verifyBinanceFallback({
        userId: otherUser.id,
        depositId: ownerPending.id,
        orderId: 'ANY-ORD',
        senderBinanceId: 'ANY-SENDER',
        now,
      }),
    ).rejects.toThrow(ForbiddenException);

    // Fallback NON_USDT_ASSET and BELOW_MIN_DEPOSIT
    mockedBinanceTxs = [
      {
        transactionId: 'BN-EDGE-BUSD-TX',
        orderId: 'BN-EDGE-BUSD-ORD',
        transactionTime: now.getTime() - 60_000,
        amount: '10.0000',
        currency: 'BUSD',
        note: null,
        payerInfo: { binanceId: 'EDGE_SENDER_1' },
      },
      {
        transactionId: 'BN-EDGE-SUBMIN-TX',
        orderId: 'BN-EDGE-SUBMIN-ORD',
        transactionTime: now.getTime() - 60_000,
        amount: '0.7500',
        currency: 'USDT',
        note: null,
        payerInfo: { binanceId: 'EDGE_SENDER_1' },
      },
    ];

    const nonUsdtFallback = await paymentsService.verifyBinanceFallback({
      userId: owner.id,
      orderId: 'BN-EDGE-BUSD-ORD',
      senderBinanceId: 'EDGE_SENDER_1',
      now,
    });
    expect(nonUsdtFallback.outcome).toBe('EXCEPTION');
    expect(nonUsdtFallback.deposit?.exceptionCode).toBe(DepositExceptionCode.NON_USDT_ASSET);
    expect(nonUsdtFallback.deposit?.observedAmount).toBe('10.0000');

    const subMinFallback = await paymentsService.verifyBinanceFallback({
      userId: owner.id,
      orderId: 'BN-EDGE-SUBMIN-ORD',
      senderBinanceId: 'EDGE_SENDER_1',
      now,
    });
    expect(subMinFallback.outcome).toBe('EXCEPTION');
    expect(subMinFallback.deposit?.exceptionCode).toBe(DepositExceptionCode.BELOW_MIN_DEPOSIT);
    expect(subMinFallback.deposit?.observedAmount).toBe('0.7500');

    // recheckDeposit on PENDING Binance deposit triggers Binance poll and credits it
    const recheckPending = await paymentsService.createDepositIntent({
      userId: owner.id,
      method: DepositMethod.BINANCE_PAY_RO,
    });
    mockedBinanceTxs = [
      {
        transactionId: 'BN-RECHECK-TX-1',
        orderId: 'BN-RECHECK-ORD-1',
        transactionTime: Date.now() - 1_000,
        amount: '5.5000',
        currency: 'USDT',
        note: `ref ${recheckPending.depositCode}`,
        payerInfo: { binanceId: 'EDGE_SENDER_2' },
      },
    ];
    const rechecked = await paymentsService.recheckDeposit(recheckPending.id, {
      staffId: 'fin-1',
      staffEmail: 'fin@dsdukan.local',
    });
    expect(rechecked.status).toBe(DepositStatus.VERIFIED_CREDITED);
    expect(rechecked.creditedAmount).toBe('5.5000');
    expect((await usersService.findById(owner.id)).walletBalance).toBe('5.5000');
  });

  it('blocks verifyBinanceFallback and pollBinancePayDeposits from reviving Finance-dismissed (MARK_EXPIRED) deposits while allowing genuine 2h grace-expired deposits', async () => {
    const { user } = await usersService.registerOrLoad({
      telegramId: '400109',
      username: 'binance_dismissed_guard',
    });

    const now = new Date('2026-12-05T14:00:00Z');
    const dismissedDeposit = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BINANCE_PAY_RO,
      now,
    });

    await paymentsService.reconcileDeposit(
      dismissedDeposit.id,
      { action: 'MARK_EXPIRED', note: 'Closed by Finance team' },
      { staffId: 'fin-dismiss-1', staffEmail: 'fin@dsdukan.local' },
    );

    mockedBinanceTxs = [
      {
        transactionId: 'BN-DISMISSED-TX-1',
        orderId: 'BN-DISMISSED-ORD-1',
        transactionTime: now.getTime() + 10_000,
        amount: '25.0000',
        currency: 'USDT',
        note: `topup ${dismissedDeposit.depositCode}`,
        payerInfo: { binanceId: 'DISMISSED_SENDER_1' },
      },
    ];

    await expect(
      paymentsService.verifyBinanceFallback({
        userId: user.id,
        depositId: dismissedDeposit.id,
        orderId: 'BN-DISMISSED-ORD-1',
        senderBinanceId: 'DISMISSED_SENDER_1',
        now,
      }),
    ).rejects.toThrow(ConflictException);

    const pollSummary = await paymentsService.pollBinancePayDeposits(new Date(now.getTime() + 20_000));
    expect(pollSummary.matchedCredited).toBe(0);
    expect((await paymentsService.findById(dismissedDeposit.id)).status).toBe(DepositStatus.EXPIRED);
    expect((await usersService.findById(user.id)).walletBalance).toBe('0.0000');

    // Genuine 2h grace expiry (reconciledByStaffId === null) can still be verified via fallback
    const graceDeposit = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BINANCE_PAY_RO,
      now: new Date(now.getTime() - 3 * 3_600_000),
    });
    await paymentsService.expireStaleBinanceDeposits(now);

    const graceResult = await paymentsService.verifyBinanceFallback({
      userId: user.id,
      depositId: graceDeposit.id,
      orderId: 'BN-DISMISSED-ORD-1',
      senderBinanceId: 'DISMISSED_SENDER_1',
      now,
    });
    expect(graceResult.outcome).toBe('CREDITED');
    expect((await usersService.findById(user.id)).walletBalance).toBe('25.0000');
  });

  it('scans Binance fallback in two phases, preserves same-ms rows across 100-row pagination boundaries, and supports >1000 rows up to BINANCE_LOOKBACK_MAX_PAGES with short-circuiting', async () => {
    expect(BINANCE_LOOKBACK_MAX_PAGES).toBe(50);

    const { user } = await usersService.registerOrLoad({
      telegramId: '400110',
      username: 'binance_pagination_user',
    });

    const now = new Date('2026-12-05T15:00:00Z');
    const activeWindowStart = now.getTime() - 24 * 3_600_000;

    let dataset: typeof mockedBinanceTxs = [];
    const requestedCalls: Array<{ startTime: number; endTime: number; limit: number }> = [];

    customBinanceFetch = (url) => {
      const startTime = Number(url.searchParams.get('startTime') ?? 0);
      const endTime = Number(url.searchParams.get('endTime') ?? Number.MAX_SAFE_INTEGER);
      const limit = Number(url.searchParams.get('limit') ?? 100);
      requestedCalls.push({ startTime, endTime, limit });

      const pageRows = dataset
        .filter((tx) => tx.transactionTime >= startTime && tx.transactionTime <= endTime)
        .sort((a, b) => b.transactionTime - a.transactionTime || b.transactionId.localeCompare(a.transactionId))
        .slice(0, limit);

      return makeJsonResponse({
        code: '000000',
        message: 'success',
        success: true,
        data: pageRows,
      });
    };

    // 1. batch.length === 100 boundary with target sharing the boundary ms on page 2
    const boundaryMs = now.getTime() - 60_000;
    dataset = [];
    for (let i = 0; i < 98; i += 1) {
      dataset.push({
        transactionId: `TX-NEW-${String(i).padStart(3, '0')}`,
        orderId: `ORD-NEW-${String(i).padStart(3, '0')}`,
        transactionTime: boundaryMs + 10_000 - i * 50,
        amount: '2.0000',
        currency: 'USDT',
        note: null,
        payerInfo: { binanceId: 'OTHER' },
      });
    }
    // 5 rows share exact boundaryMs: highest 2 transactionIds appear as rows 99-100 on page 1;
    // lower 3 transactionIds (including our target) are cut off to page 2!
    for (let j = 1; j <= 5; j += 1) {
      dataset.push({
        transactionId: `TX-BND-${j}`,
        orderId: j === 1 ? 'ORD-BND-TARGET' : `ORD-BND-${j}`,
        transactionTime: boundaryMs,
        amount: j === 1 ? '14.5000' : '2.0000',
        currency: 'USDT',
        note: null,
        payerInfo: { binanceId: j === 1 ? 'BND_SENDER_1' : 'OTHER' },
      });
    }
    for (let k = 0; k < 20; k += 1) {
      dataset.push({
        transactionId: `TX-OLD-${String(k).padStart(2, '0')}`,
        orderId: `ORD-OLD-${String(k).padStart(2, '0')}`,
        transactionTime: boundaryMs - 10_000 - k * 100,
        amount: '2.0000',
        currency: 'USDT',
        note: null,
        payerInfo: { binanceId: 'OTHER' },
      });
    }

    const boundaryRes = await paymentsService.verifyBinanceFallback({
      userId: user.id,
      orderId: 'ORD-BND-TARGET',
      senderBinanceId: 'BND_SENDER_1',
      now,
    });
    expect(boundaryRes.outcome).toBe('CREDITED');
    expect(boundaryRes.deposit?.creditedAmount).toBe('14.5000');
    // Phase 1 found it on page 2 -> never queried 30-day window!
    expect(requestedCalls).toHaveLength(2);
    expect(requestedCalls[0]!.startTime).toBe(activeWindowStart);
    expect(requestedCalls[1]!.startTime).toBe(activeWindowStart);
    expect(requestedCalls[1]!.endTime).toBe(boundaryMs);

    // 2. Target beyond 1,000 rows (row 1,250 -> page 13) inside active window, short-circuiting at page 13
    requestedCalls.length = 0;
    dataset = [];
    for (let i = 0; i < 1_350; i += 1) {
      dataset.push({
        transactionId: `TX-DEEP-${String(i).padStart(4, '0')}`,
        orderId: i === 1_249 ? 'ORD-DEEP-1250' : `ORD-DEEP-${String(i).padStart(4, '0')}`,
        transactionTime: now.getTime() - 1_000 - i * 10,
        amount: i === 1_249 ? '11.2500' : '1.5000',
        currency: 'USDT',
        note: null,
        payerInfo: { binanceId: i === 1_249 ? 'DEEP_SENDER_1' : 'OTHER' },
      });
    }

    const deepRes = await paymentsService.verifyBinanceFallback({
      userId: user.id,
      orderId: 'ORD-DEEP-1250',
      senderBinanceId: 'DEEP_SENDER_1',
      now,
    });
    expect(deepRes.outcome).toBe('CREDITED');
    expect(deepRes.deposit?.creditedAmount).toBe('11.2500');
    expect(requestedCalls).toHaveLength(13);
    expect(requestedCalls.every((c) => c.startTime === activeWindowStart)).toBe(true);

    // 3. Target absent from active window -> Phase 2 extends back to 30-day window and records EXPIRED_LOOKBACK
    requestedCalls.length = 0;
    dataset = [
      {
        transactionId: 'TX-ACTIVE-RECENT',
        orderId: 'ORD-ACTIVE-RECENT',
        transactionTime: now.getTime() - 3_600_000,
        amount: '5.0000',
        currency: 'USDT',
        note: null,
        payerInfo: { binanceId: 'OTHER' },
      },
      {
        transactionId: 'TX-48H-OLD',
        orderId: 'ORD-48H-OLD',
        transactionTime: now.getTime() - 48 * 3_600_000,
        amount: '19.0000',
        currency: 'USDT',
        note: null,
        payerInfo: { binanceId: 'OLD_SENDER_1' },
      },
    ];

    const phase2Res = await paymentsService.verifyBinanceFallback({
      userId: user.id,
      orderId: 'ORD-48H-OLD',
      senderBinanceId: 'OLD_SENDER_1',
      now,
    });
    expect(phase2Res.outcome).toBe('EXCEPTION');
    expect(phase2Res.deposit?.exceptionCode).toBe(DepositExceptionCode.EXPIRED_LOOKBACK);
    expect(phase2Res.deposit?.observedAmount).toBe('19.0000');
    expect(requestedCalls).toHaveLength(2);
    expect(requestedCalls[0]!.startTime).toBe(activeWindowStart);
    expect(requestedCalls[1]!.startTime).toBe(now.getTime() - 30 * 24 * 60 * 60_000);
    expect(requestedCalls[1]!.endTime).toBe(activeWindowStart);
  });
});
