import { createHmac } from 'node:crypto';
import { DepositExceptionCode, DepositMethod, DepositStatus, UserStatus } from '@dsdukan/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryNotificationTransport } from '../src/modules/notifications/notifications.service';
import { NOTIFICATION_TRANSPORT } from '../src/modules/notifications/notifications.types';
import { BybitPayClient } from '../src/modules/payments/clients/bybit-pay.client';
import { PaymentsService } from '../src/modules/payments/payments.service';
import { BYBIT_PAY_CLIENT, IBybitPayClient } from '../src/modules/payments/payments.types';
import { Deposit } from '../src/modules/payments/schemas/deposit.schema';
import { SettingsService } from '../src/modules/settings/settings.service';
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

describe('BybitPayClient (unit)', () => {
  const API_KEY = 'bybit-ro-test-api-key';
  const API_SECRET = 'bybit-ro-test-api-secret-super-sensitive';

  it('reports configuration state cleanly and rejects unconfigured calls', async () => {
    const unconfigured = new BybitPayClient(
      makeConfigService({
        BYBIT_RO_API_KEY: '   ',
        BYBIT_RO_API_SECRET: API_SECRET,
      }),
      vi.fn() as unknown as typeof fetch,
    );
    expect(unconfigured.isConfigured()).toBe(false);
    await expect(unconfigured.queryInternalDepositByTxId('BYBIT-TX-1')).rejects.toThrow(
      ServiceUnavailableException,
    );

    const configured = new BybitPayClient(
      makeConfigService({
        BYBIT_RO_API_KEY: API_KEY,
        BYBIT_RO_API_SECRET: API_SECRET,
      }),
      vi.fn() as unknown as typeof fetch,
    );
    expect(configured.isConfigured()).toBe(true);
  });

  it('signs V5 GET timestamp+apiKey+recvWindow+queryString with HMAC-SHA256 hex, sends X-BAPI-* headers, matches exact txID, and normalizes createdTime', async () => {
    const stubFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.origin).toBe('https://api.bybit.com');
      expect(url.pathname).toBe('/v5/asset/deposit/query-internal-record');
      expect(url.searchParams.get('txID')).toBe('BYBIT-TX-EXACT-1');

      const headers = new Headers(init?.headers);
      const apiKey = headers.get('X-BAPI-API-KEY');
      const timestamp = headers.get('X-BAPI-TIMESTAMP');
      const recvWindow = headers.get('X-BAPI-RECV-WINDOW');
      const sign = headers.get('X-BAPI-SIGN');

      expect(apiKey).toBe(API_KEY);
      expect(timestamp).toMatch(/^\d+$/);
      expect(recvWindow).toMatch(/^\d+$/);
      expect(sign).toMatch(/^[a-f0-9]{64}$/);

      const queryString = url.search.startsWith('?') ? url.search.slice(1) : url.search;
      const expectedSign = createHmac('sha256', API_SECRET)
        .update(`${timestamp}${apiKey}${recvWindow}${queryString}`)
        .digest('hex');
      expect(sign).toBe(expectedSign);

      return makeJsonResponse({
        retCode: 0,
        retMsg: 'success',
        result: {
          rows: [
            {
              txID: 'BYBIT-TX-EXACT-10',
              fromMemberId: '999999',
              coin: 'USDT',
              amount: '5.0000',
              status: 2,
              createdTime: '1733380000000',
            },
            {
              txID: 'BYBIT-TX-EXACT-1',
              fromMemberId: 12345678,
              coin: 'usdt',
              amount: '22.75009',
              status: 2,
              // Seconds (< 1e12) must normalize to epoch ms
              createdTime: '1733380000',
            },
          ],
        },
      });
    });

    const client = new BybitPayClient(
      makeConfigService({
        BYBIT_RO_API_KEY: API_KEY,
        BYBIT_RO_API_SECRET: API_SECRET,
        BYBIT_API_BASE_URL: 'https://api.bybit.com/',
      }),
      stubFetch as unknown as typeof fetch,
    );

    const directSig = client.signV5Get({
      timestamp: '1733380000123',
      apiKey: API_KEY,
      recvWindow: '5000',
      queryString: 'txID=BYBIT-TX-EXACT-1',
      secret: API_SECRET,
    });
    expect(directSig).toBe(
      createHmac('sha256', API_SECRET)
        .update(`1733380000123${API_KEY}5000txID=BYBIT-TX-EXACT-1`)
        .digest('hex'),
    );

    const record = await client.queryInternalDepositByTxId('  BYBIT-TX-EXACT-1  ');
    expect(stubFetch).toHaveBeenCalledTimes(1);
    expect(record).toMatchObject({
      txID: 'BYBIT-TX-EXACT-1',
      fromMemberId: '12345678',
      coin: 'USDT',
      amount: '22.75009',
      status: 2,
      createdTime: 1733380000000,
    });
  });

  it('returns null when no row matches exact txID and throws ServiceUnavailableException on HTTP, network, or non-zero retCode errors', async () => {
    const missClient = new BybitPayClient(
      makeConfigService({
        BYBIT_RO_API_KEY: API_KEY,
        BYBIT_RO_API_SECRET: API_SECRET,
      }),
      vi.fn(async () =>
        makeJsonResponse({
          retCode: 0,
          retMsg: 'success',
          result: {
            rows: [
              {
                txID: 'OTHER-TX',
                fromMemberId: '111',
                coin: 'USDT',
                amount: '10',
                status: 2,
                createdTime: 1733380000000,
              },
            ],
          },
        }),
      ) as unknown as typeof fetch,
    );
    await expect(missClient.queryInternalDepositByTxId('BYBIT-TX-MISSING')).resolves.toBeNull();

    const failHttp = new BybitPayClient(
      makeConfigService({
        BYBIT_RO_API_KEY: API_KEY,
        BYBIT_RO_API_SECRET: API_SECRET,
      }),
      vi.fn(async () => makeJsonResponse({ retMsg: 'Forbidden' }, 403)) as unknown as typeof fetch,
    );
    await expect(failHttp.queryInternalDepositByTxId('BYBIT-TX-1')).rejects.toThrow(
      ServiceUnavailableException,
    );

    const failRetCode = new BybitPayClient(
      makeConfigService({
        BYBIT_RO_API_KEY: API_KEY,
        BYBIT_RO_API_SECRET: API_SECRET,
      }),
      vi.fn(async () =>
        makeJsonResponse({ retCode: 10003, retMsg: 'API key is invalid' }),
      ) as unknown as typeof fetch,
    );
    await expect(failRetCode.queryInternalDepositByTxId('BYBIT-TX-1')).rejects.toThrow(
      ServiceUnavailableException,
    );

    const failNetwork = new BybitPayClient(
      makeConfigService({
        BYBIT_RO_API_KEY: API_KEY,
        BYBIT_RO_API_SECRET: API_SECRET,
      }),
      vi.fn(async () => {
        throw new Error('ECONNRESET');
      }) as unknown as typeof fetch,
    );
    await expect(failNetwork.queryInternalDepositByTxId('BYBIT-TX-1')).rejects.toThrow(
      ServiceUnavailableException,
    );
  });
});

describe('PaymentsService Bybit Pay Master Read-Only V5 Verification (e2e)', () => {
  let ctx: TestApiContext;
  let paymentsService: PaymentsService;
  let usersService: UsersService;
  let settingsService: SettingsService;
  let notificationTransport: InMemoryNotificationTransport;
  let depositModel: Model<Deposit>;
  let walletTxModel: Model<WalletTransaction>;

  let mockedBybitRows: Array<{
    txID: string;
    fromMemberId: string | number;
    coin: string;
    amount: string;
    status: number;
    createdTime: number | string;
  }> = [];

  beforeAll(async () => {
    ctx = await createTestApiApp({
      env: {
        BYBIT_RO_API_KEY: 'e2e-bybit-ro-key',
        BYBIT_RO_API_SECRET: 'e2e-bybit-ro-secret',
        BYBIT_API_BASE_URL: 'https://api.bybit.com',
      },
    });
    paymentsService = ctx.app.get(PaymentsService);
    usersService = ctx.app.get(UsersService);
    settingsService = ctx.app.get(SettingsService);
    notificationTransport = ctx.app.get<InMemoryNotificationTransport>(NOTIFICATION_TRANSPORT);
    depositModel = ctx.app.get<Model<Deposit>>(getModelToken(Deposit.name));
    walletTxModel = ctx.app.get<Model<WalletTransaction>>(getModelToken(WalletTransaction.name));
    await Promise.all([depositModel.syncIndexes(), walletTxModel.syncIndexes()]);

    const boundClient = ctx.app.get<IBybitPayClient>(BYBIT_PAY_CLIENT);
    expect(boundClient).toBeInstanceOf(BybitPayClient);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = new URL(String(input));
        if (url.pathname === '/v5/asset/deposit/query-internal-record') {
          const requestedTxId = url.searchParams.get('txID');
          return makeJsonResponse({
            retCode: 0,
            retMsg: 'success',
            result: {
              rows: mockedBybitRows.filter((r) => r.txID === requestedTxId),
            },
          });
        }
        throw new Error(`Unexpected external fetch URL in test: ${String(input)}`);
      }),
    );
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await ctx?.close();
  });

  beforeEach(() => {
    mockedBybitRows = [];
    notificationTransport.clear();
  });

  it('verifies send-first 24h transfer, credits exact truncated USDT, persists providerTxId + senderAccountId, and enqueues depositCredited', async () => {
    const { user } = await usersService.registerOrLoad({
      telegramId: '500101',
      username: 'bybit_happy',
    });

    const now = new Date('2026-12-05T14:00:00Z');
    const deposit = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BYBIT_PAY_RO,
      now,
    });

    const txId = 'BYBIT-HAPPY-TX-1';
    mockedBybitRows = [
      {
        txID: txId,
        fromMemberId: '77665544',
        coin: 'USDT',
        amount: '22.75009',
        status: 2,
        // Send-first: 2 hours before deposit.createdAt, well within 24h
        createdTime: Math.floor((now.getTime() - 2 * 3_600_000) / 1000),
      },
    ];

    const res = await paymentsService.verifyBybitDeposit({
      userId: user.id,
      depositId: deposit.id,
      senderBybitUid: '  77665544  ',
      txId: `  ${txId}  `,
      now,
    });

    expect(res.outcome).toBe('CREDITED');
    expect(res.newlyCredited).toBe(true);
    expect(res.balanceAfter).toBe('22.7500');
    expect(res.deposit?.status).toBe(DepositStatus.VERIFIED_CREDITED);
    expect(res.deposit?.creditedAmount).toBe('22.7500');
    expect(res.deposit?.observedAmount).toBe('22.7500');
    expect(res.deposit?.providerTxId).toBe(txId);
    expect(res.deposit?.senderAccountId).toBe('77665544');

    expect((await usersService.findById(user.id)).walletBalance).toBe('22.7500');
    const jobs = notificationTransport.getJobs();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.chatId).toBe('500101');
    expect(jobs[0]!.html).toContain(deposit.depositCode);
    expect(jobs[0]!.html).toContain('22.7500 USDT');

    // Idempotent repeat on same depositId + txId + senderBybitUid returns newlyCredited: false
    const repeat = await paymentsService.verifyBybitDeposit({
      userId: user.id,
      depositId: deposit.id,
      senderBybitUid: '77665544',
      txId,
      now,
    });
    expect(repeat.outcome).toBe('CREDITED');
    expect(repeat.newlyCredited).toBe(false);
    expect((await usersService.findById(user.id)).walletBalance).toBe('22.7500');
    expect(notificationTransport.getJobs()).toHaveLength(1);
  });

  it('rejects replay attack when second user submits already-credited txID even with matching fromMemberId', async () => {
    const { user: firstUser } = await usersService.registerOrLoad({
      telegramId: '500102',
      username: 'bybit_replay_first',
    });
    const { user: secondUser } = await usersService.registerOrLoad({
      telegramId: '500103',
      username: 'bybit_replay_second',
    });

    const now = new Date('2026-12-05T15:00:00Z');
    const txId = 'BYBIT-REPLAY-TX-1';
    mockedBybitRows = [
      {
        txID: txId,
        fromMemberId: '88112233',
        coin: 'USDT',
        amount: '12.5000',
        status: 2,
        createdTime: now.getTime() - 10 * 60_000,
      },
    ];

    const firstRes = await paymentsService.verifyBybitDeposit({
      userId: firstUser.id,
      senderBybitUid: '88112233',
      txId,
      now,
    });
    expect(firstRes.outcome).toBe('CREDITED');
    expect((await usersService.findById(firstUser.id)).walletBalance).toBe('12.5000');

    const secondDeposit = await paymentsService.createDepositIntent({
      userId: secondUser.id,
      method: DepositMethod.BYBIT_PAY_RO,
      now,
    });

    let caught: unknown;
    try {
      await paymentsService.verifyBybitDeposit({
        userId: secondUser.id,
        depositId: secondDeposit.id,
        senderBybitUid: '88112233',
        txId,
        now,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ConflictException);
    const responseBody = (caught as ConflictException).getResponse() as { code?: string };
    expect(responseBody?.code).toBe('ALREADY_CLAIMED');
    expect((await usersService.findById(secondUser.id)).walletBalance).toBe('0.0000');
    expect((await usersService.findById(firstUser.id)).walletBalance).toBe('12.5000');
  });

  it('handles SENDER_MISMATCH without writing providerTxId so legitimate owner can still claim the same txID', async () => {
    const { user: attacker } = await usersService.registerOrLoad({
      telegramId: '500104',
      username: 'bybit_attacker',
    });
    const { user: realOwner } = await usersService.registerOrLoad({
      telegramId: '500105',
      username: 'bybit_real_owner',
    });

    const now = new Date('2026-12-05T16:00:00Z');
    const txId = 'BYBIT-HIJACK-TX-1';
    mockedBybitRows = [
      {
        txID: txId,
        fromMemberId: '90001111',
        coin: 'USDT',
        amount: '30.12349',
        status: 2,
        createdTime: now.getTime() - 3 * 3_600_000,
      },
    ];

    const attackerDeposit = await paymentsService.createDepositIntent({
      userId: attacker.id,
      method: DepositMethod.BYBIT_PAY_RO,
      now,
    });

    const hijackRes = await paymentsService.verifyBybitDeposit({
      userId: attacker.id,
      depositId: attackerDeposit.id,
      senderBybitUid: '99990000',
      txId,
      now,
    });

    expect(hijackRes.outcome).toBe('EXCEPTION');
    expect(hijackRes.deposit?.status).toBe(DepositStatus.EXCEPTION);
    expect(hijackRes.deposit?.exceptionCode).toBe(DepositExceptionCode.SENDER_MISMATCH);
    expect(hijackRes.deposit?.observedAmount).toBe('30.1234');
    expect(hijackRes.deposit?.creditedAmount).toBe('0.0000');
    expect((await usersService.findById(attacker.id)).walletBalance).toBe('0.0000');

    // Attacker's deposit must NOT claim unique providerTxId
    const rawAttackerDoc = await depositModel.collection.findOne({
      _id: new Types.ObjectId(attackerDeposit.id),
    });
    expect(rawAttackerDoc).not.toBeNull();
    expect('providerTxId' in rawAttackerDoc!).toBe(false);

    // Real owner submits the same txID with true fromMemberId and succeeds (even without depositId)
    const ownerRes = await paymentsService.verifyBybitDeposit({
      userId: realOwner.id,
      senderBybitUid: '90001111',
      txId,
      now,
    });
    expect(ownerRes.outcome).toBe('CREDITED');
    expect(ownerRes.newlyCredited).toBe(true);
    expect(ownerRes.deposit?.creditedAmount).toBe('30.1234');
    expect(ownerRes.deposit?.providerTxId).toBe(txId);
    expect(ownerRes.deposit?.senderAccountId).toBe('90001111');
    expect((await usersService.findById(realOwner.id)).walletBalance).toBe('30.1234');
  });

  it('handles processing (status=1 -> PROCESSING, keeps PENDING & recheckDeposit settles once status=2) and failed (status=3 -> REJECTED)', async () => {
    const { user } = await usersService.registerOrLoad({
      telegramId: '500106',
      username: 'bybit_status_states',
    });

    const now = new Date('2026-12-05T17:00:00Z');
    const processingDeposit = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BYBIT_PAY_RO,
      now,
    });

    const procTxId = 'BYBIT-PROC-TX-1';
    mockedBybitRows = [
      {
        txID: procTxId,
        fromMemberId: '44556677',
        coin: 'USDT',
        amount: '15.0000',
        status: 1,
        createdTime: now.getTime() - 60_000,
      },
    ];

    const procRes = await paymentsService.verifyBybitDeposit({
      userId: user.id,
      depositId: processingDeposit.id,
      senderBybitUid: '44556677',
      txId: procTxId,
      now,
    });
    expect(procRes.outcome).toBe('PROCESSING');
    expect(procRes.deposit?.status).toBe(DepositStatus.PENDING);
    expect(procRes.deposit?.exceptionCode).toBeNull();
    expect(procRes.deposit?.creditedAmount).toBe('0.0000');
    expect((await usersService.findById(user.id)).walletBalance).toBe('0.0000');
    expect(notificationTransport.getJobs()).toHaveLength(0);

    // Failed transfer (status=3) returns REJECTED without crediting or claiming providerTxId
    const failedDeposit = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BYBIT_PAY_RO,
      now,
    });
    const failedTxId = 'BYBIT-FAIL-TX-1';
    mockedBybitRows.push({
      txID: failedTxId,
      fromMemberId: '44556677',
      coin: 'USDT',
      amount: '15.0000',
      status: 3,
      createdTime: now.getTime() - 30_000,
    });

    const failedRes = await paymentsService.verifyBybitDeposit({
      userId: user.id,
      depositId: failedDeposit.id,
      senderBybitUid: '44556677',
      txId: failedTxId,
      now,
    });
    expect(failedRes.outcome).toBe('REJECTED');
    expect(failedRes.message).toBeTruthy();
    expect((await usersService.findById(user.id)).walletBalance).toBe('0.0000');
    const rawFailedDoc = await depositModel.collection.findOne({
      _id: new Types.ObjectId(failedDeposit.id),
    });
    expect('providerTxId' in rawFailedDoc!).toBe(false);

    // Once processing transfer settles to status=2, Finance recheckDeposit credits it
    mockedBybitRows[0] = {
      txID: procTxId,
      fromMemberId: '44556677',
      coin: 'USDT',
      amount: '15.0000',
      status: 2,
      createdTime: Date.now() - 60_000,
    };
    const rechecked = await paymentsService.recheckDeposit(processingDeposit.id, {
      staffId: 'fin-bybit',
      staffEmail: 'fin@dsdukan.local',
    });
    expect(rechecked.status).toBe(DepositStatus.VERIFIED_CREDITED);
    expect(rechecked.creditedAmount).toBe('15.0000');
    expect(rechecked.providerTxId).toBe(procTxId);
    expect((await usersService.findById(user.id)).walletBalance).toBe('15.0000');
  });

  it('flags NON_USDT_ASSET, BELOW_MIN_DEPOSIT, and EXPIRED_LOOKBACK (>24h) with observedAmount, and enforces ownership/method/NOT_FOUND checks', async () => {
    const { user: owner } = await usersService.registerOrLoad({
      telegramId: '500107',
      username: 'bybit_exceptions',
    });
    const { user: otherUser } = await usersService.registerOrLoad({
      telegramId: '500108',
      username: 'bybit_other_user',
    });

    const now = new Date('2026-12-05T18:00:00Z');
    mockedBybitRows = [
      {
        txID: 'BYBIT-NON-USDT',
        fromMemberId: '11223344',
        coin: 'USDC',
        amount: '20.0000',
        status: 2,
        createdTime: now.getTime() - 10 * 60_000,
      },
      {
        txID: 'BYBIT-BELOW-MIN',
        fromMemberId: '11223344',
        coin: 'USDT',
        amount: '0.5000',
        status: 2,
        createdTime: now.getTime() - 10 * 60_000,
      },
      {
        txID: 'BYBIT-OLD-26H',
        fromMemberId: '11223344',
        coin: 'USDT',
        amount: '45.6789',
        status: 2,
        createdTime: now.getTime() - 26 * 3_600_000,
      },
    ];

    const nonUsdtRes = await paymentsService.verifyBybitDeposit({
      userId: owner.id,
      senderBybitUid: '11223344',
      txId: 'BYBIT-NON-USDT',
      now,
    });
    expect(nonUsdtRes.outcome).toBe('EXCEPTION');
    expect(nonUsdtRes.deposit?.status).toBe(DepositStatus.EXCEPTION);
    expect(nonUsdtRes.deposit?.exceptionCode).toBe(DepositExceptionCode.NON_USDT_ASSET);
    expect(nonUsdtRes.deposit?.observedAmount).toBe('20.0000');
    expect(nonUsdtRes.deposit?.creditedAmount).toBe('0.0000');

    const belowMinRes = await paymentsService.verifyBybitDeposit({
      userId: owner.id,
      senderBybitUid: '11223344',
      txId: 'BYBIT-BELOW-MIN',
      now,
    });
    expect(belowMinRes.outcome).toBe('EXCEPTION');
    expect(belowMinRes.deposit?.status).toBe(DepositStatus.EXCEPTION);
    expect(belowMinRes.deposit?.exceptionCode).toBe(DepositExceptionCode.BELOW_MIN_DEPOSIT);
    expect(belowMinRes.deposit?.observedAmount).toBe('0.5000');
    expect(belowMinRes.deposit?.creditedAmount).toBe('0.0000');

    const expiredLookbackRes = await paymentsService.verifyBybitDeposit({
      userId: owner.id,
      senderBybitUid: '11223344',
      txId: 'BYBIT-OLD-26H',
      now,
    });
    expect(expiredLookbackRes.outcome).toBe('EXCEPTION');
    expect(expiredLookbackRes.deposit?.status).toBe(DepositStatus.EXCEPTION);
    expect(expiredLookbackRes.deposit?.exceptionCode).toBe(DepositExceptionCode.EXPIRED_LOOKBACK);
    expect(expiredLookbackRes.deposit?.observedAmount).toBe('45.6789');
    expect(expiredLookbackRes.deposit?.creditedAmount).toBe('0.0000');
    expect((await usersService.findById(owner.id)).walletBalance).toBe('0.0000');

    // NOT_FOUND does not create an orphan deposit
    const countBefore = await depositModel.countDocuments({
      userId: new Types.ObjectId(owner.id),
    });
    const notFoundRes = await paymentsService.verifyBybitDeposit({
      userId: owner.id,
      senderBybitUid: '11223344',
      txId: 'BYBIT-DOES-NOT-EXIST',
      now,
    });
    expect(notFoundRes.outcome).toBe('NOT_FOUND');
    expect(notFoundRes.deposit).toBeNull();
    expect(await depositModel.countDocuments({ userId: new Types.ObjectId(owner.id) })).toBe(
      countBefore,
    );

    // Ownership and method checks
    const ownerPending = await paymentsService.createDepositIntent({
      userId: owner.id,
      method: DepositMethod.BYBIT_PAY_RO,
      now,
    });
    await expect(
      paymentsService.verifyBybitDeposit({
        userId: otherUser.id,
        depositId: ownerPending.id,
        senderBybitUid: '11223344',
        txId: 'BYBIT-DOES-NOT-EXIST',
        now,
      }),
    ).rejects.toThrow(ForbiddenException);

    const binanceDeposit = await paymentsService.createDepositIntent({
      userId: owner.id,
      method: DepositMethod.BINANCE_PAY_RO,
      now,
    });
    await expect(
      paymentsService.verifyBybitDeposit({
        userId: owner.id,
        depositId: binanceDeposit.id,
        senderBybitUid: '11223344',
        txId: 'BYBIT-DOES-NOT-EXIST',
        now,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('verifies fromMemberId before status/providerMeta on status=1 and status=3 without leaking status/amount, and preserves real owner processing/rejected/credit flow', async () => {
    const { user: attacker } = await usersService.registerOrLoad({
      telegramId: '500109',
      username: 'bybit_precheck_attacker',
    });
    const { user: owner } = await usersService.registerOrLoad({
      telegramId: '500110',
      username: 'bybit_precheck_owner',
    });

    const now = new Date('2026-12-05T19:00:00Z');
    const procTxId = 'BYBIT-PRECHECK-PROC-1';
    const failTxId = 'BYBIT-PRECHECK-FAIL-3';
    mockedBybitRows = [
      {
        txID: procTxId,
        fromMemberId: 'BybitRealOwner88',
        coin: 'USDT',
        amount: '42.5000',
        status: 1,
        createdTime: now.getTime() - 60_000,
      },
      {
        txID: failTxId,
        fromMemberId: 'BybitRealOwner88',
        coin: 'USDT',
        amount: '18.7500',
        status: 3,
        createdTime: now.getTime() - 30_000,
      },
    ];

    const attackerProcDep = await paymentsService.createDepositIntent({
      userId: attacker.id,
      method: DepositMethod.BYBIT_PAY_RO,
      now,
    });
    const hijackProc = await paymentsService.verifyBybitDeposit({
      userId: attacker.id,
      depositId: attackerProcDep.id,
      senderBybitUid: 'ATTACKER-999',
      txId: procTxId,
      now,
    });
    expect(hijackProc.outcome).toBe('EXCEPTION');
    expect(hijackProc.deposit?.status).toBe(DepositStatus.EXCEPTION);
    expect(hijackProc.deposit?.exceptionCode).toBe(DepositExceptionCode.SENDER_MISMATCH);
    expect(hijackProc.deposit?.observedAmount).toBeNull();
    expect(hijackProc.message).toBe('Sender Bybit UID does not match this TxID');

    const attackerProcDetail = await paymentsService.findById(attackerProcDep.id);
    expect(attackerProcDetail.providerTxId).toBeNull();
    expect(attackerProcDetail.providerMeta?.bybitStatus).toBeUndefined();
    expect(attackerProcDetail.providerMeta?.rawAmount).toBeUndefined();
    expect(attackerProcDetail.providerMeta?.coin).toBeUndefined();

    const attackerFailDep = await paymentsService.createDepositIntent({
      userId: attacker.id,
      method: DepositMethod.BYBIT_PAY_RO,
      now,
    });
    const hijackFail = await paymentsService.verifyBybitDeposit({
      userId: attacker.id,
      depositId: attackerFailDep.id,
      senderBybitUid: 'ATTACKER-999',
      txId: failTxId,
      now,
    });
    expect(hijackFail.outcome).toBe('EXCEPTION');
    expect(hijackFail.deposit?.exceptionCode).toBe(DepositExceptionCode.SENDER_MISMATCH);
    expect(hijackFail.deposit?.observedAmount).toBeNull();
    expect(hijackFail.message).toBe('Sender Bybit UID does not match this TxID');
    const attackerFailDetail = await paymentsService.findById(attackerFailDep.id);
    expect(attackerFailDetail.providerTxId).toBeNull();
    expect(attackerFailDetail.providerMeta?.bybitStatus).toBeUndefined();
    expect(attackerFailDetail.providerMeta?.rawAmount).toBeUndefined();
    expect(attackerFailDetail.providerMeta?.coin).toBeUndefined();

    // Real owner (case-insensitive UID match) still gets PROCESSING / REJECTED and can settle once status=2
    const ownerProcDep = await paymentsService.createDepositIntent({
      userId: owner.id,
      method: DepositMethod.BYBIT_PAY_RO,
      now,
    });
    const ownerProc = await paymentsService.verifyBybitDeposit({
      userId: owner.id,
      depositId: ownerProcDep.id,
      senderBybitUid: 'bybitrealowner88',
      txId: procTxId,
      now,
    });
    expect(ownerProc.outcome).toBe('PROCESSING');
    expect(ownerProc.deposit?.status).toBe(DepositStatus.PENDING);

    const ownerFail = await paymentsService.verifyBybitDeposit({
      userId: owner.id,
      senderBybitUid: 'BYBITREALOWNER88',
      txId: failTxId,
      now,
    });
    expect(ownerFail.outcome).toBe('REJECTED');

    mockedBybitRows[0] = {
      ...mockedBybitRows[0]!,
      status: 2,
    };
    const settled = await paymentsService.verifyBybitDeposit({
      userId: owner.id,
      depositId: ownerProcDep.id,
      senderBybitUid: 'bybitrealowner88',
      txId: procTxId,
      now,
    });
    expect(settled.outcome).toBe('CREDITED');
    expect(settled.deposit?.creditedAmount).toBe('42.5000');
    expect((await usersService.findById(owner.id)).walletBalance).toBe('42.5000');
  });

  it('blocks customer revival of Finance-dismissed (MARK_EXPIRED) Bybit deposits, while Finance recheckDeposit succeeds under maintenanceMode and RESTRICTED user status', async () => {
    const seedActor = { staffId: 'fin-bybit-2', staffEmail: 'fin2@dsdukan.local' };
    const { user } = await usersService.registerOrLoad({
      telegramId: '500111',
      username: 'bybit_guards_and_dismiss',
    });

    const now = new Date('2026-12-05T20:00:00Z');
    const dismissedDep = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BYBIT_PAY_RO,
      now,
    });
    await paymentsService.reconcileDeposit(
      dismissedDep.id,
      { action: 'MARK_EXPIRED', note: 'Closed invalid Bybit intent' },
      seedActor,
    );

    mockedBybitRows = [
      {
        txID: 'BYBIT-DISMISSED-TX-1',
        fromMemberId: '33445566',
        coin: 'USDT',
        amount: '10.0000',
        status: 2,
        createdTime: now.getTime() - 10_000,
      },
    ];

    await expect(
      paymentsService.verifyBybitDeposit({
        userId: user.id,
        depositId: dismissedDep.id,
        senderBybitUid: '33445566',
        txId: 'BYBIT-DISMISSED-TX-1',
        now,
      }),
    ).rejects.toThrow(ConflictException);
    expect((await usersService.findById(user.id)).walletBalance).toBe('0.0000');

    // Also test status=1 recheckDeposit bypassing maintenanceMode and RESTRICTED user status
    const procDep = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BYBIT_PAY_RO,
      now,
    });
    const procTxId = 'BYBIT-GUARD-PROC-1';
    mockedBybitRows = [
      {
        txID: procTxId,
        fromMemberId: '33445566',
        coin: 'USDT',
        amount: '21.0000',
        status: 1,
        createdTime: Date.now() - 30_000,
      },
    ];
    const initialProc = await paymentsService.verifyBybitDeposit({
      userId: user.id,
      depositId: procDep.id,
      senderBybitUid: '33445566',
      txId: procTxId,
      now,
    });
    expect(initialProc.outcome).toBe('PROCESSING');

    try {
      await settingsService.updateSettings(
        { maintenanceMode: true, maintenanceMessage: 'Maintenance active' },
        seedActor,
      );

      // Customer verifyBybitDeposit blocked by maintenanceMode
      await expect(
        paymentsService.verifyBybitDeposit({
          userId: user.id,
          depositId: procDep.id,
          senderBybitUid: '33445566',
          txId: procTxId,
          now,
        }),
      ).rejects.toThrow(ServiceUnavailableException);

      // Customer verifyBybitDeposit blocked by RESTRICTED status
      await usersService.updateStatus(
        user.id,
        { status: UserStatus.RESTRICTED, restrictionReason: 'Manual review' },
        seedActor,
      );
      await expect(
        paymentsService.verifyBybitDeposit({
          userId: user.id,
          depositId: procDep.id,
          senderBybitUid: '33445566',
          txId: procTxId,
          now,
        }),
      ).rejects.toThrow(ForbiddenException);

      // Once transfer reaches status=2, Finance recheckDeposit succeeds despite maintenanceMode=true and RESTRICTED user
      mockedBybitRows = [
        {
          txID: procTxId,
          fromMemberId: '33445566',
          coin: 'USDT',
          amount: '21.0000',
          status: 2,
          createdTime: Date.now() - 30_000,
        },
      ];
      const rechecked = await paymentsService.recheckDeposit(procDep.id, seedActor);
      expect(rechecked.status).toBe(DepositStatus.VERIFIED_CREDITED);
      expect(rechecked.creditedAmount).toBe('21.0000');
      expect((await usersService.findById(user.id)).walletBalance).toBe('21.0000');
    } finally {
      await settingsService.updateSettings({ maintenanceMode: false }, seedActor);
      await usersService.updateStatus(user.id, { status: UserStatus.ACTIVE }, seedActor);
    }
  });
});
