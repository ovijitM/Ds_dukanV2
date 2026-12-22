import {
  BSC_MIN_CONFIRMATIONS,
  BSC_USDT_CONTRACT,
  DepositExceptionCode,
  DepositMethod,
  DepositStatus,
  FulfillmentMode,
  OrderStatus,
  ProductType,
  StaffRole,
  WalletTxType,
} from '@dsdukan/shared';
import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Interface, parseUnits } from 'ethers';
import { type Transformer } from 'grammy';
import type { InlineKeyboardMarkup, Update } from 'grammy/types';
import { Model, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fromDecimal128 } from '../src/common/db/decimal128.util';
import { AdminAuditLog } from '../src/modules/audit/schemas/admin-audit-log.schema';
import { CustomerBotService } from '../src/modules/bots/customer-bot/customer-bot.service';
import { InMemoryNotificationTransport } from '../src/modules/notifications/notifications.service';
import { NOTIFICATION_TRANSPORT } from '../src/modules/notifications/notifications.types';
import {
  InMemoryPaymentsQueueTransport,
  PaymentsQueueService,
} from '../src/modules/payments/payments-queue.service';
import { PaymentsService } from '../src/modules/payments/payments.service';
import { PAYMENTS_QUEUE_TRANSPORT } from '../src/modules/payments/payments.types';
import { PaymentsWorker } from '../src/modules/payments/payments.worker';
import { Deposit } from '../src/modules/payments/schemas/deposit.schema';
import { StaffService } from '../src/modules/staff/staff.service';
import { UsersService } from '../src/modules/users/users.service';
import { WalletTransaction } from '../src/modules/wallet/schemas/wallet-transaction.schema';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

type InjectResponse = Awaited<ReturnType<NestFastifyApplication['inject']>>;

interface CapturedBotCall {
  method: string;
  payload: Record<string, unknown>;
}

const BOT_TOKEN = '123456:GATE3_TEST_TOKEN';
const WEBHOOK_SECRET = 'gate3-secret-32chars-123456';
const BINANCE_PAY_ID = 'BINANCE-GATE3-888';
const BYBIT_UID = 'BYBIT-GATE3-777';
const BEP20_RECEIVING_ADDRESS = '0x1111111111111111111111111111111111111111';
const BUSD_CONTRACT = '0xe9e7cea3dedca5984780bafc599bd69add087d56';

const ERC20_IFACE = new Interface([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
]);

function encodeTransferLog(params: {
  contractAddress: string;
  from: string;
  to: string;
  rawValue: bigint;
  logIndex?: number;
}) {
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

function toHexBlock(blockNumber: number): string {
  return `0x${blockNumber.toString(16)}`;
}

function getCookieHeader(res: InjectResponse): string {
  return res.cookies
    .filter((c) => Boolean(c.value))
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

function flattenCallbackData(markup: InlineKeyboardMarkup | undefined): string[] {
  if (!markup?.inline_keyboard) return [];
  return markup.inline_keyboard
    .flat()
    .map((btn) => ('callback_data' in btn ? btn.callback_data : undefined))
    .filter((d): d is string => typeof d === 'string');
}

describe('Phase 3 Verification Gate 3 (Read-Only Crypto Gateways + Bot Top-Up + Admin Reconciliation E2E)', () => {
  let ctx: TestApiContext;
  let customerBotService: CustomerBotService;
  let paymentsService: PaymentsService;
  let paymentsWorker: PaymentsWorker;
  let usersService: UsersService;
  let notificationTransport: InMemoryNotificationTransport;
  let queueTransport: InMemoryPaymentsQueueTransport;
  let depositModel: Model<Deposit>;
  let walletTxModel: Model<WalletTransaction>;
  let auditModel: Model<AdminAuditLog>;

  const botCalls: CapturedBotCall[] = [];
  let nextUpdateId = 40_000;
  let nextMessageId = 50_000;

  let superAdminCookie: string;
  let financeCookie: string;
  let managerCookie: string;

  const customerATgId = 810001;
  const customerBTgId = 810002;
  const customerCTgId = 810003;
  const customerDTgId = 810004;

  const mockedBinanceTxs: Array<{
    transactionId: string;
    orderId: string;
    transactionTime: number;
    amount: string;
    currency: string;
    note?: string | null;
    payerInfo?: { binanceId?: string | number | null } | null;
  }> = [];

  const mockedBybitRows: Array<{
    txID: string;
    fromMemberId: string | number;
    coin: string;
    amount: string;
    status: number;
    createdTime: number | string;
  }> = [];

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
  const rpcByTxHash = new Map<string, MockRpcReceiptState>();

  function makeTextUpdate(userId: number, text: string, firstName: string): Update {
    nextUpdateId += 1;
    nextMessageId += 1;
    return {
      update_id: nextUpdateId,
      message: {
        message_id: nextMessageId,
        date: Math.floor(Date.now() / 1000),
        chat: { id: userId, type: 'private', first_name: firstName },
        from: {
          id: userId,
          is_bot: false,
          first_name: firstName,
          username: `gate3_${userId}`,
        },
        text,
        entities: text.startsWith('/')
          ? [{ offset: 0, length: text.split(' ')[0]!.length, type: 'bot_command' }]
          : undefined,
      },
    };
  }

  function makeCallbackUpdate(userId: number, data: string, firstName: string): Update {
    nextUpdateId += 1;
    return {
      update_id: nextUpdateId,
      callback_query: {
        id: `cbq-gate3-${nextUpdateId}`,
        from: {
          id: userId,
          is_bot: false,
          first_name: firstName,
          username: `gate3_${userId}`,
        },
        chat_instance: `ci-gate3-${userId}`,
        data,
        message: {
          message_id: 60_000,
          date: Math.floor(Date.now() / 1000),
          chat: { id: userId, type: 'private', first_name: firstName },
          text: 'menu',
        },
      },
    };
  }

  async function sendWebhook(update: Update) {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/webhooks/telegram/customer',
      headers: {
        'x-telegram-bot-api-secret-token': WEBHOOK_SECRET,
      },
      payload: update,
    });
    expect(res.statusCode).toBe(200);
    return res;
  }

  function getLastMessageCall() {
    const msgs = botCalls.filter(
      (c) => c.method === 'sendMessage' || c.method === 'editMessageText',
    );
    return msgs[msgs.length - 1];
  }

  function getUserMessages(chatId: number): string[] {
    return botCalls
      .filter(
        (c) =>
          (c.method === 'sendMessage' || c.method === 'editMessageText') &&
          Number(c.payload.chat_id) === chatId,
      )
      .map((c) => String(c.payload.text ?? ''));
  }

  beforeAll(async () => {
    ctx = await createTestApiApp({
      env: {
        CUSTOMER_BOT_TOKEN: BOT_TOKEN,
        CUSTOMER_BOT_WEBHOOK_SECRET: WEBHOOK_SECRET,
        BOT_MODE: 'webhook',
        BINANCE_RO_API_KEY: 'gate3-binance-key',
        BINANCE_RO_API_SECRET: 'gate3-binance-secret',
        BINANCE_API_BASE_URL: 'https://api.binance.com',
        BYBIT_RO_API_KEY: 'gate3-bybit-key',
        BYBIT_RO_API_SECRET: 'gate3-bybit-secret',
        BYBIT_API_BASE_URL: 'https://api.bybit.com',
        BSC_RPC_PRIMARY_URL: 'https://bsc-primary.mock.local',
        BSC_RPC_FALLBACK_URLS: 'https://bsc-fallback.mock.local',
      },
    });

    customerBotService = ctx.app.get(CustomerBotService);
    paymentsService = ctx.app.get(PaymentsService);
    paymentsWorker = new PaymentsWorker(
      ctx.app.get(ConfigService),
      paymentsService,
      ctx.app.get(PaymentsQueueService),
    );
    usersService = ctx.app.get(UsersService);
    notificationTransport = ctx.app.get<InMemoryNotificationTransport>(NOTIFICATION_TRANSPORT);
    queueTransport = ctx.app.get<InMemoryPaymentsQueueTransport>(PAYMENTS_QUEUE_TRANSPORT);
    depositModel = ctx.app.get<Model<Deposit>>(getModelToken(Deposit.name));
    walletTxModel = ctx.app.get<Model<WalletTransaction>>(getModelToken(WalletTransaction.name));
    auditModel = ctx.app.get<Model<AdminAuditLog>>(getModelToken(AdminAuditLog.name));

    await Promise.all([depositModel.syncIndexes(), walletTxModel.syncIndexes()]);

    const bot = customerBotService.getBot();
    expect(bot).not.toBeNull();

    const transformer: Transformer = async (_prev, method, payload) => {
      const recordPayload = (payload ?? {}) as Record<string, unknown>;
      botCalls.push({ method, payload: recordPayload });

      if (method === 'answerCallbackQuery') {
        return { ok: true, result: true } as never;
      }

      nextMessageId += 1;
      const chatId = Number(recordPayload.chat_id ?? 1);
      return {
        ok: true,
        result: {
          message_id:
            method === 'editMessageText' && typeof recordPayload.message_id === 'number'
              ? recordPayload.message_id
              : nextMessageId,
          date: Math.floor(Date.now() / 1000),
          chat: { id: chatId, type: 'private', first_name: 'Gate3User' },
          text: String(recordPayload.text ?? ''),
        },
      } as never;
    };
    bot!.api.config.use(transformer);

    let currentReceiptState: MockRpcReceiptState | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const rawUrl = String(input);
        const url = new URL(rawUrl);

        if (url.pathname === '/sapi/v1/pay/transactions') {
          return makeJsonResponse({
            code: '000000',
            message: 'success',
            success: true,
            data: mockedBinanceTxs,
          });
        }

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

        if (
          rawUrl === 'https://bsc-primary.mock.local' ||
          rawUrl === 'https://bsc-fallback.mock.local'
        ) {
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
              currentReceiptState?.blockTimestampsSec[blockNum] ?? Math.floor(Date.now() / 1000);
            return makeJsonResponse({
              jsonrpc: '2.0',
              id: body.id,
              result: { timestamp: toHexBlock(tsSec) },
            });
          }
        }

        throw new Error(`Unexpected external fetch URL in Gate 3 E2E test: ${rawUrl}`);
      }),
    );

    const staffService = ctx.app.get(StaffService);
    const seedActor = { staffId: 'gate3-seed', staffEmail: 'seed@dsdukan.local' };

    await staffService.create(
      {
        email: 'gate3-super@dsdukan.local',
        name: 'Gate3 SuperAdmin',
        password: 'SuperPassword123!',
        role: StaffRole.SUPER_ADMIN,
        customPermissions: [],
        isActive: true,
      },
      seedActor,
    );
    await staffService.create(
      {
        email: 'gate3-fin@dsdukan.local',
        name: 'Gate3 Finance',
        password: 'FinancePassword123!',
        role: StaffRole.FINANCE,
        customPermissions: [],
        isActive: true,
      },
      seedActor,
    );
    await staffService.create(
      {
        email: 'gate3-mgr@dsdukan.local',
        name: 'Gate3 Manager',
        password: 'ManagerPassword123!',
        role: StaffRole.MANAGER,
        customPermissions: [],
        isActive: true,
      },
      seedActor,
    );

    const login = async (email: string, password: string) =>
      getCookieHeader(
        await ctx.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { email, password },
        }),
      );

    superAdminCookie = await login('gate3-super@dsdukan.local', 'SuperPassword123!');
    financeCookie = await login('gate3-fin@dsdukan.local', 'FinancePassword123!');
    managerCookie = await login('gate3-mgr@dsdukan.local', 'ManagerPassword123!');
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await ctx?.close();
  });

  it('passes complete Phase 3 Verification Gate 3 across all 3 gateways, bot checkout, replay locks, exception handling, and Finance reconciliation + RBAC', async () => {
    // 1. SUPER_ADMIN configures payment gateways & thresholds via HTTP PATCH /api/v1/settings
    const settingsRes = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/v1/settings',
      headers: { cookie: superAdminCookie },
      payload: {
        binancePayId: BINANCE_PAY_ID,
        bybitUid: BYBIT_UID,
        bep20ReceivingAddress: BEP20_RECEIVING_ADDRESS,
        minDepositUsdt: '1.0000',
        binanceNoteGraceMinutes: 120,
        depositLookbackHours: 24,
        maintenanceMode: false,
      },
    });
    expect(settingsRes.statusCode).toBe(200);
    const updatedSettings = settingsRes.json();
    expect(updatedSettings.binancePayId).toBe(BINANCE_PAY_ID);
    expect(updatedSettings.bybitUid).toBe(BYBIT_UID);
    expect(updatedSettings.bep20ReceivingAddress).toBe(BEP20_RECEIVING_ADDRESS);
    expect(updatedSettings.minDepositUsdt).toBe('1.0000');

    // Seed AUTO_STOCK $10.0000 product & stock code for Customer A checkout test
    const catRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/categories',
      headers: { cookie: superAdminCookie },
      payload: {
        name: 'Gate3 Store',
        slug: 'gate3-store',
        fallbackEmoji: '🎮',
        sortOrder: 1,
        isActive: true,
      },
    });
    expect(catRes.statusCode).toBe(201);

    const prodRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: { cookie: superAdminCookie },
      payload: {
        categoryId: catRes.json().id,
        name: 'Gate3 Voucher',
        slug: 'gate3-voucher',
        description: 'Instant auto-stock voucher',
        fallbackEmoji: '🎫',
        productType: ProductType.DIGITAL_STOCK,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        referralCommissionEnabled: false,
        autoRefundOnApiReject: true,
        inputSchema: [],
        isActive: true,
        sortOrder: 1,
      },
    });
    expect(prodRes.statusCode).toBe(201);

    const pkgRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/packages',
      headers: { cookie: superAdminCookie },
      payload: {
        productId: prodRes.json().id,
        name: '$10 Gate3 Voucher',
        fallbackEmoji: '💵',
        price: '10.0000',
        costPrice: '8.0000',
        minQuantity: 1,
        maxQuantity: 5,
        isActive: true,
        sortOrder: 1,
      },
    });
    expect(pkgRes.statusCode).toBe(201);
    const pkgId = pkgRes.json().id as string;

    const stockRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/stock/upload',
      headers: { cookie: superAdminCookie },
      payload: {
        packageId: pkgId,
        items: ['GATE3-AUTO-CODE-1'],
      },
    });
    expect(stockRes.statusCode).toBe(201);

    // Register Customers A, B, C, D via /start
    await sendWebhook(makeTextUpdate(customerATgId, '/start', 'Alice'));
    await sendWebhook(makeTextUpdate(customerBTgId, '/start', 'Bob'));
    await sendWebhook(makeTextUpdate(customerCTgId, '/start', 'Charlie'));
    await sendWebhook(makeTextUpdate(customerDTgId, '/start', 'Diana'));

    const userA = (await usersService.findByTelegramId(String(customerATgId)))!;
    const userB = (await usersService.findByTelegramId(String(customerBTgId)))!;
    const userC = (await usersService.findByTelegramId(String(customerCTgId)))!;
    const userD = (await usersService.findByTelegramId(String(customerDTgId)))!;

    // 2. Customer A completes Binance Pay note auto-poll (12.34569 -> 12.3456 USDT) & buys AUTO_STOCK
    await sendWebhook(makeCallbackUpdate(customerATgId, 'topup:method:BINANCE_PAY_RO', 'Alice'));
    const binanceAText = String(getLastMessageCall()!.payload.text);
    const codeMatch = binanceAText.match(/DEP-[A-F0-9]{6}/);
    expect(codeMatch).not.toBeNull();
    const depACode = codeMatch![0];

    mockedBinanceTxs.push({
      transactionId: 'BN-TX-G3-A1',
      orderId: 'BN-ORD-G3-A1',
      transactionTime: Date.now() - 30_000,
      amount: '12.34569',
      currency: 'USDT',
      note: `pay ${depACode.toLowerCase()}`,
      payerInfo: { binanceId: 'BN-PAYER-A1' },
    });

    const poll1 = await paymentsWorker.processBinancePollJob();
    expect(poll1.matchedCredited).toBe(1);
    const poll2 = await paymentsWorker.processBinancePollJob();
    expect(poll2.matchedCredited).toBe(0);

    const userAAfterTopup = await usersService.findById(userA.id);
    expect(userAAfterTopup.walletBalance).toBe('12.3456');

    expect(
      notificationTransport
        .getJobs()
        .some(
          (m) =>
            String(m.chatId) === String(customerATgId) &&
            m.html.includes('12.3456') &&
            m.html.includes(depACode),
        ),
    ).toBe(true);

    // Customer A buys $10.0000 AUTO_STOCK item via CustomerBot
    await sendWebhook(makeCallbackUpdate(customerATgId, `qty:${pkgId}:1`, 'Alice'));
    expect(
      flattenCallbackData(getLastMessageCall()!.payload.reply_markup as InlineKeyboardMarkup),
    ).toContain('buy:confirm');
    await sendWebhook(makeCallbackUpdate(customerATgId, 'buy:confirm', 'Alice'));

    expect(getUserMessages(customerATgId).some((t) => t.includes('GATE3-AUTO-CODE-1'))).toBe(true);
    const userAAfterPurchase = await usersService.findById(userA.id);
    expect(userAAfterPurchase.walletBalance).toBe('2.3456');

    const ordersRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/orders?search=${customerATgId}`,
      headers: { cookie: superAdminCookie },
    });
    expect(ordersRes.statusCode).toBe(200);
    expect(ordersRes.json().items[0].status).toBe(OrderStatus.COMPLETED);

    // 3. Customer B forgets note -> Binance Order ID fallback (5.0000 USDT);
    //    Attacker hijacking same Order ID with wrong sender gets SENDER_MISMATCH without blocking B;
    //    Replay attempt gets rejected.
    mockedBinanceTxs.push({
      transactionId: 'BN-TX-G3-B1',
      orderId: 'BN-ORD-G3-B1',
      transactionTime: Date.now() - 40_000,
      amount: '5.0000',
      currency: 'USDT',
      note: null,
      payerInfo: { binanceId: 'BN-REAL-B1' },
    });

    const hijackRes = await paymentsService.verifyBinanceFallback({
      userId: userC.id,
      orderId: 'BN-ORD-G3-B1',
      senderBinanceId: 'BN-ATTACKER-WRONG',
    });
    expect(hijackRes.outcome).toBe('EXCEPTION');
    expect(hijackRes.deposit?.exceptionCode).toBe(DepositExceptionCode.SENDER_MISMATCH);

    // Customer B still succeeds on the real transfer!
    await sendWebhook(makeCallbackUpdate(customerBTgId, 'topup:method:BINANCE_PAY_RO', 'Bob'));
    const depBFallbackCb = flattenCallbackData(
      getLastMessageCall()!.payload.reply_markup as InlineKeyboardMarkup,
    ).find((c) => c.startsWith('topup:binance:fallback:'))!;
    await sendWebhook(makeCallbackUpdate(customerBTgId, depBFallbackCb, 'Bob'));
    await sendWebhook(makeTextUpdate(customerBTgId, 'BN-ORD-G3-B1', 'Bob'));
    await sendWebhook(makeTextUpdate(customerBTgId, 'BN-REAL-B1', 'Bob'));

    const userBAfter = await usersService.findById(userB.id);
    expect(userBAfter.walletBalance).toBe('5.0000');

    // Replay of Customer B's Order ID by Customer A is rejected with ConflictException
    await expect(
      paymentsService.verifyBinanceFallback({
        userId: userA.id,
        orderId: 'BN-ORD-G3-B1',
        senderBinanceId: 'BN-REAL-B1',
      }),
    ).rejects.toThrow(ConflictException);

    // 4. Customer C completes Bybit V5 txID + fromMemberId deposit (8.5000 USDT); replay rejected
    mockedBybitRows.push({
      txID: 'BYBIT-TX-G3-C1',
      fromMemberId: 'BYBIT-SENDER-C1',
      coin: 'USDT',
      amount: '8.5000',
      status: 2,
      createdTime: Date.now() - 50_000,
    });

    await sendWebhook(makeCallbackUpdate(customerCTgId, 'topup:method:BYBIT_PAY_RO', 'Charlie'));
    const bybitSubmitCb = flattenCallbackData(
      getLastMessageCall()!.payload.reply_markup as InlineKeyboardMarkup,
    ).find((c) => c.startsWith('topup:bybit:submit:'))!;
    await sendWebhook(makeCallbackUpdate(customerCTgId, bybitSubmitCb, 'Charlie'));
    await sendWebhook(makeTextUpdate(customerCTgId, 'BYBIT-SENDER-C1', 'Charlie'));
    await sendWebhook(makeTextUpdate(customerCTgId, 'BYBIT-TX-G3-C1', 'Charlie'));

    const userCAfter = await usersService.findById(userC.id);
    expect(userCAfter.walletBalance).toBe('8.5000');

    await expect(
      paymentsService.verifyBybitDeposit({
        userId: userA.id,
        txId: 'BYBIT-TX-G3-C1',
        senderBybitUid: 'BYBIT-SENDER-C1',
      }),
    ).rejects.toThrow(ConflictException);

    // 5. Customer D submits BEP-20 mixed-case txHash:
    //    CONFIRMING at 14 confs -> Worker auto-credits 20.0000 USDT at 15 confs -> mixed-case replay rejected
    const bepHashLower = `0x${'d4'.repeat(32)}`;
    const bepHashMixed = `0x${'D4d4'.repeat(16)}`;
    const senderWalletD = '0x4444444444444444444444444444444444444444';

    rpcByTxHash.set(bepHashLower, {
      receipt: {
        transactionHash: bepHashLower,
        blockNumber: toHexBlock(1000),
        status: '0x1',
        from: senderWalletD,
        to: BSC_USDT_CONTRACT,
        logs: [
          encodeTransferLog({
            contractAddress: BSC_USDT_CONTRACT,
            from: senderWalletD,
            to: BEP20_RECEIVING_ADDRESS,
            rawValue: parseUnits('20.0000', 18),
          }),
        ],
      },
      latestBlock: 1013, // 1013 - 1000 + 1 = 14 confs
      blockTimestampsSec: { 1000: Math.floor((Date.now() - 60_000) / 1000) },
    });

    await sendWebhook(makeCallbackUpdate(customerDTgId, 'topup:method:BEP20_USDT', 'Diana'));
    const bepSubmitCb = flattenCallbackData(
      getLastMessageCall()!.payload.reply_markup as InlineKeyboardMarkup,
    ).find((c) => c.startsWith('topup:bep20:submit:'))!;
    const depDId = bepSubmitCb.split(':')[3]!;
    await sendWebhook(makeCallbackUpdate(customerDTgId, bepSubmitCb, 'Diana'));
    await sendWebhook(makeTextUpdate(customerDTgId, senderWalletD, 'Diana'));
    await sendWebhook(makeTextUpdate(customerDTgId, bepHashMixed, 'Diana'));

    queueTransport.clear();
    const res14 = await paymentsWorker.processBep20Job({
      id: 'gate3-bep-14',
      data: { depositId: depDId },
    });
    expect(res14.outcome).toBe('CONFIRMING');
    expect(res14.confirmations).toBe(14);
    expect(queueTransport.getJobs()).toHaveLength(1);
    expect(queueTransport.getJobs()[0]).toMatchObject({ depositId: depDId, delayMs: 15_000 });

    const userDBefore15 = await usersService.findById(userD.id);
    expect(userDBefore15.walletBalance).toBe('0.0000');

    // Advance chain to 15 confirmations (latestBlock = 1014 -> 1014 - 1000 + 1 = 15)
    rpcByTxHash.get(bepHashLower)!.latestBlock = 1014;
    const res15 = await paymentsWorker.processBep20Job({
      id: 'gate3-bep-15',
      data: { depositId: depDId },
    });
    expect(res15.outcome).toBe('CREDITED');
    expect(res15.confirmations).toBe(BSC_MIN_CONFIRMATIONS);

    const userDAfter15 = await usersService.findById(userD.id);
    expect(userDAfter15.walletBalance).toBe('20.0000');

    // Mixed-case replay by Customer A rejected
    const depAReplay = await paymentsService.createDepositIntent({
      userId: userA.id,
      method: DepositMethod.BEP20_USDT,
    });
    await expect(
      paymentsService.submitBep20TxHash({
        userId: userA.id,
        depositId: depAReplay.id,
        txHash: bepHashMixed.toUpperCase().replace('0X', '0x'),
        senderAddress: senderWalletD,
      }),
    ).rejects.toThrow();

    // 6. Exception cases: BELOW_MIN_DEPOSIT (0.4000), EXPIRED_LOOKBACK (30.0000, 25h old), NON_USDT_ASSET
    mockedBinanceTxs.push({
      transactionId: 'BN-TX-G3-BELOW',
      orderId: 'BN-ORD-G3-BELOW',
      transactionTime: Date.now() - 20_000,
      amount: '0.4000',
      currency: 'USDT',
      note: null,
      payerInfo: { binanceId: 'BN-SENDER-BELOW' },
    });
    const belowMinRes = await paymentsService.verifyBinanceFallback({
      userId: userB.id,
      orderId: 'BN-ORD-G3-BELOW',
      senderBinanceId: 'BN-SENDER-BELOW',
    });
    expect(belowMinRes.outcome).toBe('EXCEPTION');
    expect(belowMinRes.deposit?.exceptionCode).toBe(DepositExceptionCode.BELOW_MIN_DEPOSIT);

    mockedBybitRows.push({
      txID: 'BYBIT-TX-G3-OLD',
      fromMemberId: 'BYBIT-SENDER-OLD',
      coin: 'USDT',
      amount: '30.0000',
      status: 2,
      createdTime: Date.now() - 25 * 60 * 60_000,
    });
    const expiredLookbackRes = await paymentsService.verifyBybitDeposit({
      userId: userB.id,
      txId: 'BYBIT-TX-G3-OLD',
      senderBybitUid: 'BYBIT-SENDER-OLD',
    });
    expect(expiredLookbackRes.outcome).toBe('EXCEPTION');
    expect(expiredLookbackRes.deposit?.exceptionCode).toBe(DepositExceptionCode.EXPIRED_LOOKBACK);
    const expiredLookbackDepId = expiredLookbackRes.deposit!.id;

    const busdHash = `0x${'e5'.repeat(32)}`;
    rpcByTxHash.set(busdHash, {
      receipt: {
        transactionHash: busdHash,
        blockNumber: toHexBlock(1020),
        status: '0x1',
        from: senderWalletD,
        to: BUSD_CONTRACT,
        logs: [
          encodeTransferLog({
            contractAddress: BUSD_CONTRACT,
            from: senderWalletD,
            to: BEP20_RECEIVING_ADDRESS,
            rawValue: parseUnits('50.0000', 18),
          }),
        ],
      },
      latestBlock: 1040,
      blockTimestampsSec: { 1020: Math.floor((Date.now() - 10_000) / 1000) },
    });
    const nonUsdtIntent = await paymentsService.createDepositIntent({
      userId: userD.id,
      method: DepositMethod.BEP20_USDT,
    });
    await paymentsService.submitBep20TxHash({
      userId: userD.id,
      depositId: nonUsdtIntent.id,
      txHash: busdHash,
      senderAddress: senderWalletD,
    });
    const nonUsdtVerify = await paymentsService.verifyBep20Deposit(nonUsdtIntent.id);
    expect(nonUsdtVerify.outcome).toBe('EXCEPTION');
    expect(nonUsdtVerify.deposit?.exceptionCode).toBe(DepositExceptionCode.NON_USDT_ASSET);

    // 7. RBAC: MANAGER gets 403 on /api/v1/payments/deposits and /reconcile
    const mgrListRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/payments/deposits?status=EXCEPTION',
      headers: { cookie: managerCookie },
    });
    expect(mgrListRes.statusCode).toBe(403);

    const mgrReconcileRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/payments/deposits/${expiredLookbackDepId}/reconcile`,
      headers: { cookie: managerCookie },
      payload: {
        action: 'CREDIT',
        amount: '30.0000',
        note: 'Unauthorized manager attempt',
      },
    });
    expect(mgrReconcileRes.statusCode).toBe(403);

    // 8. FINANCE inspects exceptions via GET /api/v1/payments/deposits?status=EXCEPTION
    const finExcRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/payments/deposits?status=EXCEPTION',
      headers: { cookie: financeCookie },
    });
    expect(finExcRes.statusCode).toBe(200);
    const excList = finExcRes.json();
    const excCodes = (excList.items as Array<{ exceptionCode: string }>).map(
      (d) => d.exceptionCode,
    );
    expect(excCodes).toContain(DepositExceptionCode.BELOW_MIN_DEPOSIT);
    expect(excCodes).toContain(DepositExceptionCode.EXPIRED_LOOKBACK);
    expect(excCodes).toContain(DepositExceptionCode.NON_USDT_ASSET);
    expect(excCodes).toContain(DepositExceptionCode.SENDER_MISMATCH);

    // FINANCE reconciles EXPIRED_LOOKBACK with CREDIT -> wallet credited + DEPOSIT_RECONCILED_CREDIT audit log
    const creditReconcileRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/payments/deposits/${expiredLookbackDepId}/reconcile`,
      headers: { cookie: financeCookie },
      payload: {
        action: 'CREDIT',
        amount: '30.0000',
        note: 'Finance verified 25h old Bybit transfer',
      },
    });
    expect(creditReconcileRes.statusCode).toBe(200);
    expect(creditReconcileRes.json().status).toBe(DepositStatus.VERIFIED_CREDITED);
    expect(creditReconcileRes.json().creditedAmount).toBe('30.0000');

    const userBAfterReconcile = await usersService.findById(userB.id);
    expect(userBAfterReconcile.walletBalance).toBe('35.0000');

    const depositWalletTx = await walletTxModel
      .findOne({
        userId: new Types.ObjectId(userB.id),
        type: WalletTxType.DEPOSIT,
        referenceId: expiredLookbackDepId,
      })
      .exec();
    expect(depositWalletTx).not.toBeNull();
    expect(fromDecimal128(depositWalletTx!.amount)).toBe('30.0000');

    // FINANCE dismisses NON_USDT_ASSET via MARK_EXPIRED -> DEPOSIT_RECONCILED_REJECTED audit log
    const rejectReconcileRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/payments/deposits/${nonUsdtIntent.id}/reconcile`,
      headers: { cookie: financeCookie },
      payload: {
        action: 'MARK_EXPIRED',
        note: 'BUSD transfer dismissed; customer notified',
      },
    });
    expect(rejectReconcileRes.statusCode).toBe(200);
    expect(rejectReconcileRes.json().status).toBe(DepositStatus.EXPIRED);

    // Verify audit logs under module='payments' via DB and HTTP /api/v1/audit-logs?module=payments
    const creditAudit = await auditModel
      .findOne({
        module: 'payments',
        action: 'DEPOSIT_RECONCILED_CREDIT',
        targetId: expiredLookbackDepId,
      })
      .exec();
    expect(creditAudit).not.toBeNull();

    const rejectAudit = await auditModel
      .findOne({
        module: 'payments',
        action: 'DEPOSIT_RECONCILED_REJECTED',
        targetId: nonUsdtIntent.id,
      })
      .exec();
    expect(rejectAudit).not.toBeNull();

    const auditHttpRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/audit-logs?module=payments',
      headers: { cookie: superAdminCookie },
    });
    expect(auditHttpRes.statusCode).toBe(200);
    const auditActions = (auditHttpRes.json().items as Array<{ action: string }>).map(
      (i) => i.action,
    );
    expect(auditActions).toContain('DEPOSIT_RECONCILED_CREDIT');
    expect(auditActions).toContain('DEPOSIT_RECONCILED_REJECTED');
  });
});
