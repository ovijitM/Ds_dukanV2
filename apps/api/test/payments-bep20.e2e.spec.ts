import {
  BSC_USDT_CONTRACT,
  DepositExceptionCode,
  DepositMethod,
  DepositStatus,
  ERC20_TRANSFER_TOPIC,
  UserStatus,
} from '@dsdukan/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Interface, parseUnits } from 'ethers';
import RedisMock from 'ioredis-mock';
import { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { REDIS_CLIENT } from '../src/common/redis/redis.module';
import { AdminAuditLog } from '../src/modules/audit/schemas/admin-audit-log.schema';
import { InMemoryNotificationTransport } from '../src/modules/notifications/notifications.service';
import { NOTIFICATION_TRANSPORT } from '../src/modules/notifications/notifications.types';
import { NotificationsWorker } from '../src/modules/notifications/notifications.worker';
import { BscRpcClient } from '../src/modules/payments/clients/bsc-rpc.client';
import {
  BullMqPaymentsQueueTransport,
  InMemoryPaymentsQueueTransport,
  PaymentsQueueService,
} from '../src/modules/payments/payments-queue.service';
import {
  MAX_BEP20_UNMINED_POLLS,
  PaymentsService,
} from '../src/modules/payments/payments.service';
import {
  BSC_RPC_CLIENT,
  BscTxReceipt,
  IBscRpcClient,
  PAYMENTS_QUEUE_TRANSPORT,
} from '../src/modules/payments/payments.types';
import { PaymentsWorker } from '../src/modules/payments/payments.worker';
import { Deposit } from '../src/modules/payments/schemas/deposit.schema';
import { SettingsService } from '../src/modules/settings/settings.service';
import { UsersService } from '../src/modules/users/users.service';
import { WalletTransaction } from '../src/modules/wallet/schemas/wallet-transaction.schema';
import { WorkerModule } from '../src/worker.module';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

const ERC20_IFACE = new Interface([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
]);

function encodeTransferLog(params: {
  contractAddress: string;
  from: string;
  to: string;
  rawValue: bigint;
  logIndex?: number;
}): { address: string; topics: string[]; data: string; logIndex: number } {
  const encoded = ERC20_IFACE.encodeEventLog('Transfer', [
    params.from,
    params.to,
    params.rawValue,
  ]);
  return {
    address: params.contractAddress,
    topics: [...encoded.topics],
    data: encoded.data,
    logIndex: params.logIndex ?? 0,
  };
}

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

function toHexBlock(blockNumber: number): string {
  return `0x${blockNumber.toString(16)}`;
}

describe('BscRpcClient & ethers v6 ABI Decoder (unit)', () => {
  const RECEIVING_ADDRESS = '0x1111111111111111111111111111111111111111';
  const SENDER_ADDRESS = '0x2222222222222222222222222222222222222222';
  const OTHER_ADDRESS = '0x3333333333333333333333333333333333333333';
  const BUSD_CONTRACT = '0xe9e7cea3dedca5984780bafc599bd69add087d56';
  const TX_HASH = `0x${'ab'.repeat(32)}`;

  it('fails over from primary (HTTP 503 / timeout) to comma-separated fallback URLs and throws if all fail', async () => {
    const calledUrls: string[] = [];
    const failoverFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calledUrls.push(url);
      const body = JSON.parse(String(init?.body ?? '{}')) as { id: number; method: string };

      if (url === 'https://primary.bsc.test') {
        return makeJsonResponse({ error: 'Service Unavailable' }, 503);
      }
      if (url === 'https://fallback1.bsc.test') {
        if (body.method === 'eth_getTransactionReceipt') {
          return makeJsonResponse({
            jsonrpc: '2.0',
            id: body.id,
            error: { code: -32005, message: 'limit exceeded' },
          });
        }
        throw new Error('Request timed out');
      }
      if (url === 'https://fallback2.bsc.test') {
        if (body.method === 'eth_blockNumber') {
          return makeJsonResponse({ jsonrpc: '2.0', id: body.id, result: '0x3f6' });
        }
        if (body.method === 'eth_getBlockByNumber') {
          return makeJsonResponse({
            jsonrpc: '2.0',
            id: body.id,
            result: { timestamp: '0x6751a100' },
          });
        }
        if (body.method === 'eth_getTransactionReceipt') {
          return makeJsonResponse({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              transactionHash: TX_HASH,
              blockNumber: '0x3e8',
              status: '0x1',
              from: SENDER_ADDRESS,
              to: BSC_USDT_CONTRACT,
              logs: [],
            },
          });
        }
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    const client = new BscRpcClient(
      makeConfigService({
        BSC_RPC_PRIMARY_URL: ' https://primary.bsc.test ',
        BSC_RPC_FALLBACK_URLS: ' https://fallback1.bsc.test , , https://fallback2.bsc.test , ',
      }),
      failoverFetch as unknown as typeof fetch,
    );

    const latestBlock = await client.getLatestBlockNumber();
    expect(latestBlock).toBe(1014);
    expect(calledUrls).toEqual([
      'https://primary.bsc.test',
      'https://fallback1.bsc.test',
      'https://fallback2.bsc.test',
    ]);

    const blockTsMs = await client.getBlockTimestampMs(1000);
    expect(blockTsMs).toBe(parseInt('0x6751a100', 16) * 1000);

    const receipt = await client.getTransactionReceipt(TX_HASH.toUpperCase().replace('0X', '0x'));
    expect(receipt).toMatchObject({
      transactionHash: TX_HASH,
      blockNumber: 1000,
      status: 1,
      from: SENDER_ADDRESS,
    });

    // Primary returning HTTP 200 { result: null } on eth_getBlockByNumber / eth_blockNumber fails over to fallback
    const nullResultFailoverFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? '{}')) as { id: number; method: string };
      if (url === 'https://primary.bsc.test') {
        return makeJsonResponse({ jsonrpc: '2.0', id: body.id, result: null });
      }
      if (url === 'https://fallback1.bsc.test') {
        if (body.method === 'eth_getBlockByNumber') {
          return makeJsonResponse({
            jsonrpc: '2.0',
            id: body.id,
            result: { timestamp: '0x6751a100' },
          });
        }
        return makeJsonResponse({ jsonrpc: '2.0', id: body.id, result: '0x400' });
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    const nullFailoverClient = new BscRpcClient(
      makeConfigService({
        BSC_RPC_PRIMARY_URL: 'https://primary.bsc.test',
        BSC_RPC_FALLBACK_URLS: 'https://fallback1.bsc.test',
      }),
      nullResultFailoverFetch as unknown as typeof fetch,
    );
    await expect(nullFailoverClient.getBlockTimestampMs(1000)).resolves.toBe(
      parseInt('0x6751a100', 16) * 1000,
    );
    await expect(nullFailoverClient.getLatestBlockNumber()).resolves.toBe(1024);
    expect(nullResultFailoverFetch).toHaveBeenCalledTimes(4);

    const allFailClient = new BscRpcClient(
      makeConfigService({
        BSC_RPC_PRIMARY_URL: 'https://primary.bsc.test',
        BSC_RPC_FALLBACK_URLS: 'https://fallback1.bsc.test',
      }),
      vi.fn(async () => makeJsonResponse({ message: 'Bad Gateway' }, 502)) as unknown as typeof fetch,
    );
    await expect(allFailClient.getLatestBlockNumber()).rejects.toThrow(ServiceUnavailableException);

    const emptyClient = new BscRpcClient(
      makeConfigService({
        BSC_RPC_PRIMARY_URL: '  ',
        BSC_RPC_FALLBACK_URLS: ' , ',
      }),
      vi.fn() as unknown as typeof fetch,
    );
    await expect(emptyClient.getLatestBlockNumber()).rejects.toThrow(ServiceUnavailableException);
  });

  it('decodes ABI-encoded Transfer logs via ethers v6, sums multi-log 18-decimal USDT with roundDownUsdt4, ignores other recipients, and flags non-USDT contracts', () => {
    const client = new BscRpcClient(makeConfigService({}), vi.fn() as unknown as typeof fetch);

    const usdtLog1 = encodeTransferLog({
      contractAddress: BSC_USDT_CONTRACT.toUpperCase().replace('0X', '0x'),
      from: SENDER_ADDRESS,
      to: RECEIVING_ADDRESS,
      rawValue: parseUnits('10.123456', 18),
      logIndex: 0,
    });
    const usdtLog2 = encodeTransferLog({
      contractAddress: BSC_USDT_CONTRACT,
      from: SENDER_ADDRESS,
      to: RECEIVING_ADDRESS,
      rawValue: parseUnits('4.87659', 18),
      logIndex: 1,
    });
    const otherRecipientLog = encodeTransferLog({
      contractAddress: BSC_USDT_CONTRACT,
      from: SENDER_ADDRESS,
      to: OTHER_ADDRESS,
      rawValue: parseUnits('50.0000', 18),
      logIndex: 2,
    });
    // ERC-721 Transfer has 4 topics and empty data — must be safely ignored
    const erc721Transfer = {
      address: '0x4444444444444444444444444444444444444444',
      topics: [
        ERC20_TRANSFER_TOPIC,
        `0x000000000000000000000000${SENDER_ADDRESS.slice(2)}`,
        `0x000000000000000000000000${RECEIVING_ADDRESS.slice(2)}`,
        `0x${'0'.repeat(63)}1`,
      ],
      data: '0x',
      logIndex: 3,
    };

    const receipt: BscTxReceipt = {
      transactionHash: TX_HASH,
      blockNumber: 1000,
      status: 1,
      from: SENDER_ADDRESS,
      to: BSC_USDT_CONTRACT,
      logs: [usdtLog1, usdtLog2, otherRecipientLog, erc721Transfer],
    };

    const decoded = client.decodeUsdtTransfersTo(receipt, RECEIVING_ADDRESS.toUpperCase().replace('0X', '0x'));
    expect(decoded).toEqual({
      usdtTotal: '15.0000',
      nonUsdtContracts: [],
      senderAddress: SENDER_ADDRESS,
    });

    // Non-USDT contract transfer to receivingAddress
    const busdLog = encodeTransferLog({
      contractAddress: BUSD_CONTRACT,
      from: SENDER_ADDRESS,
      to: RECEIVING_ADDRESS,
      rawValue: parseUnits('25.5', 18),
      logIndex: 0,
    });
    const nonUsdtDecoded = client.decodeUsdtTransfersTo(
      {
        transactionHash: TX_HASH,
        blockNumber: 1001,
        status: 1,
        from: SENDER_ADDRESS,
        to: BUSD_CONTRACT,
        logs: [busdLog],
      },
      RECEIVING_ADDRESS,
    );
    expect(nonUsdtDecoded).toEqual({
      usdtTotal: '0.0000',
      nonUsdtContracts: [BUSD_CONTRACT],
      senderAddress: SENDER_ADDRESS,
    });
  });
});

describe('PaymentsWorker & PaymentsQueueService (unit)', () => {
  it('clamps BINANCE_POLL_INTERVAL_MS to 15000..20000 and schedules single 15000ms delayed recheck when CONFIRMING', async () => {
    const transport = new InMemoryPaymentsQueueTransport();
    const queueService = new PaymentsQueueService(transport);

    const mockPaymentsService = {
      pollBinancePayDeposits: vi.fn().mockResolvedValue({
        expiredCount: 0,
        fetchedTransactions: 0,
        matchedCredited: 0,
        exceptionsRecorded: 0,
        ignoredCount: 0,
      }),
      verifyBep20Deposit: vi
        .fn()
        .mockResolvedValueOnce({
          outcome: 'CONFIRMING',
          deposit: null,
          confirmations: 14,
        })
        .mockResolvedValueOnce({
          outcome: 'CREDITED',
          deposit: null,
          confirmations: 15,
          newlyCredited: true,
        }),
    } as unknown as PaymentsService;

    const workerLow = new PaymentsWorker(
      makeConfigService({ NODE_ENV: 'test', BINANCE_POLL_INTERVAL_MS: '5000' }),
      mockPaymentsService,
      queueService,
    );
    expect(workerLow.getBinancePollIntervalMs()).toBe(15_000);

    const workerMid = new PaymentsWorker(
      makeConfigService({ NODE_ENV: 'test', BINANCE_POLL_INTERVAL_MS: '17500' }),
      mockPaymentsService,
      queueService,
    );
    expect(workerMid.getBinancePollIntervalMs()).toBe(17_500);

    const workerHigh = new PaymentsWorker(
      makeConfigService({ NODE_ENV: 'test', BINANCE_POLL_INTERVAL_MS: '60000' }),
      mockPaymentsService,
      queueService,
    );
    expect(workerHigh.getBinancePollIntervalMs()).toBe(20_000);

    await workerMid.processBinancePollJob();
    expect(mockPaymentsService.pollBinancePayDeposits).toHaveBeenCalledTimes(1);

    await workerMid.processBep20Job({ id: 'job-1', data: { depositId: 'dep-1' } });
    expect(transport.getJobs()).toHaveLength(1);
    expect(transport.getJobs()[0]).toMatchObject({ depositId: 'dep-1', delayMs: 15_000 });

    await workerMid.processBep20Job({ id: 'job-2', data: { depositId: 'dep-1' } });
    expect(transport.getJobs()).toHaveLength(1);

    const bullTransport = new BullMqPaymentsQueueTransport('redis://:secret@127.0.0.1:6379/2');
    await expect(bullTransport.close()).resolves.toBeUndefined();
  });
});

describe('PaymentsService BEP-20 Submission, Verification (>=15 Confs), Recheck & WorkerModule DI (e2e)', () => {
  const RECEIVING_ADDRESS = '0x9999999999999999999999999999999999999999';
  const SENDER_ADDRESS = '0x7777777777777777777777777777777777777777';
  const OTHER_ADDRESS = '0x8888888888888888888888888888888888888888';
  const BUSD_CONTRACT = '0xe9e7cea3dedca5984780bafc599bd69add087d56';
  const seedActor = { staffId: 'seed', staffEmail: 'seed@dsdukan.local' };

  let ctx: TestApiContext;
  let paymentsService: PaymentsService;
  let usersService: UsersService;
  let settingsService: SettingsService;
  let notificationTransport: InMemoryNotificationTransport;
  let paymentsQueueTransport: InMemoryPaymentsQueueTransport;
  let depositModel: Model<Deposit>;
  let walletTxModel: Model<WalletTransaction>;
  let auditModel: Model<AdminAuditLog>;

  interface MockRpcReceiptState {
    receipt: {
      transactionHash: string;
      blockNumber: string;
      status: string;
      from: string;
      to: string;
      logs: Array<{ address: string; topics: string[]; data: string; logIndex: number }>;
    } | null;
    latestBlock: number;
    blockTimestampsSec: Record<number, number>;
  }

  let rpcByTxHash: Map<string, MockRpcReceiptState>;

  beforeAll(async () => {
    ctx = await createTestApiApp({
      env: {
        BSC_RPC_PRIMARY_URL: 'https://bsc-primary.mock.local',
        BSC_RPC_FALLBACK_URLS: 'https://bsc-fallback.mock.local',
      },
    });
    paymentsService = ctx.app.get(PaymentsService);
    usersService = ctx.app.get(UsersService);
    settingsService = ctx.app.get(SettingsService);
    notificationTransport = ctx.app.get<InMemoryNotificationTransport>(NOTIFICATION_TRANSPORT);
    paymentsQueueTransport = ctx.app.get<InMemoryPaymentsQueueTransport>(PAYMENTS_QUEUE_TRANSPORT);
    depositModel = ctx.app.get<Model<Deposit>>(getModelToken(Deposit.name));
    walletTxModel = ctx.app.get<Model<WalletTransaction>>(getModelToken(WalletTransaction.name));
    auditModel = ctx.app.get<Model<AdminAuditLog>>(getModelToken(AdminAuditLog.name));
    await Promise.all([depositModel.syncIndexes(), walletTxModel.syncIndexes()]);

    expect(ctx.app.get<IBscRpcClient>(BSC_RPC_CLIENT)).toBeInstanceOf(BscRpcClient);
    expect(ctx.app.get(PaymentsQueueService)).toBeInstanceOf(PaymentsQueueService);

    await settingsService.updateSettings(
      {
        bep20ReceivingAddress: RECEIVING_ADDRESS,
        minDepositUsdt: '1.0000',
        depositLookbackHours: 24,
        maintenanceMode: false,
      },
      seedActor,
    );

    rpcByTxHash = new Map();
    let currentReceiptState: MockRpcReceiptState | undefined;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (
          url !== 'https://bsc-primary.mock.local' &&
          url !== 'https://bsc-fallback.mock.local'
        ) {
          throw new Error(`Unexpected external fetch URL in test: ${url}`);
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          id: number;
          method: string;
          params?: unknown[];
        };

        if (body.method === 'eth_getTransactionReceipt') {
          const hash = String(body.params?.[0] ?? '').toLowerCase();
          currentReceiptState = rpcByTxHash.get(hash);
          return makeJsonResponse({
            jsonrpc: '2.0',
            id: body.id,
            result: currentReceiptState?.receipt ?? null,
          });
        }
        if (body.method === 'eth_blockNumber') {
          const latestBlock = currentReceiptState?.latestBlock ?? 1000;
          return makeJsonResponse({
            jsonrpc: '2.0',
            id: body.id,
            result: toHexBlock(latestBlock),
          });
        }
        if (body.method === 'eth_getBlockByNumber') {
          const blockNum = parseInt(String(body.params?.[0] ?? '0x0'), 16);
          const tsSec =
            currentReceiptState?.blockTimestampsSec[blockNum] ??
            Math.floor(Date.now() / 1000);
          return makeJsonResponse({
            jsonrpc: '2.0',
            id: body.id,
            result: { timestamp: toHexBlock(tsSec) },
          });
        }
        throw new Error(`Unexpected JSON-RPC method: ${body.method}`);
      }),
    );
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await ctx?.close();
  });

  beforeEach(async () => {
    rpcByTxHash.clear();
    notificationTransport.clear();
    paymentsQueueTransport.clear();
    await settingsService.updateSettings(
      {
        bep20ReceivingAddress: RECEIVING_ADDRESS,
        minDepositUsdt: '1.0000',
        depositLookbackHours: 24,
        maintenanceMode: false,
      },
      seedActor,
    );
  });

  it('normalizes mixed-case txHash on submitBep20TxHash, transitions PENDING -> CONFIRMING, enqueues job, and blocks mixed-case replay across users', async () => {
    const { user: userA } = await usersService.registerOrLoad({
      telegramId: '600101',
      username: 'bep20_user_a',
    });
    const { user: userB } = await usersService.registerOrLoad({
      telegramId: '600102',
      username: 'bep20_user_b',
    });

    const depositA = await paymentsService.createDepositIntent({
      userId: userA.id,
      method: DepositMethod.BEP20_USDT,
    });
    const depositB = await paymentsService.createDepositIntent({
      userId: userB.id,
      method: DepositMethod.BEP20_USDT,
    });

    const mixedHash = `  0x${'AbCdEf01'.repeat(8)}  `;
    const lowerHash = `0x${'abcdef01'.repeat(8)}`;
    const mixedSender = `  ${SENDER_ADDRESS.slice(0, 2)}${SENDER_ADDRESS.slice(2).toUpperCase()}  `;

    // Non-owner rejected
    await expect(
      paymentsService.submitBep20TxHash({
        userId: userB.id,
        depositId: depositA.id,
        txHash: mixedHash,
        senderAddress: mixedSender,
      }),
    ).rejects.toThrow(ForbiddenException);

    // Invalid txHash rejected
    await expect(
      paymentsService.submitBep20TxHash({
        userId: userA.id,
        depositId: depositA.id,
        txHash: '0x1234',
        senderAddress: mixedSender,
      }),
    ).rejects.toThrow(BadRequestException);

    // Invalid senderAddress rejected
    await expect(
      paymentsService.submitBep20TxHash({
        userId: userA.id,
        depositId: depositA.id,
        txHash: mixedHash,
        senderAddress: 'not-an-evm-address',
      }),
    ).rejects.toThrow(BadRequestException);

    // Valid submission locks lowercased txHash & senderAccountId, sets CONFIRMING, enqueues job
    const submitted = await paymentsService.submitBep20TxHash({
      userId: userA.id,
      depositId: depositA.id,
      txHash: mixedHash,
      senderAddress: mixedSender,
    });
    expect(submitted.status).toBe(DepositStatus.CONFIRMING);
    expect(submitted.txHash).toBe(lowerHash);
    expect(submitted.senderAccountId).toBe(SENDER_ADDRESS);
    expect(paymentsQueueTransport.getJobs()).toHaveLength(1);
    expect(paymentsQueueTransport.getJobs()[0]).toMatchObject({
      depositId: depositA.id,
      delayMs: undefined,
    });

    // Idempotent retry by same user on CONFIRMING deposit re-enqueues verification job to recover dropped initial enqueue
    paymentsQueueTransport.clear();
    const retried = await paymentsService.submitBep20TxHash({
      userId: userA.id,
      depositId: depositA.id,
      txHash: mixedHash.toUpperCase().replace('0X', '0x'),
      senderAddress: SENDER_ADDRESS,
    });
    expect(retried.status).toBe(DepositStatus.CONFIRMING);
    expect(retried.txHash).toBe(lowerHash);
    expect(retried.senderAccountId).toBe(SENDER_ADDRESS);
    expect(paymentsQueueTransport.getJobs()).toHaveLength(1);
    expect(paymentsQueueTransport.getJobs()[0]).toMatchObject({
      depositId: depositA.id,
      delayMs: undefined,
    });

    // Retry with same txHash but different senderAddress is rejected
    await expect(
      paymentsService.submitBep20TxHash({
        userId: userA.id,
        depositId: depositA.id,
        txHash: lowerHash,
        senderAddress: OTHER_ADDRESS,
      }),
    ).rejects.toThrow(ConflictException);

    // Second user attempting the same txHash in uppercase/different casing is blocked (409 replay lock)
    const upperVariant = `0x${'ABCDEF01'.repeat(8)}`;
    let caught: unknown;
    try {
      await paymentsService.submitBep20TxHash({
        userId: userB.id,
        depositId: depositB.id,
        txHash: upperVariant,
        senderAddress: OTHER_ADDRESS,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConflictException);
    expect(((caught as ConflictException).getResponse() as { code?: string }).code).toBe(
      'ALREADY_CLAIMED',
    );
    expect((await paymentsService.findById(depositB.id)).status).toBe(DepositStatus.PENDING);

    // Restricted user & maintenance mode block customer submitBep20TxHash
    await usersService.updateStatus(
      userB.id,
      { status: UserStatus.RESTRICTED, restrictionReason: 'Hold' },
      seedActor,
    );
    await expect(
      paymentsService.submitBep20TxHash({
        userId: userB.id,
        depositId: depositB.id,
        txHash: `0x${'11223344'.repeat(8)}`,
        senderAddress: OTHER_ADDRESS,
      }),
    ).rejects.toThrow(ForbiddenException);

    await usersService.updateStatus(userB.id, { status: UserStatus.ACTIVE }, seedActor);
    await settingsService.updateSettings({ maintenanceMode: true }, seedActor);
    await expect(
      paymentsService.submitBep20TxHash({
        userId: userB.id,
        depositId: depositB.id,
        txHash: `0x${'11223344'.repeat(8)}`,
        senderAddress: OTHER_ADDRESS,
      }),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('stays CONFIRMING at 14 confirmations with delayed recheck and credits exact arrived USDT at 15 confirmations (including send-first < createdAt, even during maintenance/restriction)', async () => {
    const { user } = await usersService.registerOrLoad({
      telegramId: '600103',
      username: 'bep20_confirm_flow',
    });

    const intentTime = new Date('2026-12-05T14:00:00Z');
    const deposit = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BEP20_USDT,
      now: intentTime,
    });

    const txHash = `0x${'22334455'.repeat(8)}`;
    await paymentsService.submitBep20TxHash({
      userId: user.id,
      depositId: deposit.id,
      txHash,
      senderAddress: SENDER_ADDRESS,
    });
    paymentsQueueTransport.clear();

    // Send-first block timestamp: 3 hours before intent creation (well within 24h)
    const blockTimeSec = Math.floor((intentTime.getTime() - 3 * 3_600_000) / 1000);
    const rpcState: MockRpcReceiptState = {
      latestBlock: 1013, // 1013 - 1000 + 1 = 14 confirmations (< 15)
      blockTimestampsSec: { 1000: blockTimeSec },
      receipt: {
        transactionHash: txHash,
        blockNumber: toHexBlock(1000),
        status: '0x1',
        from: SENDER_ADDRESS,
        to: BSC_USDT_CONTRACT,
        logs: [
          encodeTransferLog({
            contractAddress: BSC_USDT_CONTRACT,
            from: SENDER_ADDRESS,
            to: RECEIVING_ADDRESS,
            rawValue: parseUnits('10.123456', 18),
            logIndex: 0,
          }),
          encodeTransferLog({
            contractAddress: BSC_USDT_CONTRACT,
            from: SENDER_ADDRESS,
            to: RECEIVING_ADDRESS,
            rawValue: parseUnits('4.87659', 18),
            logIndex: 1,
          }),
          encodeTransferLog({
            contractAddress: BSC_USDT_CONTRACT,
            from: SENDER_ADDRESS,
            to: OTHER_ADDRESS,
            rawValue: parseUnits('100.0', 18),
            logIndex: 2,
          }),
        ],
      },
    };
    rpcByTxHash.set(txHash, rpcState);

    // Toggle maintenanceMode=true and restrict user AFTER submission — worker verification must still settle CONFIRMING deposit!
    await settingsService.updateSettings({ maintenanceMode: true }, seedActor);
    await usersService.updateStatus(
      user.id,
      { status: UserStatus.RESTRICTED, restrictionReason: 'Post-submit check' },
      seedActor,
    );

    // 14 confirmations -> stays CONFIRMING, updates blockNumber=1000, confirmations=14, schedules 15000ms delayed recheck
    const at14 = await paymentsService.verifyBep20Deposit(deposit.id, intentTime);
    expect(at14.outcome).toBe('CONFIRMING');
    expect(at14.confirmations).toBe(14);
    expect(at14.deposit?.status).toBe(DepositStatus.CONFIRMING);
    expect(at14.deposit?.blockNumber).toBe(1000);
    expect(at14.deposit?.confirmations).toBe(14);
    expect((await usersService.findById(user.id)).walletBalance).toBe('0.0000');
    expect(paymentsQueueTransport.getJobs()).toHaveLength(1);
    expect(paymentsQueueTransport.getJobs()[0]).toMatchObject({
      depositId: deposit.id,
      delayMs: 15_000,
    });

    // Also verify running through PaymentsWorker produces exactly ONE delayed recheck (no double enqueue)
    paymentsQueueTransport.clear();
    const paymentsWorker = new PaymentsWorker(
      makeConfigService({ NODE_ENV: 'test' }),
      paymentsService,
      ctx.app.get(PaymentsQueueService),
    );
    const workerAt14 = await paymentsWorker.processBep20Job({
      id: 'w-job-14',
      data: { depositId: deposit.id },
    });
    expect(workerAt14.outcome).toBe('CONFIRMING');
    expect(paymentsQueueTransport.getJobs()).toHaveLength(1);
    expect(paymentsQueueTransport.getJobs()[0]).toMatchObject({
      depositId: deposit.id,
      delayMs: 15_000,
    });

    // Advance to latestBlock = 1014 -> 1014 - 1000 + 1 = 15 confirmations -> VERIFIED_CREDITED
    rpcState.latestBlock = 1014;
    paymentsQueueTransport.clear();

    const at15 = await paymentsService.verifyBep20Deposit(deposit.id, intentTime);
    expect(at15.outcome).toBe('CREDITED');
    expect(at15.newlyCredited).toBe(true);
    expect(at15.confirmations).toBe(15);
    expect(at15.balanceAfter).toBe('15.0000');
    expect(at15.deposit?.status).toBe(DepositStatus.VERIFIED_CREDITED);
    expect(at15.deposit?.creditedAmount).toBe('15.0000');
    expect(at15.deposit?.observedAmount).toBe('15.0000');
    expect(at15.deposit?.blockNumber).toBe(1000);
    expect(at15.deposit?.confirmations).toBe(15);
    expect(at15.deposit?.tokenContract).toBe(BSC_USDT_CONTRACT);
    expect(at15.deposit?.senderAccountId).toBe(SENDER_ADDRESS);
    expect((await usersService.findById(user.id)).walletBalance).toBe('15.0000');

    const notifJobs = notificationTransport.getJobs();
    expect(notifJobs).toHaveLength(1);
    expect(notifJobs[0]!.chatId).toBe('600103');
    expect(notifJobs[0]!.html).toContain('15.0000 USDT');
    expect(notifJobs[0]!.html).toContain(txHash);
    expect(paymentsQueueTransport.getJobs()).toHaveLength(0);

    // Idempotent repeat does not double credit
    const repeat = await paymentsService.verifyBep20Deposit(deposit.id, intentTime);
    expect(repeat.outcome).toBe('CREDITED');
    expect(repeat.newlyCredited).toBe(false);
    expect((await usersService.findById(user.id)).walletBalance).toBe('15.0000');
    expect(notificationTransport.getJobs()).toHaveLength(1);
  });

  it('keeps CONFIRMING with 0 confirmations on unmined receipt (null) or lagging RPC latestBlock < receiptBlock, and respects BSC_MIN_CONFIRMATIONS env override', async () => {
    const { user } = await usersService.registerOrLoad({
      telegramId: '600105',
      username: 'bep20_pending_lag',
    });

    const now = new Date('2026-12-05T19:00:00Z');
    const deposit = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BEP20_USDT,
      now,
    });
    const txHash = `0x${'778899aa'.repeat(8)}`;
    await paymentsService.submitBep20TxHash({
      userId: user.id,
      depositId: deposit.id,
      txHash,
      senderAddress: SENDER_ADDRESS,
    });
    paymentsQueueTransport.clear();

    // Unmined mempool (receipt === null)
    rpcByTxHash.set(txHash, {
      latestBlock: 5000,
      blockTimestampsSec: {},
      receipt: null,
    });
    const mempoolRes = await paymentsService.verifyBep20Deposit(deposit.id, now);
    expect(mempoolRes.outcome).toBe('CONFIRMING');
    expect(mempoolRes.confirmations).toBe(0);
    expect(mempoolRes.deposit?.status).toBe(DepositStatus.CONFIRMING);
    expect(paymentsQueueTransport.getJobs()).toHaveLength(1);
    expect(paymentsQueueTransport.getJobs()[0]).toMatchObject({
      depositId: deposit.id,
      delayMs: 15_000,
    });

    // Lagging RPC node where latestBlock < receiptBlock -> 0 confirmations
    paymentsQueueTransport.clear();
    const recentTsSec = Math.floor((now.getTime() - 60_000) / 1000);
    rpcByTxHash.set(txHash, {
      latestBlock: 4999,
      blockTimestampsSec: { 5000: recentTsSec },
      receipt: {
        transactionHash: txHash,
        blockNumber: toHexBlock(5000),
        status: '0x1',
        from: SENDER_ADDRESS,
        to: BSC_USDT_CONTRACT,
        logs: [
          encodeTransferLog({
            contractAddress: BSC_USDT_CONTRACT,
            from: SENDER_ADDRESS,
            to: RECEIVING_ADDRESS,
            rawValue: parseUnits('5', 18),
          }),
        ],
      },
    });
    const laggingRes = await paymentsService.verifyBep20Deposit(deposit.id, now);
    expect(laggingRes.outcome).toBe('CONFIRMING');
    expect(laggingRes.confirmations).toBe(0);
    expect(laggingRes.deposit?.blockNumber).toBe(5000);
    expect(paymentsQueueTransport.getJobs()).toHaveLength(1);

    // Override BSC_MIN_CONFIRMATIONS=16 -> 15 confs stays CONFIRMING, 16 confs credits
    const prevMinConf = process.env.BSC_MIN_CONFIRMATIONS;
    process.env.BSC_MIN_CONFIRMATIONS = '16';
    try {
      const state = rpcByTxHash.get(txHash)!;
      state.latestBlock = 5014; // 15 confs (< 16)
      const at15 = await paymentsService.verifyBep20Deposit(deposit.id, now);
      expect(at15.outcome).toBe('CONFIRMING');
      expect(at15.confirmations).toBe(15);

      state.latestBlock = 5015; // 16 confs (>= 16)
      const at16 = await paymentsService.verifyBep20Deposit(deposit.id, now);
      expect(at16.outcome).toBe('CREDITED');
      expect(at16.confirmations).toBe(16);
      expect(at16.deposit?.creditedAmount).toBe('5.0000');
    } finally {
      if (prevMinConf === undefined) {
        delete process.env.BSC_MIN_CONFIRMATIONS;
      } else {
        process.env.BSC_MIN_CONFIRMATIONS = prevMinConf;
      }
    }
  });

  it('records EXCEPTION for reverted tx (OTHER), no-transfer tx (OTHER), wrong contract (NON_USDT_ASSET), sub-min (BELOW_MIN_DEPOSIT), and >24h block timestamp (EXPIRED_LOOKBACK), and supports Finance recheckDeposit', async () => {
    const { user } = await usersService.registerOrLoad({
      telegramId: '600104',
      username: 'bep20_exceptions',
    });

    const now = new Date('2026-12-05T18:00:00Z');
    const recentBlockSec = Math.floor((now.getTime() - 30 * 60_000) / 1000);
    const oldBlockSec = Math.floor((now.getTime() - 25 * 3_600_000) / 1000);

    const createAndSubmit = async (hashSeed: string): Promise<{ id: string; txHash: string }> => {
      const dep = await paymentsService.createDepositIntent({
        userId: user.id,
        method: DepositMethod.BEP20_USDT,
        now,
      });
      const txHash = `0x${hashSeed.repeat(8)}`;
      await paymentsService.submitBep20TxHash({
        userId: user.id,
        depositId: dep.id,
        txHash,
        senderAddress: SENDER_ADDRESS,
      });
      return { id: dep.id, txHash };
    };

    // 1. Reverted tx (status: 0) -> EXCEPTION (OTHER)
    const rev = await createAndSubmit('aaaa1111');
    rpcByTxHash.set(rev.txHash, {
      latestBlock: 2020,
      blockTimestampsSec: { 2000: recentBlockSec },
      receipt: {
        transactionHash: rev.txHash,
        blockNumber: toHexBlock(2000),
        status: '0x0',
        from: SENDER_ADDRESS,
        to: BSC_USDT_CONTRACT,
        logs: [],
      },
    });
    const revRes = await paymentsService.verifyBep20Deposit(rev.id, now);
    expect(revRes.outcome).toBe('EXCEPTION');
    expect(revRes.deposit?.status).toBe(DepositStatus.EXCEPTION);
    expect(revRes.deposit?.exceptionCode).toBe(DepositExceptionCode.OTHER);
    expect(revRes.deposit?.exceptionReason).toMatch(/revert/i);
    expect(revRes.deposit?.creditedAmount).toBe('0.0000');

    // 2. Confirmed tx with no transfers to receivingAddress -> EXCEPTION (OTHER)
    const noTransfer = await createAndSubmit('bbbb2222');
    rpcByTxHash.set(noTransfer.txHash, {
      latestBlock: 2020,
      blockTimestampsSec: { 2000: recentBlockSec },
      receipt: {
        transactionHash: noTransfer.txHash,
        blockNumber: toHexBlock(2000),
        status: '0x1',
        from: SENDER_ADDRESS,
        to: BSC_USDT_CONTRACT,
        logs: [
          encodeTransferLog({
            contractAddress: BSC_USDT_CONTRACT,
            from: SENDER_ADDRESS,
            to: OTHER_ADDRESS,
            rawValue: parseUnits('50', 18),
          }),
        ],
      },
    });
    const noTransferRes = await paymentsService.verifyBep20Deposit(noTransfer.id, now);
    expect(noTransferRes.outcome).toBe('EXCEPTION');
    expect(noTransferRes.deposit?.exceptionCode).toBe(DepositExceptionCode.OTHER);
    expect(noTransferRes.deposit?.exceptionReason).toContain(
      'No BEP-20 transfer to receiving address found in transaction',
    );

    // 3. Wrong token contract -> EXCEPTION (NON_USDT_ASSET) storing tokenContract
    const wrongToken = await createAndSubmit('cccc3333');
    rpcByTxHash.set(wrongToken.txHash, {
      latestBlock: 2020,
      blockTimestampsSec: { 2000: recentBlockSec },
      receipt: {
        transactionHash: wrongToken.txHash,
        blockNumber: toHexBlock(2000),
        status: '0x1',
        from: SENDER_ADDRESS,
        to: BUSD_CONTRACT,
        logs: [
          encodeTransferLog({
            contractAddress: BUSD_CONTRACT,
            from: SENDER_ADDRESS,
            to: RECEIVING_ADDRESS,
            rawValue: parseUnits('25', 18),
          }),
        ],
      },
    });
    const wrongTokenRes = await paymentsService.verifyBep20Deposit(wrongToken.id, now);
    expect(wrongTokenRes.outcome).toBe('EXCEPTION');
    expect(wrongTokenRes.deposit?.exceptionCode).toBe(DepositExceptionCode.NON_USDT_ASSET);
    expect(wrongTokenRes.deposit?.tokenContract).toBe(BUSD_CONTRACT);
    expect(wrongTokenRes.deposit?.creditedAmount).toBe('0.0000');

    // 4. Below minimum deposit -> EXCEPTION (BELOW_MIN_DEPOSIT) storing observedAmount
    const subMin = await createAndSubmit('dddd4444');
    rpcByTxHash.set(subMin.txHash, {
      latestBlock: 2020,
      blockTimestampsSec: { 2000: recentBlockSec },
      receipt: {
        transactionHash: subMin.txHash,
        blockNumber: toHexBlock(2000),
        status: '0x1',
        from: SENDER_ADDRESS,
        to: BSC_USDT_CONTRACT,
        logs: [
          encodeTransferLog({
            contractAddress: BSC_USDT_CONTRACT,
            from: SENDER_ADDRESS,
            to: RECEIVING_ADDRESS,
            rawValue: parseUnits('0.49999', 18),
          }),
        ],
      },
    });
    const subMinRes = await paymentsService.verifyBep20Deposit(subMin.id, now);
    expect(subMinRes.outcome).toBe('EXCEPTION');
    expect(subMinRes.deposit?.exceptionCode).toBe(DepositExceptionCode.BELOW_MIN_DEPOSIT);
    expect(subMinRes.deposit?.observedAmount).toBe('0.4999');
    expect(subMinRes.deposit?.creditedAmount).toBe('0.0000');

    // 5. Block timestamp > 24h -> EXCEPTION (EXPIRED_LOOKBACK) storing observedAmount
    const expiredBlock = await createAndSubmit('eeee5555');
    rpcByTxHash.set(expiredBlock.txHash, {
      latestBlock: 2020,
      blockTimestampsSec: { 2000: oldBlockSec },
      receipt: {
        transactionHash: expiredBlock.txHash,
        blockNumber: toHexBlock(2000),
        status: '0x1',
        from: SENDER_ADDRESS,
        to: BSC_USDT_CONTRACT,
        logs: [
          encodeTransferLog({
            contractAddress: BSC_USDT_CONTRACT,
            from: SENDER_ADDRESS,
            to: RECEIVING_ADDRESS,
            rawValue: parseUnits('35.67891', 18),
          }),
        ],
      },
    });
    const expiredRes = await paymentsService.verifyBep20Deposit(expiredBlock.id, now);
    expect(expiredRes.outcome).toBe('EXCEPTION');
    expect(expiredRes.deposit?.exceptionCode).toBe(DepositExceptionCode.EXPIRED_LOOKBACK);
    expect(expiredRes.deposit?.observedAmount).toBe('35.6789');
    expect(expiredRes.deposit?.creditedAmount).toBe('0.0000');
    expect((await usersService.findById(user.id)).walletBalance).toBe('0.0000');

    // 6. Finance recheckDeposit on CONFIRMING BEP-20 deposit settles once >= 15 confs and logs audit
    const recheckDep = await createAndSubmit('ffff6666');
    const currentTsSec = Math.floor(Date.now() / 1000) - 120;
    const recheckState: MockRpcReceiptState = {
      latestBlock: 3010, // 11 confs
      blockTimestampsSec: { 3000: currentTsSec },
      receipt: {
        transactionHash: recheckDep.txHash,
        blockNumber: toHexBlock(3000),
        status: '0x1',
        from: SENDER_ADDRESS,
        to: BSC_USDT_CONTRACT,
        logs: [
          encodeTransferLog({
            contractAddress: BSC_USDT_CONTRACT,
            from: SENDER_ADDRESS,
            to: RECEIVING_ADDRESS,
            rawValue: parseUnits('12.5', 18),
          }),
        ],
      },
    };
    rpcByTxHash.set(recheckDep.txHash, recheckState);

    const stillConfirming = await paymentsService.recheckDeposit(recheckDep.id, {
      staffId: 'fin-bep20',
      staffEmail: 'fin@dsdukan.local',
    });
    expect(stillConfirming.status).toBe(DepositStatus.CONFIRMING);
    expect(stillConfirming.confirmations).toBe(11);

    recheckState.latestBlock = 3014; // 15 confs
    const settled = await paymentsService.recheckDeposit(recheckDep.id, {
      staffId: 'fin-bep20',
      staffEmail: 'fin@dsdukan.local',
    });
    expect(settled.status).toBe(DepositStatus.VERIFIED_CREDITED);
    expect(settled.creditedAmount).toBe('12.5000');
    expect(settled.confirmations).toBe(15);
    expect((await usersService.findById(user.id)).walletBalance).toBe('12.5000');

    const recheckAudit = await auditModel
      .find({
        module: 'payments',
        action: 'DEPOSIT_RECHECKED',
        targetId: recheckDep.id,
      })
      .exec();
    expect(recheckAudit).toHaveLength(2);
  });

  it('caps unmined BEP-20 rechecks at MAX_BEP20_UNMINED_POLLS, stops worker rescheduling, and clears exceptionCode/exceptionReason on recheck recovery', async () => {
    const { user } = await usersService.registerOrLoad({
      telegramId: '600106',
      username: 'bep20_cap_and_clear',
    });

    const now = new Date('2026-12-05T20:00:00Z');
    const unminedDep = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BEP20_USDT,
      now,
    });
    const unminedHash = `0x${'12345678'.repeat(8)}`;
    await paymentsService.submitBep20TxHash({
      userId: user.id,
      depositId: unminedDep.id,
      txHash: unminedHash,
      senderAddress: SENDER_ADDRESS,
    });

    // Seed near cap (MAX_BEP20_UNMINED_POLLS - 2) -> next poll stays CONFIRMING, then hitting cap transitions to EXCEPTION (OTHER)
    await depositModel.updateOne(
      { _id: unminedDep.id },
      { $set: { providerMeta: { bep20UnminedPolls: MAX_BEP20_UNMINED_POLLS - 2 } } },
    );
    rpcByTxHash.set(unminedHash, {
      latestBlock: 6000,
      blockTimestampsSec: {},
      receipt: null,
    });

    paymentsQueueTransport.clear();
    const paymentsWorker = new PaymentsWorker(
      makeConfigService({ NODE_ENV: 'test' }),
      paymentsService,
      ctx.app.get(PaymentsQueueService),
    );

    const beforeCap = await paymentsWorker.processBep20Job({
      id: 'cap-before',
      data: { depositId: unminedDep.id },
    });
    expect(beforeCap.outcome).toBe('CONFIRMING');
    expect((await paymentsService.findById(unminedDep.id)).providerMeta?.bep20UnminedPolls).toBe(
      MAX_BEP20_UNMINED_POLLS - 1,
    );
    expect(paymentsQueueTransport.getJobs()).toHaveLength(1);

    // Poll reaching MAX_BEP20_UNMINED_POLLS records EXCEPTION (OTHER) and stops PaymentsWorker rescheduling
    paymentsQueueTransport.clear();
    const atCap = await paymentsWorker.processBep20Job({
      id: 'cap-hit',
      data: { depositId: unminedDep.id },
    });
    expect(atCap.outcome).toBe('EXCEPTION');
    expect(atCap.deposit?.status).toBe(DepositStatus.EXCEPTION);
    expect(atCap.deposit?.exceptionCode).toBe(DepositExceptionCode.OTHER);
    expect(atCap.deposit?.exceptionReason).toContain(
      'Transaction was not mined on BSC within the verification window',
    );
    expect(paymentsQueueTransport.getJobs()).toHaveLength(0);

    // Manual Finance recheckDeposit resets unmined poll counter:
    // Case A: still unmined -> clears exceptionCode/exceptionReason back to CONFIRMING with fresh poll count = 1
    paymentsQueueTransport.clear();
    const recheckedUnmined = await paymentsService.recheckDeposit(unminedDep.id, {
      staffId: 'fin-bep20',
      staffEmail: 'fin@dsdukan.local',
    });
    expect(recheckedUnmined.status).toBe(DepositStatus.CONFIRMING);
    expect(recheckedUnmined.exceptionCode).toBeNull();
    expect(recheckedUnmined.exceptionReason).toBeNull();
    expect(recheckedUnmined.observedAmount).toBeNull();
    expect(recheckedUnmined.providerMeta?.bep20UnminedPolls).toBe(1);
    expect(paymentsQueueTransport.getJobs()).toHaveLength(1);

    // Case B: EXCEPTION (BELOW_MIN_DEPOSIT) -> recheck after lowering minDepositUsdt transitions to VERIFIED_CREDITED and clears exceptionCode/Reason
    const belowMinDep = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BEP20_USDT,
      now,
    });
    const belowMinHash = `0x${'87654321'.repeat(8)}`;
    await paymentsService.submitBep20TxHash({
      userId: user.id,
      depositId: belowMinDep.id,
      txHash: belowMinHash,
      senderAddress: SENDER_ADDRESS,
    });
    const recentTsSec = Math.floor(Date.now() / 1000) - 60;
    const minState: MockRpcReceiptState = {
      latestBlock: 6020,
      blockTimestampsSec: { 6000: recentTsSec },
      receipt: {
        transactionHash: belowMinHash,
        blockNumber: toHexBlock(6000),
        status: '0x1',
        from: SENDER_ADDRESS,
        to: BSC_USDT_CONTRACT,
        logs: [
          encodeTransferLog({
            contractAddress: BSC_USDT_CONTRACT,
            from: SENDER_ADDRESS,
            to: RECEIVING_ADDRESS,
            rawValue: parseUnits('0.6', 18),
          }),
        ],
      },
    };
    rpcByTxHash.set(belowMinHash, minState);

    const excRes = await paymentsService.verifyBep20Deposit(belowMinDep.id);
    expect(excRes.outcome).toBe('EXCEPTION');
    expect(excRes.deposit?.exceptionCode).toBe(DepositExceptionCode.BELOW_MIN_DEPOSIT);

    await settingsService.updateSettings({ minDepositUsdt: '0.5000' }, seedActor);
    const recovered = await paymentsService.recheckDeposit(belowMinDep.id, {
      staffId: 'fin-bep20',
      staffEmail: 'fin@dsdukan.local',
    });
    expect(recovered.status).toBe(DepositStatus.VERIFIED_CREDITED);
    expect(recovered.creditedAmount).toBe('0.6000');
    expect(recovered.exceptionCode).toBeNull();
    expect(recovered.exceptionReason).toBeNull();
    expect(recovered.providerMeta?.previousExceptionCode).toBe(
      DepositExceptionCode.BELOW_MIN_DEPOSIT,
    );
    expect((await usersService.findById(user.id)).walletBalance).toBe('0.6000');
  });

  it('pins in-flight verification to deposit.receivingAddress across settings rotation and rejects empty/malformed receivingAddress with 503', async () => {
    const { user } = await usersService.registerOrLoad({
      telegramId: '600107',
      username: 'bep20_addr_pin',
    });

    const now = new Date('2026-12-05T21:00:00Z');
    const pinnedDeposit = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BEP20_USDT,
      now,
    });
    expect(pinnedDeposit.receivingAddress).toBe(RECEIVING_ADDRESS);

    const txHash = `0x${'abcdef99'.repeat(8)}`;
    await paymentsService.submitBep20TxHash({
      userId: user.id,
      depositId: pinnedDeposit.id,
      txHash,
      senderAddress: SENDER_ADDRESS,
    });

    // Admin rotates settings.bep20ReceivingAddress AFTER deposit creation
    const rotatedAddress = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    await settingsService.updateSettings({ bep20ReceivingAddress: rotatedAddress }, seedActor);

    const recentTsSec = Math.floor((now.getTime() - 60_000) / 1000);
    rpcByTxHash.set(txHash, {
      latestBlock: 7020,
      blockTimestampsSec: { 7000: recentTsSec },
      receipt: {
        transactionHash: txHash,
        blockNumber: toHexBlock(7000),
        status: '0x1',
        from: SENDER_ADDRESS,
        to: BSC_USDT_CONTRACT,
        logs: [
          encodeTransferLog({
            contractAddress: BSC_USDT_CONTRACT,
            from: SENDER_ADDRESS,
            to: RECEIVING_ADDRESS,
            rawValue: parseUnits('11.25', 18),
          }),
        ],
      },
    });

    const verified = await paymentsService.verifyBep20Deposit(pinnedDeposit.id, now);
    expect(verified.outcome).toBe('CREDITED');
    expect(verified.deposit?.receivingAddress).toBe(RECEIVING_ADDRESS);
    expect(verified.deposit?.creditedAmount).toBe('11.2500');
    expect((await usersService.findById(user.id)).walletBalance).toBe('11.2500');

    // Empty or malformed receivingAddress on deposit & settings throws 503 ServiceUnavailableException (never records false EXCEPTION)
    await settingsService.updateSettings({ bep20ReceivingAddress: 'not-a-valid-address' }, seedActor);
    const badAddrDeposit = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BEP20_USDT,
      now,
    });
    const badAddrHash = `0x${'99fedcba'.repeat(8)}`;
    await paymentsService.submitBep20TxHash({
      userId: user.id,
      depositId: badAddrDeposit.id,
      txHash: badAddrHash,
      senderAddress: SENDER_ADDRESS,
    });

    await expect(paymentsService.verifyBep20Deposit(badAddrDeposit.id, now)).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect((await paymentsService.findById(badAddrDeposit.id)).status).toBe(
      DepositStatus.CONFIRMING,
    );
  });

  it('rejects hijack attempt with SENDER_MISMATCH before 15 confirmations, releases unique txHash lock so real owner can claim, accepts contract/relayer receipt.from match, and settles legacy CONFIRMING deposit without senderAccountId', async () => {
    const { user: attacker } = await usersService.registerOrLoad({
      telegramId: '600108',
      username: 'bep20_attacker',
    });
    const { user: owner } = await usersService.registerOrLoad({
      telegramId: '600109',
      username: 'bep20_owner',
    });

    const now = new Date('2026-12-05T22:00:00Z');
    const recentTsSec = Math.floor((now.getTime() - 60_000) / 1000);
    const hijackHash = `0x${'deafbeef'.repeat(8)}`;

    // 1. Attacker submits owner's txHash with wrong senderAddress while tx has only 3 confirmations
    const attackerDep = await paymentsService.createDepositIntent({
      userId: attacker.id,
      method: DepositMethod.BEP20_USDT,
      now,
    });
    await paymentsService.submitBep20TxHash({
      userId: attacker.id,
      depositId: attackerDep.id,
      txHash: hijackHash,
      senderAddress: OTHER_ADDRESS,
    });

    const hijackRpcState: MockRpcReceiptState = {
      latestBlock: 8002, // 8002 - 8000 + 1 = 3 confirmations (< 15)
      blockTimestampsSec: { 8000: recentTsSec },
      receipt: {
        transactionHash: hijackHash,
        blockNumber: toHexBlock(8000),
        status: '0x1',
        from: SENDER_ADDRESS,
        to: BSC_USDT_CONTRACT,
        logs: [
          encodeTransferLog({
            contractAddress: BSC_USDT_CONTRACT,
            from: SENDER_ADDRESS,
            to: RECEIVING_ADDRESS,
            rawValue: parseUnits('42.5', 18),
          }),
        ],
      },
    };
    rpcByTxHash.set(hijackHash, hijackRpcState);

    const mismatchRes = await paymentsService.verifyBep20Deposit(attackerDep.id, now);
    expect(mismatchRes.outcome).toBe('EXCEPTION');
    expect(mismatchRes.deposit?.status).toBe(DepositStatus.EXCEPTION);
    expect(mismatchRes.deposit?.exceptionCode).toBe(DepositExceptionCode.SENDER_MISMATCH);
    expect(mismatchRes.deposit?.txHash).toBeNull();
    expect(mismatchRes.deposit?.creditedAmount).toBe('0.0000');
    expect(mismatchRes.deposit?.senderAccountId).toBe(OTHER_ADDRESS);
    expect((await usersService.findById(attacker.id)).walletBalance).toBe('0.0000');

    const attackerDetail = await paymentsService.findById(attackerDep.id);
    expect(attackerDetail.txHash).toBeNull();
    expect(attackerDetail.providerMeta?.attemptedTxHash).toBe(hijackHash);
    expect(attackerDetail.providerMeta?.submittedSenderAddress).toBe(OTHER_ADDRESS);
    expect(attackerDetail.providerMeta?.actualSenderRedacted).toBe(`***${SENDER_ADDRESS.slice(-4)}`);

    // 2. Real owner can immediately submit the released txHash with real SENDER_ADDRESS and get credited at 15 confs
    const ownerDep = await paymentsService.createDepositIntent({
      userId: owner.id,
      method: DepositMethod.BEP20_USDT,
      now,
    });
    const ownerSubmitted = await paymentsService.submitBep20TxHash({
      userId: owner.id,
      depositId: ownerDep.id,
      txHash: hijackHash,
      senderAddress: SENDER_ADDRESS,
    });
    expect(ownerSubmitted.status).toBe(DepositStatus.CONFIRMING);
    expect(ownerSubmitted.txHash).toBe(hijackHash);

    hijackRpcState.latestBlock = 8014; // 15 confirmations
    const ownerVerified = await paymentsService.verifyBep20Deposit(ownerDep.id, now);
    expect(ownerVerified.outcome).toBe('CREDITED');
    expect(ownerVerified.deposit?.creditedAmount).toBe('42.5000');
    expect((await usersService.findById(owner.id)).walletBalance).toBe('42.5000');

    // 3. Relayer/contract wallet: Transfer.from !== receipt.from — submitting receipt.from succeeds
    const relayerWallet = '0x4444444444444444444444444444444444444444';
    const vaultContract = '0x5555555555555555555555555555555555555555';
    const relayerHash = `0x${'cafe1234'.repeat(8)}`;
    const relayerDep = await paymentsService.createDepositIntent({
      userId: owner.id,
      method: DepositMethod.BEP20_USDT,
      now,
    });
    await paymentsService.submitBep20TxHash({
      userId: owner.id,
      depositId: relayerDep.id,
      txHash: relayerHash,
      senderAddress: relayerWallet,
    });
    rpcByTxHash.set(relayerHash, {
      latestBlock: 8020,
      blockTimestampsSec: { 8000: recentTsSec },
      receipt: {
        transactionHash: relayerHash,
        blockNumber: toHexBlock(8000),
        status: '0x1',
        from: relayerWallet,
        to: vaultContract,
        logs: [
          encodeTransferLog({
            contractAddress: BSC_USDT_CONTRACT,
            from: vaultContract,
            to: RECEIVING_ADDRESS,
            rawValue: parseUnits('10', 18),
          }),
        ],
      },
    });
    const relayerRes = await paymentsService.verifyBep20Deposit(relayerDep.id, now);
    expect(relayerRes.outcome).toBe('CREDITED');
    expect(relayerRes.deposit?.creditedAmount).toBe('10.0000');

    // 4. Legacy in-flight CONFIRMING deposit with senderAccountId: null settles cleanly at 15 confs
    const legacyHash = `0x${'feed5678'.repeat(8)}`;
    const legacyDep = await paymentsService.createDepositIntent({
      userId: owner.id,
      method: DepositMethod.BEP20_USDT,
      now,
    });
    await depositModel.updateOne(
      { _id: legacyDep.id },
      {
        $set: {
          status: DepositStatus.CONFIRMING,
          txHash: legacyHash,
          senderAccountId: null,
          confirmations: 0,
        },
      },
    );
    rpcByTxHash.set(legacyHash, {
      latestBlock: 8020,
      blockTimestampsSec: { 8000: recentTsSec },
      receipt: {
        transactionHash: legacyHash,
        blockNumber: toHexBlock(8000),
        status: '0x1',
        from: SENDER_ADDRESS,
        to: BSC_USDT_CONTRACT,
        logs: [
          encodeTransferLog({
            contractAddress: BSC_USDT_CONTRACT,
            from: SENDER_ADDRESS,
            to: RECEIVING_ADDRESS,
            rawValue: parseUnits('7.5', 18),
          }),
        ],
      },
    });
    const legacyRes = await paymentsService.verifyBep20Deposit(legacyDep.id, now);
    expect(legacyRes.outcome).toBe('CREDITED');
    expect(legacyRes.deposit?.creditedAmount).toBe('7.5000');
    expect(legacyRes.deposit?.senderAccountId).toBe(SENDER_ADDRESS);
  });

  it('compiles and boots WorkerModule cleanly with NotificationsWorker and PaymentsWorker', async () => {
    const workerModuleRef = await Test.createTestingModule({
      imports: [WorkerModule],
    })
      .overrideProvider(REDIS_CLIENT)
      .useValue(new RedisMock())
      .compile();

    await workerModuleRef.init();
    expect(workerModuleRef.get(NotificationsWorker)).toBeInstanceOf(NotificationsWorker);
    expect(workerModuleRef.get(PaymentsWorker)).toBeInstanceOf(PaymentsWorker);
    expect(workerModuleRef.get(PaymentsService)).toBeInstanceOf(PaymentsService);
    expect(workerModuleRef.get(PaymentsQueueService)).toBeInstanceOf(PaymentsQueueService);
    expect(workerModuleRef.get(BSC_RPC_CLIENT)).toBeInstanceOf(BscRpcClient);
    await workerModuleRef.close();
  });
});
