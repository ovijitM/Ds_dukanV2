import {
  FulfillmentMode,
  InputFieldType,
  OrderBotStatus,
  OrderStatus,
  ProductType,
  StaffRole,
  TicketStatus,
  TicketTopic,
} from '@dsdukan/shared';
import { getModelToken } from '@nestjs/mongoose';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { GrammyError, type Transformer } from 'grammy';
import type { Update } from 'grammy/types';
import { Model, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AesGcmService } from '../src/common/crypto/aes-gcm.service';
import { CustomerBotService } from '../src/modules/bots/customer-bot/customer-bot.service';
import { OrderBotRegistryService } from '../src/modules/bots/order-bots/order-bot-registry.service';
import { OrderBotTelegramClient } from '../src/modules/bots/order-bots/order-bot-telegram.client';
import { OrderBot } from '../src/modules/bots/order-bots/schemas/order-bot.schema';
import { InMemoryFulfillmentQueueTransport } from '../src/modules/fulfillment/fulfillment-queue.service';
import { FulfillmentService } from '../src/modules/fulfillment/fulfillment.service';
import { FULFILLMENT_QUEUE_TRANSPORT, FULFILLMENT_SLA_WARNING } from '../src/modules/fulfillment/fulfillment.types';
import { ManualFulfillmentService } from '../src/modules/fulfillment/manual-fulfillment.service';
import { InMemoryNotificationTransport } from '../src/modules/notifications/notifications.service';
import { NOTIFICATION_TRANSPORT } from '../src/modules/notifications/notifications.types';
import { OrdersService } from '../src/modules/orders/orders.service';
import { ReferralsService } from '../src/modules/referrals/referrals.service';
import { Order } from '../src/modules/orders/schemas/order.schema';
import { StaffService } from '../src/modules/staff/staff.service';
import { SupportService } from '../src/modules/support/support.service';
import { UsersService } from '../src/modules/users/users.service';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

type InjectResponse = Awaited<ReturnType<NestFastifyApplication['inject']>>;

interface CapturedBotCall {
  bot: string;
  method: string;
  payload: Record<string, unknown>;
}

const CUSTOMER_BOT_TOKEN = '123456789:GATE4_CUSTOMER_BOT_SECRET_TOKEN_XYZ';
const BOT_A_TOKEN = '222222222:AAH_order_bot_alpha_token_12345678';
const BOT_B_TOKEN = '333333333:AAH_order_bot_beta_token_876543210';

function getCookieHeader(res: InjectResponse): string {
  return res.cookies
    .filter((c) => Boolean(c.value))
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

describe('Phase 4 Verification Gate 4 (Multi-Order-Bots, AUTO_API, MANUAL_GROUP, Support E2E)', () => {
  let ctx: TestApiContext;
  let customerBotService: CustomerBotService;
  let orderBotRegistry: OrderBotRegistryService;
  let orderBotTelegram: OrderBotTelegramClient;
  let fulfillmentService: FulfillmentService;
  let manualFulfillment: ManualFulfillmentService;
  let ordersService: OrdersService;
  let supportService: SupportService;
  let usersService: UsersService;
  let staffService: StaffService;
  let aesGcm: AesGcmService;
  let notificationTransport: InMemoryNotificationTransport;
  let fulfillmentQueueTransport: InMemoryFulfillmentQueueTransport;
  let orderModel: Model<Order>;
  let orderBotModel: Model<OrderBot>;

  const botCalls: CapturedBotCall[] = [];
  let nextUpdateId = 80_000;
  let nextMessageId = 90_000;
  let blockDmForTgId: string | null = null;

  let mediaMode: 'OK' | 'TIMEOUT' = 'OK';
  const originalFetch = globalThis.fetch;

  let superAdminCookie: string;
  let managerCookie: string;
  let operator1Cookie: string;
  let supportCookie: string;

  let operator1StaffId: string;
  let operator2StaffId: string;
  let managerStaffId: string;

  let botAId: string;
  let botBId: string;
  let groupAId: string;
  let groupBId: string;
  let pubgAutoPkgId: string;
  let pubgManualPkgId: string;
  let yallaManualPkgId: string;

  let customerUserId: string;
  let customerOtherUserId: string;
  let referrerUserId: string;

  const OP1_TG = '700100101';
  const OP2_TG = '700100102';
  const MGR_TG = '700100199';
  const CUSTOMER_TG = '800200201';
  const CUSTOMER2_TG = '800200202';
  const REFERRER_TG = '800200299';

  function installBotInterceptor(
    botLabel: string,
    bot: { api: { config: { use: (t: Transformer) => void } } },
  ) {
    bot.api.config.use(async (_prev, method, payload) => {
      const rec = (payload ?? {}) as Record<string, unknown>;
      botCalls.push({ bot: botLabel, method, payload: rec });
      if (method === 'sendMessage' && blockDmForTgId && String(rec.chat_id) === blockDmForTgId) {
        throw new GrammyError(
          "Call to 'sendMessage' failed! (403: Forbidden: bot can't initiate conversation with a user)",
          { ok: false, error_code: 403, description: "Forbidden: bot can't initiate conversation with a user" },
          'sendMessage',
          rec,
        );
      }
      if (method === 'sendMessage') {
        const msgId = (nextMessageId += 1);
        return {
          ok: true,
          result: {
            message_id: msgId,
            date: Math.floor(Date.now() / 1000),
            chat: { id: Number(rec.chat_id) || 1, type: 'private' },
            text: String(rec.text ?? ''),
          },
        } as never;
      }
      return { ok: true, result: true } as never;
    });
  }

  async function loginAs(email: string, password: string): Promise<string> {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password },
    });
    expect(res.statusCode).toBe(200);
    return getCookieHeader(res);
  }

  async function sendCustomerCallback(tgId: string, data: string): Promise<void> {
    const update: Update = {
      update_id: (nextUpdateId += 1),
      callback_query: {
        id: `cb_${nextUpdateId}`,
        from: { id: Number(tgId), is_bot: false, first_name: 'Buyer', username: 'buyer_tg' },
        chat_instance: `ci_${tgId}`,
        data,
        message: {
          message_id: 500,
          date: Math.floor(Date.now() / 1000),
          chat: { id: Number(tgId), type: 'private', first_name: 'Buyer' },
          text: 'menu',
        },
      },
    };
    await customerBotService.processUpdate(update);
  }

  async function sendCustomerText(tgId: string, text: string): Promise<void> {
    const update: Update = {
      update_id: (nextUpdateId += 1),
      message: {
        message_id: (nextMessageId += 1),
        date: Math.floor(Date.now() / 1000),
        chat: { id: Number(tgId), type: 'private', first_name: 'Buyer' },
        from: { id: Number(tgId), is_bot: false, first_name: 'Buyer', username: 'buyer_tg' },
        text,
        ...(text.startsWith('/')
          ? { entities: [{ type: 'bot_command' as const, offset: 0, length: text.split(' ')[0]!.length }] }
          : {}),
      },
    };
    await customerBotService.processUpdate(update);
  }

  async function sendCustomerPhoto(tgId: string, fileId: string, caption: string): Promise<void> {
    const update: Update = {
      update_id: (nextUpdateId += 1),
      message: {
        message_id: (nextMessageId += 1),
        date: Math.floor(Date.now() / 1000),
        chat: { id: Number(tgId), type: 'private', first_name: 'Buyer' },
        from: { id: Number(tgId), is_bot: false, first_name: 'Buyer', username: 'buyer_tg' },
        photo: [
          {
            file_id: fileId,
            file_unique_id: `uniq_${fileId}`,
            width: 800,
            height: 600,
            file_size: 1024,
          },
        ],
        caption,
      },
    };
    await customerBotService.processUpdate(update);
  }

  beforeAll(async () => {
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/getFile?')) {
        if (mediaMode === 'TIMEOUT') throw new Error('AbortError: timed out');
        return new Response(JSON.stringify({ ok: true, result: { file_path: 'photos/receipt.jpg' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/file/bot')) {
        if (mediaMode === 'TIMEOUT') throw new Error('AbortError: timed out');
        return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        });
      }
      return originalFetch(input);
    }) as typeof fetch;

    ctx = await createTestApiApp({
      env: {
        BOT_MODE: 'webhook',
        API_PUBLIC_URL: 'https://dukan2.dsdukan.cloud',
        ADMIN_PUBLIC_URL: 'https://dukan2.dsdukan.cloud',
        CUSTOMER_BOT_TOKEN,
        AUTO_API_MAX_POLLS: '2',
        AUTO_API_POLL_DELAY_MS: '10',
      },
    });

    customerBotService = ctx.app.get(CustomerBotService);
    orderBotRegistry = ctx.app.get(OrderBotRegistryService);
    orderBotTelegram = ctx.app.get(OrderBotTelegramClient);
    fulfillmentService = ctx.app.get(FulfillmentService);
    manualFulfillment = ctx.app.get(ManualFulfillmentService);
    ordersService = ctx.app.get(OrdersService);
    supportService = ctx.app.get(SupportService);
    usersService = ctx.app.get(UsersService);
    staffService = ctx.app.get(StaffService);
    aesGcm = ctx.app.get(AesGcmService);
    notificationTransport = ctx.app.get(NOTIFICATION_TRANSPORT);
    fulfillmentQueueTransport = ctx.app.get(FULFILLMENT_QUEUE_TRANSPORT);
    orderModel = ctx.app.get(getModelToken(Order.name));
    orderBotModel = ctx.app.get(getModelToken(OrderBot.name));

    // Stub external Telegram API calls on OrderBotTelegramClient
    vi.spyOn(orderBotTelegram, 'getMe').mockImplementation(async (token) => {
      if (token === BOT_A_TOKEN) return { id: 222222222, username: 'pubg_order_bot' };
      if (token === BOT_B_TOKEN) return { id: 333333333, username: 'yalla_order_bot' };
      return { id: 444444444, username: 'rotated_order_bot' };
    });
    vi.spyOn(orderBotTelegram, 'setWebhook').mockResolvedValue(undefined);
    vi.spyOn(orderBotTelegram, 'deleteWebhook').mockResolvedValue(undefined);
    vi.spyOn(orderBotTelegram, 'sendTestMessage').mockResolvedValue(undefined);

    const customerBot = customerBotService.getBot();
    expect(customerBot).not.toBeNull();
    installBotInterceptor('customer', customerBot!);

    const seedActor = { staffId: new Types.ObjectId().toString(), staffEmail: 'seed@gate4.test' };

    // Seed staff roles
    await staffService.create(
      {
        email: 'admin@gate4.test',
        password: 'Password123!',
        name: 'Super Admin',
        role: StaffRole.SUPER_ADMIN,
        telegramUserId: '700100100',
        customPermissions: [],
        isActive: true,
      },
      seedActor,
    );
    const mgr = await staffService.create(
      {
        email: 'manager@gate4.test',
        password: 'Password123!',
        name: 'Desk Manager',
        role: StaffRole.MANAGER,
        telegramUserId: MGR_TG,
        customPermissions: [],
        isActive: true,
      },
      seedActor,
    );
    managerStaffId = mgr.id;
    const op1 = await staffService.create(
      {
        email: 'op1@gate4.test',
        password: 'Password123!',
        name: 'Operator One',
        role: StaffRole.OPERATOR,
        telegramUserId: OP1_TG,
        operatorAutoRefundCap: '20.0000',
        customPermissions: [],
        isActive: true,
      },
      seedActor,
    );
    operator1StaffId = op1.id;
    const op2 = await staffService.create(
      {
        email: 'op2@gate4.test',
        password: 'Password123!',
        name: 'Operator Two',
        role: StaffRole.OPERATOR,
        telegramUserId: OP2_TG,
        operatorAutoRefundCap: '10.0000',
        customPermissions: [],
        isActive: true,
      },
      seedActor,
    );
    operator2StaffId = op2.id;
    await staffService.create(
      {
        email: 'support@gate4.test',
        password: 'Password123!',
        name: 'Support Agent',
        role: StaffRole.SUPPORT,
        customPermissions: [],
        isActive: true,
      },
      seedActor,
    );

    superAdminCookie = await loginAs('admin@gate4.test', 'Password123!');
    managerCookie = await loginAs('manager@gate4.test', 'Password123!');
    operator1Cookie = await loginAs('op1@gate4.test', 'Password123!');
    supportCookie = await loginAs('support@gate4.test', 'Password123!');

    // Configure settings with Staff Support Group chat ID
    const patchSettings = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/v1/settings',
      headers: { cookie: superAdminCookie },
      payload: {
        staffSupportGroupChatId: '-100999888777',
        maxOpenTicketsPerUser: 3,
        manualSlaMinutes: 20,
      },
    });
    expect(patchSettings.statusCode).toBe(200);

    // Register referrer + customers and fund primary customer wallet
    const refRes = await usersService.registerOrLoad({
      telegramId: REFERRER_TG,
      username: 'ref_user',
      firstName: 'Ref',
    });
    referrerUserId = refRes.user.id;

    const custRes = await usersService.registerOrLoad(
      { telegramId: CUSTOMER_TG, username: 'buyer_tg', firstName: 'Buyer' },
      refRes.user.referralCode,
    );
    customerUserId = custRes.user.id;

    const cust2Res = await usersService.registerOrLoad({
      telegramId: CUSTOMER2_TG,
      username: 'buyer2_tg',
      firstName: 'Other',
    });
    customerOtherUserId = cust2Res.user.id;

    const fundRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/wallet/adjustments',
      headers: { cookie: superAdminCookie },
      payload: {
        userId: customerUserId,
        direction: 'CREDIT',
        amount: '500.0000',
        note: 'Gate 4 test funds',
        idempotencyKey: 'gate4-seed-fund',
      },
    });
    expect(fundRes.statusCode).toBe(201);
  }, 60_000);

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    await ctx?.close();
  });

  it('1. registers >=2 Order Bots + >=2 Fulfillment Groups, verifies encrypted tokens & constant-time webhook auth with initialized grammY bot', async () => {
    const createBotA = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/order-bots',
      headers: { cookie: superAdminCookie },
      payload: { name: 'PUBG Desk Bot', token: BOT_A_TOKEN },
    });
    expect(createBotA.statusCode).toBe(201);
    const botA = createBotA.json();
    expect(botA.status).toBe(OrderBotStatus.ACTIVE);
    expect(botA.tokenEncrypted).toBeUndefined();
    expect(botA.token).toBeUndefined();
    botAId = botA.id;

    const createBotB = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/order-bots',
      headers: { cookie: superAdminCookie },
      payload: { name: 'Yalla Desk Bot', token: BOT_B_TOKEN },
    });
    expect(createBotB.statusCode).toBe(201);
    botBId = createBotB.json().id;

    // Verify encrypted at rest & runtime bot is pre-initialized for webhooks
    const rawDocA = await orderBotModel.findById(botAId).exec();
    expect(rawDocA).not.toBeNull();
    expect(rawDocA!.tokenEncrypted).not.toContain(BOT_A_TOKEN);
    expect(aesGcm.decrypt(rawDocA!.tokenEncrypted)).toBe(BOT_A_TOKEN);

    const runtimeA = orderBotRegistry.getRuntimeBot(botAId);
    const runtimeB = orderBotRegistry.getRuntimeBot(botBId);
    expect(runtimeA?.bot.isInited()).toBe(true);
    expect(runtimeB?.bot.isInited()).toBe(true);
    installBotInterceptor('botA', runtimeA!.bot);
    installBotInterceptor('botB', runtimeB!.bot);

    // Webhook secret validation: wrong secret -> 401; valid secret -> 200 (and handleUpdate does NOT throw Bot not initialized!)
    const badWebhook = await ctx.app.inject({
      method: 'POST',
      url: `/webhooks/telegram/order-bot/${botAId}`,
      headers: { 'x-telegram-bot-api-secret-token': 'wrong-secret' },
      payload: { update_id: 10001 },
    });
    expect(badWebhook.statusCode).toBe(401);

    const secretA = aesGcm.decrypt(rawDocA!.webhookSecretEncrypted);
    const goodWebhook = await ctx.app.inject({
      method: 'POST',
      url: `/webhooks/telegram/order-bot/${botAId}`,
      headers: { 'x-telegram-bot-api-secret-token': secretA },
      payload: { update_id: 10002 },
    });
    expect(goodWebhook.statusCode).toBe(200);

    // Create 2 categories + 2 fulfillment groups + 3 products (AUTO_API, PUBG Manual -> Group A, Yalla Manual -> Group B)
    const catGames = (
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/catalog/categories',
        headers: { cookie: superAdminCookie },
        payload: { name: 'Core Games', slug: 'core-games-g4', fallbackEmoji: '🎮', sortOrder: 1 },
      })
    ).json();

    const grpA = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/fulfillment-groups',
      headers: { cookie: managerCookie },
      payload: {
        name: 'Group A (PUBG)',
        orderBotId: botAId,
        telegramChatId: '-100111222333',
        assignedCategoryIds: [catGames.id],
      },
    });
    expect(grpA.statusCode).toBe(201);
    groupAId = grpA.json().id;

    const grpB = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/fulfillment-groups',
      headers: { cookie: managerCookie },
      payload: {
        name: 'Group B (Yalla)',
        orderBotId: botBId,
        telegramChatId: '-100444555666',
        assignedCategoryIds: [],
      },
    });
    expect(grpB.statusCode).toBe(201);
    groupBId = grpB.json().id;

    const pubgAutoProdRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: { cookie: superAdminCookie },
      payload: {
        categoryId: catGames.id,
        name: 'PUBG Auto Top-up',
        slug: 'pubg-auto-g4',
        fallbackEmoji: '🔫',
        productType: ProductType.API_TOPUP,
        fulfillmentMode: FulfillmentMode.AUTO_API,
        apiProviderConfig: {
          providerKey: 'pubg_mock',
          externalProductId: 'pubg_uc',
          supportsNicknameCheck: true,
        },
        inputSchema: [
          {
            key: 'player_id',
            label: 'Player ID',
            type: InputFieldType.TEXT,
            required: true,
            isSensitive: false,
            stepOrder: 1,
          },
        ],
        referralCommissionEnabled: true,
        autoRefundOnApiReject: true,
      },
    });
    expect(pubgAutoProdRes.statusCode).toBe(201);
    const pubgAutoProd = pubgAutoProdRes.json();

    const pubgAutoPkgRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/packages',
      headers: { cookie: superAdminCookie },
      payload: {
        productId: pubgAutoProd.id,
        name: '60 UC',
        fallbackEmoji: '💎',
        price: '10.0000',
        costPrice: '8.0000',
        apiPackageCode: 'PUBG_60',
        minQuantity: 1,
        maxQuantity: 1,
      },
    });
    expect(pubgAutoPkgRes.statusCode).toBe(201);
    pubgAutoPkgId = pubgAutoPkgRes.json().id;

    const pubgManualProdRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: { cookie: superAdminCookie },
      payload: {
        categoryId: catGames.id,
        name: 'PUBG Login Top-up',
        slug: 'pubg-manual-g4',
        fallbackEmoji: '🎯',
        productType: ProductType.MANUAL_DIRECT,
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
        fulfillmentGroupId: groupAId,
        inputSchema: [
          {
            key: 'account_email',
            label: 'Account Email',
            type: InputFieldType.TEXT,
            required: true,
            isSensitive: false,
            stepOrder: 1,
          },
          {
            key: 'account_password',
            label: 'Password',
            type: InputFieldType.TEXT,
            required: true,
            isSensitive: true,
            stepOrder: 2,
          },
        ],
        referralCommissionEnabled: true,
      },
    });
    expect(pubgManualProdRes.statusCode).toBe(201);
    const pubgManualProd = pubgManualProdRes.json();

    const pubgManualPkgRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/packages',
      headers: { cookie: superAdminCookie },
      payload: {
        productId: pubgManualProd.id,
        name: '325 UC Login',
        fallbackEmoji: '💎',
        price: '15.0000',
        costPrice: '12.0000',
        minQuantity: 1,
        maxQuantity: 1,
      },
    });
    expect(pubgManualPkgRes.statusCode).toBe(201);
    pubgManualPkgId = pubgManualPkgRes.json().id;

    const yallaManualProdRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: { cookie: superAdminCookie },
      payload: {
        categoryId: catGames.id,
        name: 'Yalla Login Top-up',
        slug: 'yalla-manual-g4',
        fallbackEmoji: '🎲',
        productType: ProductType.MANUAL_DIRECT,
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
        fulfillmentGroupId: groupBId,
        inputSchema: [
          {
            key: 'yalla_id',
            label: 'Yalla ID',
            type: InputFieldType.TEXT,
            required: true,
            isSensitive: false,
            stepOrder: 1,
          },
        ],
      },
    });
    expect(yallaManualProdRes.statusCode).toBe(201);
    const yallaManualProd = yallaManualProdRes.json();

    const yallaManualPkgRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/packages',
      headers: { cookie: superAdminCookie },
      payload: {
        productId: yallaManualProd.id,
        name: 'VIP Gold',
        fallbackEmoji: '👑',
        price: '35.0000',
        costPrice: '28.0000',
        minQuantity: 1,
        maxQuantity: 1,
      },
    });
    expect(yallaManualPkgRes.statusCode).toBe(201);
    yallaManualPkgId = yallaManualPkgRes.json().id;
  });

  it('2. executes AUTO_API nickname pre-check, success + 1% referral, explicit reject auto-refund, and ambiguous timeout poll/escalation', async () => {
    // Customer Bot nickname check: 0000000 -> NOT_FOUND blocks confirmation; 9999999 -> UNAVAILABLE warns & allows; valid -> FOUND
    await sendCustomerCallback(CUSTOMER_TG, `qty:${pubgAutoPkgId}:1`);
    await sendCustomerText(CUSTOMER_TG, '0000000');
    const lastNotFound = botCalls[botCalls.length - 1]!;
    expect(String(lastNotFound.payload.text)).toContain('Player Not Found');

    await sendCustomerText(CUSTOMER_TG, '9999999');
    const lastUnavailable = botCalls[botCalls.length - 1]!;
    expect(String(lastUnavailable.payload.text)).toContain('Nickname check unavailable right now');

    // Valid ID via Customer Bot checkout
    await sendCustomerCallback(CUSTOMER_TG, `qty:${pubgAutoPkgId}:1`);
    await sendCustomerText(CUSTOMER_TG, '5123456789');
    const lastFound = botCalls[botCalls.length - 1]!;
    expect(String(lastFound.payload.text)).toContain('DS_PUBG_5123456789');

    await sendCustomerCallback(CUSTOMER_TG, 'buy:confirm');
    const createdAuto = await orderModel.findOne({ 'customerInputsPlain.player_id': '5123456789' }).exec();
    expect(createdAuto).not.toBeNull();
    expect(createdAuto!.status).toBe(OrderStatus.PROCESSING_API);

    // Process AUTO_API success -> COMPLETED + externalApiRef + 1% profit referral payout (1% of $2.00 = 0.0200 USDT)
    await fulfillmentService.processApiOrder(createdAuto!.id);
    const completedAuto = await orderModel.findById(createdAuto!.id).exec();
    expect(completedAuto!.status).toBe(OrderStatus.COMPLETED);
    expect(completedAuto!.externalApiRef).toBe(`pubg_mock-${completedAuto!.orderCode}`);
    expect(completedAuto!.referralCommissionPaid).toBe(false);
    expect((await usersService.findById(referrerUserId)).walletBalance).toBe('0.0000');
    await ctx.app.get(ReferralsService).distributePendingWeeklyCommissions();
    expect((await orderModel.findById(createdAuto!.id).exec())!.referralCommissionPaid).toBe(true);
    const refUser = await usersService.findById(referrerUserId);
    expect(refUser.walletBalance).toBe('0.0200');

    // Explicit REJECTED (88888801) -> auto-refunds wallet
    const balBeforeReject = (await usersService.findById(customerUserId)).walletBalance;
    const rejectOrd = await ordersService.createOrder({
      userId: customerUserId,
      dto: {
        packageId: pubgAutoPkgId,
        quantity: 1,
        customerInputs: { player_id: '88888801' },
        idempotencyKey: 'gate4-api-reject',
      },
    });
    await fulfillmentService.processApiOrder(rejectOrd.order.id);
    const afterReject = await orderModel.findById(rejectOrd.order.id).exec();
    expect(afterReject!.status).toBe(OrderStatus.REFUNDED);
    expect((await usersService.findById(customerUserId)).walletBalance).toBe(balBeforeReject);

    // Transient timeout (88888802) -> stays PROCESSING_API, poll 1 succeeds
    const pollOkOrd = await ordersService.createOrder({
      userId: customerUserId,
      dto: {
        packageId: pubgAutoPkgId,
        quantity: 1,
        customerInputs: { player_id: '88888802' },
        idempotencyKey: 'gate4-api-poll-ok',
      },
    });
    await fulfillmentService.processApiOrder(pollOkOrd.order.id);
    expect((await orderModel.findById(pollOkOrd.order.id))!.status).toBe(OrderStatus.PROCESSING_API);
    await fulfillmentService.pollApiOrder(pollOkOrd.order.id, 1);
    expect((await orderModel.findById(pollOkOrd.order.id))!.status).toBe(OrderStatus.COMPLETED);

    // Persistent timeout (88888803) -> after max polls escalates to FAILED_PENDING_REFUND (never blind auto-refund!)
    const stuckOrd = await ordersService.createOrder({
      userId: customerUserId,
      dto: {
        packageId: pubgAutoPkgId,
        quantity: 1,
        customerInputs: { player_id: '88888803' },
        idempotencyKey: 'gate4-api-stuck',
      },
    });
    await fulfillmentService.processApiOrder(stuckOrd.order.id);
    await fulfillmentService.pollApiOrder(stuckOrd.order.id, 1);
    await fulfillmentService.pollApiOrder(stuckOrd.order.id, 2);
    expect((await orderModel.findById(stuckOrd.order.id))!.status).toBe(
      OrderStatus.FAILED_PENDING_REFUND,
    );
  });

  it('3. executes MANUAL_GROUP exclusive claim, 403 deep-link, CUSTOM Force Reply + customer ord:reply, unique SLA rescheduling, Manager reassign, cap escalation & 24h purge', async () => {
    // Place PUBG Manual (routes to Group A / Bot A) and Yalla Manual (routes to Group B / Bot B)
    const manualA = await ordersService.createOrder({
      userId: customerUserId,
      dto: {
        packageId: pubgManualPkgId,
        quantity: 1,
        customerInputs: { account_email: 'player@mail.com', account_password: 'TopSecretPassword!' },
        idempotencyKey: 'gate4-manual-a',
      },
    });
    expect(manualA.order.status).toBe(OrderStatus.QUEUED_MANUAL);
    const manualADoc = await orderModel.findById(manualA.order.id).exec();
    expect(manualADoc!.assignedGroupId?.toString()).toBe(groupAId);
    expect(manualADoc!.assignedOrderBotId?.toString()).toBe(botAId);

    const manualB = await ordersService.createOrder({
      userId: customerUserId,
      dto: {
        packageId: yallaManualPkgId,
        quantity: 1,
        customerInputs: { yalla_id: 'YALLA-9001' },
        idempotencyKey: 'gate4-manual-b',
      },
    });
    const manualBDoc = await orderModel.findById(manualB.order.id).exec();
    expect(manualBDoc!.assignedGroupId?.toString()).toBe(groupBId);
    expect(manualBDoc!.assignedOrderBotId?.toString()).toBe(botBId);

    // Dispatch order A to Group A
    await manualFulfillment.dispatchManualOrder(manualA.order.id);
    const afterDispatch = await orderModel.findById(manualA.order.id).exec();
    expect(afterDispatch!.groupMessageId).toBeTypeOf('number');

    // Simulate 403 on Op1 DM during claim race (Op1 wins lock, Op2 blocked)
    blockDmForTgId = OP1_TG;
    const [claim1, claim2] = await Promise.all([
      manualFulfillment.handleClaimCallback(botAId, OP1_TG, '@op1', manualA.order.id),
      manualFulfillment.handleClaimCallback(botAId, OP2_TG, '@op2', manualA.order.id),
    ]);
    blockDmForTgId = null;

    const winner = claim1.deepLink || claim1.ok ? claim1 : claim2;
    const loser = winner === claim1 ? claim2 : claim1;
    expect(loser.ok).toBe(false);
    expect(loser.alert).toContain('already claimed');

    // Ensure Op1 owns the order for deterministic assertions below
    const claimedDoc = await orderModel.findById(manualA.order.id).exec();
    expect(claimedDoc!.status).toBe(OrderStatus.IN_PROGRESS_MANUAL);
    const winnerTg = claimedDoc!.claimedByOperatorTelegramId!;
    const loserTg = winnerTg === OP1_TG ? OP2_TG : OP1_TG;
    if (winnerTg === OP1_TG) {
      expect(claim1.deepLink).toBe(`https://t.me/pubg_order_bot?start=cred_${manualA.order.id}`);
    }

    // Deep-link credential start: loser blocked, winner receives decrypted credentials
    const deniedCred = await manualFulfillment.handleCredentialDeepLinkStart(
      botAId,
      loserTg,
      manualA.order.id,
    );
    expect(deniedCred.ok).toBe(false);
    const okCred = await manualFulfillment.handleCredentialDeepLinkStart(
      botAId,
      winnerTg,
      manualA.order.id,
    );
    expect(okCred.ok).toBe(true);
    expect(okCred.html).toContain('TopSecretPassword!');

    // CUSTOM info prompt via Order Bot webhook (Force Reply -> text reply -> customer gets ord:reply button)
    const rawDocA = await orderBotModel.findById(botAId).exec();
    const secretA = aesGcm.decrypt(rawDocA!.webhookSecretEncrypted);

    const customBtnRes = await ctx.app.inject({
      method: 'POST',
      url: `/webhooks/telegram/order-bot/${botAId}`,
      headers: { 'x-telegram-bot-api-secret-token': secretA },
      payload: {
        update_id: (nextUpdateId += 1),
        callback_query: {
          id: `cb_custom_${nextUpdateId}`,
          from: { id: Number(winnerTg), is_bot: false, first_name: 'Op' },
          chat_instance: 'ci_op',
          data: `mord:otp_req:${manualA.order.id}:CUSTOM`,
          message: {
            message_id: afterDispatch!.groupMessageId!,
            date: Math.floor(Date.now() / 1000),
            chat: { id: -100111222333, type: 'supergroup' },
            text: 'card',
          },
        },
      },
    });
    expect(customBtnRes.statusCode).toBe(200);

    const customTextRes = await ctx.app.inject({
      method: 'POST',
      url: `/webhooks/telegram/order-bot/${botAId}`,
      headers: { 'x-telegram-bot-api-secret-token': secretA },
      payload: {
        update_id: (nextUpdateId += 1),
        message: {
          message_id: (nextMessageId += 1),
          date: Math.floor(Date.now() / 1000),
          chat: { id: -100111222333, type: 'supergroup' },
          from: { id: Number(winnerTg), is_bot: false, first_name: 'Op' },
          text: 'Please send your 6-digit login code',
        },
      },
    });
    expect(customTextRes.statusCode).toBe(200);

    // Customer received Main Bot DM with custom prompt and ord:reply:<orderId>
    const otpNotify = notificationTransport.records.find(
      (r) => r.metadata?.kind === 'ORDER_INFO_REQUEST' && r.metadata?.orderId === manualA.order.id,
    );
    expect(otpNotify).toBeDefined();
    expect(otpNotify!.html).toContain('Please send your 6-digit login code');

    // Customer clicks [📨 Reply for #<orderCode>] in Main Customer Bot (verifies toCustomerOrderView.awaitingCustomerInfo!)
    await sendCustomerCallback(CUSTOMER_TG, `ord:reply:${manualA.order.id}`);
    const promptMsg = botCalls[botCalls.length - 1]!;
    expect(String(promptMsg.payload.text)).toContain(`Reply for ${manualA.order.orderCode}`);

    // Customer sends OTP -> relayed to operator via per-bot notification queue + unique SLA warning rescheduled
    const slaJobsBefore = fulfillmentQueueTransport.records.filter(
      (r) => r.name === FULFILLMENT_SLA_WARNING && r.data.orderId === manualA.order.id,
    );
    await sendCustomerText(CUSTOMER_TG, '654321');
    const slaJobsAfter = fulfillmentQueueTransport.records.filter(
      (r) => r.name === FULFILLMENT_SLA_WARNING && r.data.orderId === manualA.order.id,
    );
    expect(slaJobsAfter.length).toBeGreaterThan(slaJobsBefore.length);
    expect(slaJobsAfter[slaJobsAfter.length - 1]!.data.scheduleKey).toBeDefined();

    const opRelay = notificationTransport.records.find(
      (r) => r.botId === botAId && r.metadata?.kind === 'ORDER_INFO_OPERATOR_RELAY',
    );
    expect(opRelay).toBeDefined();
    expect(opRelay!.html).toContain('654321');

    // Group order card update also displays the customer's reply directly in-place
    const groupCardAfterReply = [...notificationTransport.records]
      .reverse()
      .find(
        (r) =>
          r.botId === botAId &&
          r.metadata?.kind === 'ORDER_GROUP_CARD_UPDATE' &&
          r.metadata?.orderId === manualA.order.id,
      );
    expect(groupCardAfterReply).toBeDefined();
    expect(groupCardAfterReply!.html).toContain('Customer Reply : <code>654321</code>');

    // Clicking ord:reply on an order no longer awaiting info rejects cleanly
    await sendCustomerCallback(CUSTOMER_TG, `ord:reply:${manualA.order.id}`);
    expect(String(botCalls[botCalls.length - 1]!.payload.text)).toContain(
      'no longer waiting for information',
    );

    // Manager inline Telegram reassign (mord:reassign_to) & RBAC check on GET /orders/assignable-staff
    const opStaffListRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/orders/assignable-staff',
      headers: { cookie: operator1Cookie },
    });
    expect(opStaffListRes.statusCode).toBe(403);

    const mgrStaffListRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/orders/assignable-staff',
      headers: { cookie: managerCookie },
    });
    expect(mgrStaffListRes.statusCode).toBe(200);
    expect(mgrStaffListRes.json().length).toBeGreaterThanOrEqual(3);

    const reassignRes = await ctx.app.inject({
      method: 'POST',
      url: `/webhooks/telegram/order-bot/${botAId}`,
      headers: { 'x-telegram-bot-api-secret-token': secretA },
      payload: {
        update_id: (nextUpdateId += 1),
        callback_query: {
          id: `cb_reassign_${nextUpdateId}`,
          from: { id: Number(MGR_TG), is_bot: false, first_name: 'Manager' },
          chat_instance: 'ci_mgr',
          data: `mord:reassign_to:${manualA.order.id}:${operator1StaffId}`,
          message: {
            message_id: afterDispatch!.groupMessageId!,
            date: Math.floor(Date.now() / 1000),
            chat: { id: -100111222333, type: 'supergroup' },
            text: 'card',
          },
        },
      },
    });
    expect(reassignRes.statusCode).toBe(200);
    expect((await orderModel.findById(manualA.order.id))!.claimedByStaffId).toBe(operator1StaffId);

    // Operator1 completes Order A (amount 15 <= cap, and delivers receipt)
    const completeRes = await manualFulfillment.handleCompleteCallback(botAId, OP1_TG, manualA.order.id);
    expect(completeRes.ok).toBe(true);
    expect((await orderModel.findById(manualA.order.id))!.status).toBe(OrderStatus.COMPLETED);

    // Operator1 claims Order B ($35 > $20 cap) and clicks Fail & Refund -> escalates to FAILED_PENDING_REFUND
    await manualFulfillment.dispatchManualOrder(manualB.order.id);
    await manualFulfillment.handleClaimCallback(botBId, OP1_TG, '@op1', manualB.order.id);
    const failOverCap = await manualFulfillment.handleFailAndRefundCallback(
      botBId,
      OP1_TG,
      manualB.order.id,
      'Provider region blocked',
    );
    expect(failOverCap.ok).toBe(true);
    expect(failOverCap.alert).toContain('exceeds your limit');
    expect((await orderModel.findById(manualB.order.id))!.status).toBe(
      OrderStatus.FAILED_PENDING_REFUND,
    );

    // 24h credential auto-purge nullifies customerInputsEncrypted while preserving deliveryDataEncrypted
    const oldDate = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await orderModel.collection.updateOne(
      { _id: new Types.ObjectId(manualA.order.id) },
      { $set: { updatedAt: oldDate, deliveryDataEncrypted: aesGcm.encrypt(JSON.stringify(['Delivered receipt'])) } },
    );
    const purgedCount = await fulfillmentService.purgeExpiredCustomerInputs();
    expect(purgedCount).toBeGreaterThanOrEqual(1);
    const purgedOrder = await orderModel.findById(manualA.order.id).exec();
    expect(purgedOrder!.customerInputsEncrypted).toBeNull();
    expect(purgedOrder!.customerInputsPurgedAt).not.toBeNull();
    expect(purgedOrder!.deliveryDataEncrypted).not.toBeNull();

    // Group SLA endpoint returns numeric stats
    const slaRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/fulfillment-groups/${groupAId}/sla`,
      headers: { cookie: managerCookie },
    });
    expect(slaRes.statusCode).toBe(200);
    expect(slaRes.json()).toHaveProperty('openCount');
  });

  it('4. executes Support max-3 cap, order ownership check, Customer Bot photo upload, Rich Alert, media proxy security, and staff reply DM', async () => {
    // Customer Bot /support multi-turn flow with photo attachment
    await sendCustomerText(CUSTOMER_TG, '/support');
    await sendCustomerCallback(CUSTOMER_TG, 'support:new');
    await sendCustomerCallback(CUSTOMER_TG, `support:topic:${TicketTopic.ORDER}`);
    await sendCustomerCallback(CUSTOMER_TG, 'support:link:skip');
    await sendCustomerPhoto(CUSTOMER_TG, 'PHOTO_GATE4_FILE_ID', 'Screenshot of issue');

    const t1List = await supportService.listUserTickets(customerUserId);
    expect(t1List.total).toBe(1);
    const ticket1 = t1List.items[0]!;
    expect(ticket1.messages[0]!.attachments[0]!.telegramFileId).toBe('PHOTO_GATE4_FILE_ID');

    // One-way Rich Alert sent to Staff Support Group with /support?ticketId=...
    const staffAlert = notificationTransport.records.find(
      (r) => r.chatId === '-100999888777' && r.html.includes(ticket1.ticketCode),
    );
    expect(staffAlert).toBeDefined();
    expect(staffAlert!.html).toContain(`/support?ticketId=${ticket1.id}`);

    // Create 2 more open tickets -> 3rd succeeds, 4th rejects with 409 Conflict
    const ticket2 = await supportService.createCustomerTicket(customerUserId, {
      topic: TicketTopic.DEPOSIT,
      message: 'Deposit question',
      attachments: [
        {
          telegramFileId: 'OTHER_TICKET_FILE_ID',
          mimeType: 'application/pdf',
          fileName: 'statement.pdf',
          mediaType: 'DOCUMENT',
        },
      ],
    });
    await supportService.createCustomerTicket(customerUserId, {
      topic: TicketTopic.OTHER,
      message: 'Third open ticket',
      attachments: [],
    });
    await expect(
      supportService.createCustomerTicket(customerUserId, {
        topic: TicketTopic.OTHER,
        message: 'Fourth should fail',
        attachments: [],
      }),
    ).rejects.toThrow(/limit/i);

    // Ownership check: linking another customer's order throws Forbidden
    const primaryOrder = (await ordersService.listByUser(customerUserId, 1, 1)).items[0]!;
    await expect(
      supportService.createCustomerTicket(customerOtherUserId, {
        topic: TicketTopic.ORDER,
        relatedOrderId: primaryOrder.id,
        message: 'Trying to link someone else order',
        attachments: [],
      }),
    ).rejects.toThrow(/not owned/i);

    // Media stream proxy security checks
    const okMedia = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/support/tickets/${ticket1.id}/attachments/PHOTO_GATE4_FILE_ID`,
      headers: { cookie: supportCookie },
    });
    expect(okMedia.statusCode).toBe(200);
    expect(okMedia.headers['x-content-type-options']).toBe('nosniff');
    expect(okMedia.headers['content-type']).toBe('image/jpeg');

    // Cross-ticket fileId rejected with 404
    const crossMedia = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/support/tickets/${ticket1.id}/attachments/OTHER_TICKET_FILE_ID`,
      headers: { cookie: supportCookie },
    });
    expect(crossMedia.statusCode).toBe(404);

    // Operator lacks SUPPORT_MANAGE -> 403
    const forbiddenMedia = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/support/tickets/${ticket1.id}/attachments/PHOTO_GATE4_FILE_ID`,
      headers: { cookie: operator1Cookie },
    });
    expect(forbiddenMedia.statusCode).toBe(403);

    // Timeout returns 503 without leaking bot token
    mediaMode = 'TIMEOUT';
    const timeoutMedia = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/support/tickets/${ticket1.id}/attachments/PHOTO_GATE4_FILE_ID`,
      headers: { cookie: supportCookie },
    });
    mediaMode = 'OK';
    expect(timeoutMedia.statusCode).toBe(503);
    expect(timeoutMedia.body).not.toContain(CUSTOMER_BOT_TOKEN);

    // Assignable staff endpoint works for SUPPORT role
    const assignableRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/support/tickets/assignable-staff',
      headers: { cookie: supportCookie },
    });
    expect(assignableRes.statusCode).toBe(200);
    expect(assignableRes.json().length).toBeGreaterThanOrEqual(2);

    // Staff replies -> Customer DM enqueued, NO loop back into Staff Support Group
    const groupAlertsBefore = notificationTransport.records.filter(
      (r) => r.chatId === '-100999888777',
    ).length;
    const replyRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/support/tickets/${ticket1.id}/reply`,
      headers: { cookie: supportCookie },
      payload: { text: 'We reviewed your screenshot and credited your account.', attachments: [] },
    });
    expect(replyRes.statusCode).toBe(201);
    const groupAlertsAfter = notificationTransport.records.filter(
      (r) => r.chatId === '-100999888777',
    ).length;
    expect(groupAlertsAfter).toBe(groupAlertsBefore);

    const dmToCustomer = notificationTransport.records.find(
      (r) => r.chatId === CUSTOMER_TG && r.metadata?.kind === 'SUPPORT_STAFF_REPLY',
    );
    expect(dmToCustomer).toBeDefined();
    expect(dmToCustomer!.html).toContain('We reviewed your screenshot');

    // Resolving one ticket frees a slot under max-3 cap
    const resolveRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/support/tickets/${ticket2.id}`,
      headers: { cookie: supportCookie },
      payload: { status: TicketStatus.RESOLVED },
    });
    expect(resolveRes.statusCode).toBe(200);
    const ticket4 = await supportService.createCustomerTicket(customerUserId, {
      topic: TicketTopic.OTHER,
      message: 'Allowed after resolve',
      attachments: [],
    });
    expect(ticket4.status).toBe(TicketStatus.OPEN);
    expect(managerStaffId).toBeTruthy();
    expect(operator2StaffId).toBeTruthy();
  });

  it('5. attaches collapsible quick menu reply keyboard on /start and provides inline Search Games & Player Name Check menus', async () => {
    const startIdx = botCalls.length;
    await sendCustomerText(CUSTOMER_TG, '/start');
    const startCalls = botCalls.slice(startIdx).filter((c) => c.bot === 'customer' && c.method === 'sendMessage');
    const quickMenuCall = startCalls.find((c) => {
      const rm = c.payload.reply_markup as Record<string, unknown> | undefined;
      return Boolean(rm && 'keyboard' in rm);
    });
    expect(quickMenuCall).toBeDefined();
    const quickMenuMarkup = quickMenuCall!.payload.reply_markup as Record<string, unknown>;
    expect(quickMenuMarkup.resize_keyboard).toBe(true);
    expect(quickMenuMarkup.is_persistent).toBe(false);

    const homeCall = startCalls.find((c) => {
      const rm = c.payload.reply_markup as Record<string, unknown> | undefined;
      return Boolean(rm && 'inline_keyboard' in rm);
    });
    expect(homeCall).toBeDefined();
    const homeMarkup = homeCall!.payload.reply_markup as {
      inline_keyboard: Array<Array<{ text: string; callback_data?: string }>>;
    };
    const homeCallbacks = homeMarkup.inline_keyboard.flat().map((b) => b.callback_data);
    expect(homeCallbacks).toContain('cat:search');
    expect(homeCallbacks).toContain('nick:home');

    // Tap inline "Search Games" button -> search "PUBG" -> returns matching products with package counts
    await sendCustomerCallback(CUSTOMER_TG, 'cat:search');
    await sendCustomerText(CUSTOMER_TG, 'PUBG');
    const searchMsg = botCalls[botCalls.length - 1]!;
    expect(String(searchMsg.payload.text)).toContain('Search Results for');
    expect(String(searchMsg.payload.text)).toContain('PUBG Auto Top-up');

    // Tap inline "Player Name Check" -> select PUBG Auto Top-up -> verify ID 5123456789
    await sendCustomerCallback(CUSTOMER_TG, 'nick:home');
    const nickMenu = botCalls[botCalls.length - 1]!;
    const nickMarkup = nickMenu.payload.reply_markup as { inline_keyboard: Array<Array<{ callback_data?: string }>> };
    const pubgNickCb = nickMarkup.inline_keyboard
      .flat()
      .map((b) => b.callback_data)
      .find((cb) => cb?.startsWith('nick:prod:'));
    expect(pubgNickCb).toBeDefined();
    await sendCustomerCallback(CUSTOMER_TG, pubgNickCb!);
    await sendCustomerText(CUSTOMER_TG, '5123456789');
    const nickResult = botCalls[botCalls.length - 1]!;
    expect(String(nickResult.payload.text)).toContain('Player Verified');
    expect(String(nickResult.payload.text)).toContain('DS_PUBG_5123456789');
  });
});
