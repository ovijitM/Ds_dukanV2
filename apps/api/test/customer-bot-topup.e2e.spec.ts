import {
  BSC_MIN_CONFIRMATIONS,
  DepositExceptionCode,
  DepositMethod,
  DepositStatus,
  FulfillmentMode,
  ProductType,
  StaffRole,
  UserStatus,
} from '@dsdukan/shared';
import { getModelToken } from '@nestjs/mongoose';
import type { Transformer } from 'grammy';
import type { InlineKeyboardMarkup, Update } from 'grammy/types';
import RedisMock from 'ioredis-mock';
import { Model, Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomerBotService } from '../src/modules/bots/customer-bot/customer-bot.service';
import { CategoriesService } from '../src/modules/catalog/categories.service';
import { PackagesService } from '../src/modules/catalog/packages.service';
import { ProductsService } from '../src/modules/catalog/products.service';
import { PaymentsService } from '../src/modules/payments/payments.service';
import { Deposit } from '../src/modules/payments/schemas/deposit.schema';
import { SettingsService } from '../src/modules/settings/settings.service';
import { StaffService } from '../src/modules/staff/staff.service';
import { UsersService } from '../src/modules/users/users.service';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

interface CapturedApiCall {
  method: string;
  payload: Record<string, unknown>;
}

const BOT_TOKEN = '123456:TOPUP_TEST_TOKEN';
const WEBHOOK_SECRET = 'wh-topup-secret-32chars';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function flattenKeyboardButtons(
  markup: InlineKeyboardMarkup | undefined,
): Array<{ text: string; callback_data?: string }> {
  if (!markup?.inline_keyboard) {
    return [];
  }
  return markup.inline_keyboard.flatMap((row) =>
    row.map((btn) => ({
      text: btn.text,
      callback_data: 'callback_data' in btn ? btn.callback_data : undefined,
    })),
  );
}

function flattenCallbackData(markup: InlineKeyboardMarkup | undefined): string[] {
  return flattenKeyboardButtons(markup)
    .map((b) => b.callback_data)
    .filter((d): d is string => typeof d === 'string');
}

describe('CustomerBot Top-Up Wallet & Deposit History FSM (e2e)', () => {
  let ctx: TestApiContext;
  let customerBotService: CustomerBotService;
  let usersService: UsersService;
  let settingsService: SettingsService;
  let paymentsService: PaymentsService;
  let depositModel: Model<Deposit>;
  let redis: InstanceType<typeof RedisMock>;

  const apiCalls: CapturedApiCall[] = [];
  let nextUpdateId = 10_000;
  let nextMessageId = 20_000;
  let staffActor = { staffId: 'seed-staff', staffEmail: 'topup-mgr@dsdukan.local' };

  let testPkgId: string;

  const userATgId = 910001;
  const userBTgId = 910002;

  let mockedBinanceTxs: Array<{
    transactionId: string;
    orderId: string;
    transactionTime: number;
    amount: string;
    currency: string;
    note?: string | null;
    payerInfo?: { binanceId?: string | number | null } | null;
  }> = [];

  let mockedBybitRows: Array<{
    txID: string;
    fromMemberId: string | number;
    coin: string;
    amount: string;
    status: number;
    createdTime: number | string;
  }> = [];

  function makeTextUpdate(userId: number, text: string, firstName = 'TopupUser'): Update {
    nextUpdateId += 1;
    nextMessageId += 1;
    return {
      update_id: nextUpdateId,
      message: {
        message_id: nextMessageId,
        date: Math.floor(Date.now() / 1000),
        chat: { id: userId, type: 'private', first_name: firstName },
        from: { id: userId, is_bot: false, first_name: firstName, username: `topup_${userId}` },
        text,
        entities: text.startsWith('/')
          ? [{ offset: 0, length: text.split(' ')[0]!.length, type: 'bot_command' }]
          : undefined,
      },
    };
  }

  function makeCallbackUpdate(userId: number, data: string, messageId = 30_000): Update {
    nextUpdateId += 1;
    return {
      update_id: nextUpdateId,
      callback_query: {
        id: `cbq-${nextUpdateId}`,
        from: { id: userId, is_bot: false, first_name: 'TopupUser', username: `topup_${userId}` },
        chat_instance: `ci-${userId}`,
        data,
        message: {
          message_id: messageId,
          date: Math.floor(Date.now() / 1000),
          chat: { id: userId, type: 'private', first_name: 'TopupUser' },
          text: 'previous screen',
        },
      },
    };
  }

  async function sendWebhook(update: Update) {
    return ctx.app.inject({
      method: 'POST',
      url: '/webhooks/telegram/customer',
      headers: {
        'x-telegram-bot-api-secret-token': WEBHOOK_SECRET,
      },
      payload: update,
    });
  }

  function getLastMessageCall() {
    const msgs = apiCalls.filter(
      (c) => c.method === 'sendMessage' || c.method === 'editMessageText',
    );
    return msgs[msgs.length - 1];
  }

  beforeAll(async () => {
    ctx = await createTestApiApp({
      env: {
        CUSTOMER_BOT_TOKEN: BOT_TOKEN,
        CUSTOMER_BOT_WEBHOOK_SECRET: WEBHOOK_SECRET,
        BOT_MODE: 'webhook',
        BINANCE_RO_API_KEY: 'e2e-binance-key',
        BINANCE_RO_API_SECRET: 'e2e-binance-secret',
        BINANCE_API_BASE_URL: 'https://api.binance.com',
        BYBIT_RO_API_KEY: 'e2e-bybit-key',
        BYBIT_RO_API_SECRET: 'e2e-bybit-secret',
        BYBIT_API_BASE_URL: 'https://api.bybit.com',
      },
    });

    customerBotService = ctx.app.get(CustomerBotService);
    usersService = ctx.app.get(UsersService);
    settingsService = ctx.app.get(SettingsService);
    paymentsService = ctx.app.get(PaymentsService);
    depositModel = ctx.app.get<Model<Deposit>>(getModelToken(Deposit.name));
    redis = ctx.app.get('REDIS_CLIENT');

    await depositModel.syncIndexes();

    const bot = customerBotService.getBot();
    expect(bot).not.toBeNull();

    const interceptor: Transformer = async (_prev, method, payload) => {
      const recordPayload = (payload ?? {}) as Record<string, unknown>;
      apiCalls.push({ method, payload: recordPayload });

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
          chat: { id: chatId, type: 'private', first_name: 'TopupUser' },
          text: String(recordPayload.text ?? ''),
        },
      } as never;
    };

    bot!.api.config.use(interceptor);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = new URL(String(input));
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
        throw new Error(`Unexpected external fetch URL in test: ${String(input)}`);
      }),
    );

    const staffService = ctx.app.get(StaffService);
    const createdStaff = await staffService.create(
      {
        email: 'topup-mgr@dsdukan.local',
        name: 'Topup Manager',
        password: 'ManagerPassword123!',
        role: StaffRole.MANAGER,
        customPermissions: [],
        isActive: true,
      },
      staffActor,
    );
    staffActor = { staffId: createdStaff.id, staffEmail: createdStaff.email };

    const categoriesService = ctx.app.get(CategoriesService);
    const productsService = ctx.app.get(ProductsService);
    const packagesService = ctx.app.get(PackagesService);

    const cat = await categoriesService.create(
      {
        name: 'Gift Cards',
        slug: 'gift-cards',
        fallbackEmoji: '🎁',
        sortOrder: 1,
        isActive: true,
      },
      staffActor,
    );
    const prod = await productsService.create(
      {
        categoryId: cat.id,
        name: 'Steam Gift',
        slug: 'steam-gift',
        description: 'Instant Steam code',
        fallbackEmoji: '🎮',
        productType: ProductType.DIGITAL_STOCK,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: true,
        inputSchema: [],
        isActive: true,
        sortOrder: 1,
      },
      staffActor,
    );
    const pkg = await packagesService.create(
      {
        productId: prod.id,
        name: '$10 Steam',
        fallbackEmoji: '💵',
        price: '10.0000',
        costPrice: '8.0000',
        minQuantity: 1,
        maxQuantity: 5,
        isActive: true,
        sortOrder: 1,
      },
      staffActor,
    );
    testPkgId = pkg.id;

    // Seed stock item via StockService
    const { StockService } = await import('../src/modules/stock/stock.service');
    const stockService = ctx.app.get(StockService);
    await stockService.bulkUpload({ packageId: pkg.id, items: ['STEAM-1234-ABCD'] }, staffActor);
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await ctx?.close();
  });

  beforeEach(async () => {
    apiCalls.length = 0;
    mockedBinanceTxs = [];
    mockedBybitRows = [];
    await settingsService.updateSettings(
      {
        maintenanceMode: false,
        maintenanceMessage: '',
        minDepositUsdt: '2.0000',
        binanceNoteGraceMinutes: 120,
        depositLookbackHours: 24,
        binancePayId: 'BINANCE-PAY-888111',
        bybitUid: 'BYBIT-UID-777222',
        bep20ReceivingAddress: '0x1111111111111111111111111111111111111111',
      },
      staffActor,
    );
  });

  it('exposes topup:home on Home, Wallet, and Shortfall, wallet:deposits:1 on Wallet, and renders only configured gateways', async () => {
    await sendWebhook(makeTextUpdate(userATgId, '/start', 'Alice'));
    const homeMarkup = getLastMessageCall()!.payload.reply_markup as InlineKeyboardMarkup;
    const homeBtns = flattenKeyboardButtons(homeMarkup);
    expect(homeBtns.find((b) => b.callback_data === 'topup:home')?.text).toContain('Top Up Wallet');
    expect(flattenCallbackData(homeMarkup)).not.toContain('topup:coming_soon');

    await sendWebhook(makeCallbackUpdate(userATgId, 'wallet:home'));
    const walletMarkup = getLastMessageCall()!.payload.reply_markup as InlineKeyboardMarkup;
    expect(flattenCallbackData(walletMarkup)).toContain('topup:home');
    expect(flattenCallbackData(walletMarkup)).toContain('wallet:deposits:1');
    expect(
      flattenKeyboardButtons(walletMarkup).find((b) => b.callback_data === 'wallet:deposits:1')?.text,
    ).toContain('Deposit History');

    // Shortfall screen exposes topup:home
    await sendWebhook(makeCallbackUpdate(userATgId, `qty:${testPkgId}:1`));
    const shortfallCall = getLastMessageCall()!;
    expect(String(shortfallCall.payload.text)).toContain('10.0000 USDT');
    expect(
      flattenCallbackData(shortfallCall.payload.reply_markup as InlineKeyboardMarkup),
    ).toContain('topup:home');

    // Only Binance Pay configured -> only Binance button rendered
    await settingsService.updateSettings(
      {
        binancePayId: 'BINANCE-ONLY-999',
        bybitUid: '',
        bep20ReceivingAddress: '',
      },
      staffActor,
    );

    await sendWebhook(makeCallbackUpdate(userATgId, 'topup:home'));
    const partialCall = getLastMessageCall()!;
    expect(String(partialCall.payload.text)).toContain('0.0000 USDT');
    expect(String(partialCall.payload.text)).toContain('2.0000 USDT');
    const partialCallbacks = flattenCallbackData(
      partialCall.payload.reply_markup as InlineKeyboardMarkup,
    );
    expect(partialCallbacks).toContain('topup:method:BINANCE_PAY_RO');
    expect(partialCallbacks).not.toContain('topup:method:BYBIT_PAY_RO');
    expect(partialCallbacks).not.toContain('topup:method:BEP20_USDT');

    // All three configured + legacy topup:coming_soon alias routes to live topup:home
    await settingsService.updateSettings(
      {
        binancePayId: 'BINANCE-PAY-888111',
        bybitUid: 'BYBIT-UID-777222',
        bep20ReceivingAddress: '0x1111111111111111111111111111111111111111',
      },
      staffActor,
    );
    await sendWebhook(makeCallbackUpdate(userATgId, 'topup:coming_soon'));
    const allCall = getLastMessageCall()!;
    expect(String(allCall.payload.text)).toContain('Top Up Wallet');
    const allCallbacks = flattenCallbackData(allCall.payload.reply_markup as InlineKeyboardMarkup);
    expect(allCallbacks).toContain('topup:method:BINANCE_PAY_RO');
    expect(allCallbacks).toContain('topup:method:BYBIT_PAY_RO');
    expect(allCallbacks).toContain('topup:method:BEP20_USDT');
  });

  it('runs Binance Pay flow: creates PENDING deposit with DEP- note + 2h grace and verifies 2-step Order ID fallback', async () => {
    const userA = (await usersService.findByTelegramId(String(userATgId)))!;

    const res = await sendWebhook(makeCallbackUpdate(userATgId, 'topup:method:BINANCE_PAY_RO'));
    expect(res.statusCode).toBe(200);

    const msgCall = getLastMessageCall()!;
    const text = String(msgCall.payload.text);
    expect(text).toContain('BINANCE-PAY-888111');
    expect(text).toMatch(/DEP-[A-F0-9]{6}/);
    expect(text).toContain('2h');

    const markup = msgCall.payload.reply_markup as InlineKeyboardMarkup;
    const fallbackCb = flattenCallbackData(markup).find((c) => c.startsWith('topup:binance:fallback:'));
    expect(fallbackCb).toBeDefined();
    const depositId = fallbackCb!.split(':')[3]!;

    const createdDeposit = await depositModel.findById(depositId).exec();
    expect(createdDeposit).not.toBeNull();
    expect(createdDeposit!.status).toBe(DepositStatus.PENDING);
    expect(createdDeposit!.method).toBe(DepositMethod.BINANCE_PAY_RO);

    // Cancel flow test first
    await sendWebhook(makeCallbackUpdate(userATgId, fallbackCb!));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Order ID');
    await sendWebhook(makeCallbackUpdate(userATgId, 'topup:cancel'));
    expect(String(getLastMessageCall()!.payload.text)).toContain('cancelled');
    const cancelledSess = JSON.parse((await redis.get(`tg:sess:customer:${userATgId}`))!);
    expect(cancelledSess.step).toBe('IDLE');
    expect(cancelledSess.pendingDeposit).toBeNull();

    // Enter 2-step fallback FSM
    await sendWebhook(makeCallbackUpdate(userATgId, fallbackCb!));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Order ID');

    await sendWebhook(makeTextUpdate(userATgId, 'BN-ORD-1001'));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Sender Binance ID');

    mockedBinanceTxs = [
      {
        transactionId: 'BN-TX-1001',
        orderId: 'BN-ORD-1001',
        transactionTime: Date.now() - 60_000,
        amount: '12.50009',
        currency: 'USDT',
        note: null,
        payerInfo: { binanceId: 'SENDER-BN-42' },
      },
    ];

    await sendWebhook(makeTextUpdate(userATgId, 'SENDER-BN-42'));
    const creditedText = String(getLastMessageCall()!.payload.text);
    expect(creditedText).toContain('12.5000 USDT');
    expect(creditedText).toContain(createdDeposit!.depositCode);

    const updatedUserA = await usersService.findById(userA.id);
    expect(updatedUserA.walletBalance).toBe('12.5000');

    const postSess = JSON.parse((await redis.get(`tg:sess:customer:${userATgId}`))!);
    expect(postSess.step).toBe('IDLE');
    expect(postSess.pendingDeposit).toBeNull();
  });

  it('runs Bybit Pay 2-step FSM, credits wallet, and updates Deposit History', async () => {
    const userA = (await usersService.findByTelegramId(String(userATgId)))!;

    await sendWebhook(makeCallbackUpdate(userATgId, 'topup:method:BYBIT_PAY_RO'));
    const msgCall = getLastMessageCall()!;
    expect(String(msgCall.payload.text)).toContain('BYBIT-UID-777222');

    const submitCb = flattenCallbackData(msgCall.payload.reply_markup as InlineKeyboardMarkup).find(
      (c) => c.startsWith('topup:bybit:submit:'),
    );
    expect(submitCb).toBeDefined();

    await sendWebhook(makeCallbackUpdate(userATgId, submitCb!));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Bybit UID');

    await sendWebhook(makeTextUpdate(userATgId, 'BYBIT-SENDER-99'));
    expect(String(getLastMessageCall()!.payload.text)).toContain('TxID');

    mockedBybitRows = [
      {
        txID: 'BYBIT-TX-5001',
        fromMemberId: 'BYBIT-SENDER-99',
        coin: 'USDT',
        amount: '7.2500',
        status: 2,
        createdTime: Date.now() - 60_000,
      },
    ];

    await sendWebhook(makeTextUpdate(userATgId, 'BYBIT-TX-5001'));
    const creditedText = String(getLastMessageCall()!.payload.text);
    expect(creditedText).toContain('7.2500 USDT');
    expect(creditedText).toContain('19.7500 USDT');

    const updatedUserA = await usersService.findById(userA.id);
    expect(updatedUserA.walletBalance).toBe('19.7500');

    await sendWebhook(makeCallbackUpdate(userATgId, 'wallet:deposits:1'));
    const historyText = String(getLastMessageCall()!.payload.text);
    expect(historyText).toContain('Deposit History');
    expect(historyText).toContain('Binance Pay');
    expect(historyText).toContain('Bybit Pay');
    expect(historyText).toContain('12.5000 USDT');
    expect(historyText).toContain('7.2500 USDT');
    expect(historyText).toContain('✅');
  });

  it('runs BEP-20 flow: validates txHash inline, transitions to CONFIRMING, rejects duplicate hash, and paginates Deposit History with PENDING resume & EXCEPTION details', async () => {
    const userA = (await usersService.findByTelegramId(String(userATgId)))!;

    await sendWebhook(makeCallbackUpdate(userATgId, 'topup:method:BEP20_USDT'));
    const msgCall = getLastMessageCall()!;
    const msgText = String(msgCall.payload.text);
    expect(msgText).toContain('0x1111111111111111111111111111111111111111');
    expect(msgText).toContain('BSC (BEP-20)');
    expect(msgText).toContain('USDT');
    expect(msgText).toContain(String(BSC_MIN_CONFIRMATIONS));

    const submitCb = flattenCallbackData(msgCall.payload.reply_markup as InlineKeyboardMarkup).find(
      (c) => c.startsWith('topup:bep20:submit:'),
    );
    expect(submitCb).toBeDefined();
    const depositId = submitCb!.split(':')[3]!;

    await sendWebhook(makeCallbackUpdate(userATgId, submitCb!));

    // Step 1/2: invalid sender wallet address re-prompts inline without clearing session
    await sendWebhook(makeTextUpdate(userATgId, 'not-a-wallet'));
    const invalidWalletCall = getLastMessageCall()!;
    expect(String(invalidWalletCall.payload.text)).toContain('0x');
    expect(
      flattenCallbackData(invalidWalletCall.payload.reply_markup as InlineKeyboardMarkup),
    ).toContain('topup:cancel');
    const sessAfterInvalidWallet = JSON.parse((await redis.get(`tg:sess:customer:${userATgId}`))!);
    expect(sessAfterInvalidWallet.step).toBe('TOPUP_BEP20_SENDER_ADDRESS');
    expect(sessAfterInvalidWallet.pendingDeposit?.depositId).toBe(depositId);

    // Valid mixed-case sender wallet advances to Step 2/2 (TOPUP_BEP20_TX_HASH)
    const senderWalletMixed = `0x${'Aa'.repeat(20)}`;
    const senderWalletLower = `0x${'aa'.repeat(20)}`;
    await sendWebhook(makeTextUpdate(userATgId, senderWalletMixed));
    const sessAfterValidWallet = JSON.parse((await redis.get(`tg:sess:customer:${userATgId}`))!);
    expect(sessAfterValidWallet.step).toBe('TOPUP_BEP20_TX_HASH');
    expect(sessAfterValidWallet.pendingDeposit?.senderAccountId).toBe(senderWalletLower);

    // Step 2/2: invalid txHash re-prompts inline without clearing session
    await sendWebhook(makeTextUpdate(userATgId, 'not-a-valid-hash'));
    const invalidCall = getLastMessageCall()!;
    expect(String(invalidCall.payload.text)).toContain('0x');
    expect(
      flattenCallbackData(invalidCall.payload.reply_markup as InlineKeyboardMarkup),
    ).toContain('topup:cancel');
    const sessAfterInvalid = JSON.parse((await redis.get(`tg:sess:customer:${userATgId}`))!);
    expect(sessAfterInvalid.step).toBe('TOPUP_BEP20_TX_HASH');
    expect(sessAfterInvalid.pendingDeposit?.depositId).toBe(depositId);

    // Valid txHash transitions deposit to CONFIRMING with both txHash and senderAccountId persisted
    const validHash = `0x${'ab'.repeat(32)}`;
    await sendWebhook(makeTextUpdate(userATgId, validHash));
    const confirmingText = String(getLastMessageCall()!.payload.text);
    expect(confirmingText).toContain(DepositStatus.CONFIRMING);
    expect(confirmingText).toContain(String(BSC_MIN_CONFIRMATIONS));
    expect(confirmingText).toContain(senderWalletLower);

    const confirmingDep = await depositModel.findById(depositId).exec();
    expect(confirmingDep!.status).toBe(DepositStatus.CONFIRMING);
    expect(confirmingDep!.txHash).toBe(validHash);
    expect(confirmingDep!.senderAccountId).toBe(senderWalletLower);

    // Second BEP-20 deposit submitting duplicate hash receives already-claimed notice
    await sendWebhook(makeCallbackUpdate(userATgId, 'topup:method:BEP20_USDT'));
    const secondSubmitCb = flattenCallbackData(
      getLastMessageCall()!.payload.reply_markup as InlineKeyboardMarkup,
    ).find((c) => c.startsWith('topup:bep20:submit:'))!;
    await sendWebhook(makeCallbackUpdate(userATgId, secondSubmitCb));
    await sendWebhook(makeTextUpdate(userATgId, senderWalletLower));
    await sendWebhook(makeTextUpdate(userATgId, validHash));
    const dupText = String(getLastMessageCall()!.payload.text);
    expect(dupText.toLowerCase()).toContain('already been claimed');

    // Create extra deposits (including EXCEPTION) to verify 5-per-page pagination, EXCEPTION observedAmount/exceptionCode, and PENDING resume button
    const pendingDep = await paymentsService.createDepositIntent({
      userId: userA.id,
      method: DepositMethod.BINANCE_PAY_RO,
    });
    const excDep = await paymentsService.createDepositIntent({
      userId: userA.id,
      method: DepositMethod.BYBIT_PAY_RO,
    });
    await paymentsService.recordDepositException({
      depositId: excDep.id,
      exceptionCode: DepositExceptionCode.BELOW_MIN_DEPOSIT,
      exceptionReason: 'Below minimum deposit',
      observedAmount: '0.5000',
      notifyCustomer: false,
    });
    // Ensure >5 total deposits so page 2 exists, and include a Finance-reconciled historical exception
    // plus a genuine 2h grace-expired Binance deposit and a Finance-dismissed Binance deposit
    const reconciledHistDep = await paymentsService.createDepositIntent({
      userId: userA.id,
      method: DepositMethod.BYBIT_PAY_RO,
    });
    await paymentsService.recordDepositException({
      depositId: reconciledHistDep.id,
      exceptionCode: DepositExceptionCode.EXPIRED_LOOKBACK,
      exceptionReason: 'Old Bybit transfer reconciled manually',
      observedAmount: '3.0000',
      notifyCustomer: false,
    });
    await paymentsService.reconcileDeposit(
      reconciledHistDep.id,
      { action: 'CREDIT', amount: '3.0000', note: 'Approved old transfer' },
      staffActor,
    );

    const dismissedBinanceDep = await paymentsService.createDepositIntent({
      userId: userA.id,
      method: DepositMethod.BINANCE_PAY_RO,
    });
    await paymentsService.recordDepositException({
      depositId: dismissedBinanceDep.id,
      exceptionCode: DepositExceptionCode.NON_USDT_ASSET,
      exceptionReason: 'Wrong asset BUSD dismissed',
      observedAmount: '4.0000',
      notifyCustomer: false,
    });
    await paymentsService.reconcileDeposit(
      dismissedBinanceDep.id,
      { action: 'MARK_EXPIRED', note: 'Dismissed wrong asset' },
      staffActor,
    );

    const oldNow = new Date(Date.now() - 4 * 3_600_000);
    const graceExpiredBinanceDep = await paymentsService.createDepositIntent({
      userId: userA.id,
      method: DepositMethod.BINANCE_PAY_RO,
      now: oldNow,
    });
    await paymentsService.expireStaleBinanceDeposits(new Date());

    await sendWebhook(makeCallbackUpdate(userATgId, 'wallet:deposits:1'));
    const histPage1Call = getLastMessageCall()!;
    const histPage1Text = String(histPage1Call.payload.text);
    const histPage1Cbs = flattenCallbackData(
      histPage1Call.payload.reply_markup as InlineKeyboardMarkup,
    );
    expect(histPage1Text).toContain('Page 1/');
    expect(histPage1Text).toContain(DepositExceptionCode.BELOW_MIN_DEPOSIT);
    expect(histPage1Text).toContain('0.5000 USDT');
    expect(histPage1Text).toContain('⚠️');
    expect(histPage1Text).toContain('⏳');
    // Stale historical Exception: lines must NOT render on VERIFIED_CREDITED or EXPIRED deposits
    expect(histPage1Text).not.toContain(DepositExceptionCode.EXPIRED_LOOKBACK);
    expect(histPage1Text).not.toContain(DepositExceptionCode.NON_USDT_ASSET);
    // Resume button shown for PENDING on page 1, NOT Finance-dismissed EXPIRED
    expect(histPage1Cbs).toContain(`topup:binance:fallback:${pendingDep.id}`);
    expect(histPage1Cbs).not.toContain(`topup:binance:fallback:${dismissedBinanceDep.id}`);
    expect(histPage1Cbs).toContain('wallet:deposits:2');

    // Page 2 contains the older grace-expired Binance deposit AND shows its Verify resume button
    await sendWebhook(makeCallbackUpdate(userATgId, 'wallet:deposits:2'));
    const histPage2Call = getLastMessageCall()!;
    const histPage2Text = String(histPage2Call.payload.text);
    const histPage2Cbs = flattenCallbackData(
      histPage2Call.payload.reply_markup as InlineKeyboardMarkup,
    );
    expect(histPage2Text).toContain('Page 2/');
    expect(histPage2Text).toContain(graceExpiredBinanceDep.depositCode);
    expect(histPage2Cbs).toContain(`topup:binance:fallback:${graceExpiredBinanceDep.id}`);

    // Resuming the grace-expired Binance deposit via Deposit History Verify button succeeds
    await sendWebhook(
      makeCallbackUpdate(userATgId, `topup:binance:fallback:${graceExpiredBinanceDep.id}`),
    );
    expect(String(getLastMessageCall()!.payload.text)).toContain('Order ID');
    await sendWebhook(makeTextUpdate(userATgId, 'BN-ORD-GRACE-RESUME'));
    mockedBinanceTxs = [
      {
        transactionId: 'BN-TX-GRACE-RESUME',
        orderId: 'BN-ORD-GRACE-RESUME',
        transactionTime: Date.now() - 120_000,
        amount: '6.0000',
        currency: 'USDT',
        note: null,
        payerInfo: { binanceId: 'SENDER-GRACE-1' },
      },
    ];
    await sendWebhook(makeTextUpdate(userATgId, 'SENDER-GRACE-1'));
    expect(String(getLastMessageCall()!.payload.text)).toContain('6.0000 USDT');
    const graceAfter = await depositModel.findById(graceExpiredBinanceDep.id).exec();
    expect(graceAfter!.status).toBe(DepositStatus.VERIFIED_CREDITED);
  });

  it('blocks RESTRICTED/BLOCKED users and maintenanceMode === true from creating or submitting deposits', async () => {
    await sendWebhook(makeTextUpdate(userBTgId, '/start', 'Bob'));
    const userB = (await usersService.findByTelegramId(String(userBTgId)))!;

    // Create a pending deposit while ACTIVE so we can test mid-flow restriction & maintenance
    const activeDep = await paymentsService.createDepositIntent({
      userId: userB.id,
      method: DepositMethod.BEP20_USDT,
    });
    const beforeCount = await depositModel.countDocuments({ userId: new Types.ObjectId(userB.id) });

    // 1. RESTRICTED user blocked
    await usersService.updateStatus(
      userB.id,
      { status: UserStatus.RESTRICTED, restrictionReason: 'Compliance freeze' },
      staffActor,
    );

    await sendWebhook(makeCallbackUpdate(userBTgId, 'topup:home'));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Compliance freeze');

    await sendWebhook(makeCallbackUpdate(userBTgId, 'topup:method:BEP20_USDT'));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Compliance freeze');

    await sendWebhook(makeCallbackUpdate(userBTgId, `topup:bep20:submit:${activeDep.id}`));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Compliance freeze');
    expect(await depositModel.countDocuments({ userId: new Types.ObjectId(userB.id) })).toBe(
      beforeCount,
    );

    // 2. BLOCKED user blocked
    await usersService.updateStatus(
      userB.id,
      { status: UserStatus.BLOCKED, restrictionReason: 'Fraud ban' },
      staffActor,
    );
    await sendWebhook(makeCallbackUpdate(userBTgId, 'topup:method:BINANCE_PAY_RO'));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Fraud ban');

    // 3. Restore ACTIVE, enter BEP-20 Sender -> TxHash FSM, then enable maintenanceMode === true -> mid-FSM and callback actions blocked cleanly
    await usersService.updateStatus(userB.id, { status: UserStatus.ACTIVE }, staffActor);
    await sendWebhook(makeCallbackUpdate(userBTgId, `topup:bep20:submit:${activeDep.id}`));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Sender');
    await sendWebhook(makeTextUpdate(userBTgId, `0x${'bb'.repeat(20)}`));
    expect(String(getLastMessageCall()!.payload.text)).toContain('TxHash');

    await settingsService.updateSettings(
      { maintenanceMode: true, maintenanceMessage: 'Gateway maintenance in progress' },
      staffActor,
    );

    // Mid-FSM text submit is blocked during maintenance without mutating deposit
    await sendWebhook(makeTextUpdate(userBTgId, `0x${'cc'.repeat(32)}`));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Gateway maintenance in progress');
    const depStillPending = await depositModel.findById(activeDep.id).exec();
    expect(depStillPending!.status).toBe(DepositStatus.PENDING);

    await sendWebhook(makeCallbackUpdate(userBTgId, 'topup:home'));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Gateway maintenance in progress');

    await sendWebhook(makeCallbackUpdate(userBTgId, 'topup:method:BINANCE_PAY_RO'));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Gateway maintenance in progress');
  });
});
