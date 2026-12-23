import {
  FulfillmentMode,
  InputFieldType,
  OrderStatus,
  ProductType,
  StaffRole,
} from '@dsdukan/shared';
import { getModelToken } from '@nestjs/mongoose';
import type { Transformer } from 'grammy';
import type { Update } from 'grammy/types';
import { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AesGcmService } from '../src/common/crypto/aes-gcm.service';
import { CustomerBotService } from '../src/modules/bots/customer-bot/customer-bot.service';
import { FulfillmentGroupsService } from '../src/modules/bots/order-bots/fulfillment-groups.service';
import { OrderBotRegistryService } from '../src/modules/bots/order-bots/order-bot-registry.service';
import { OrderBotTelegramClient } from '../src/modules/bots/order-bots/order-bot-telegram.client';
import { OrderBot } from '../src/modules/bots/order-bots/schemas/order-bot.schema';
import { CategoriesService } from '../src/modules/catalog/categories.service';
import { PackagesService } from '../src/modules/catalog/packages.service';
import { ProductsService } from '../src/modules/catalog/products.service';
import { ManualFulfillmentService } from '../src/modules/fulfillment/manual-fulfillment.service';
import { InMemoryNotificationTransport } from '../src/modules/notifications/notifications.service';
import { NOTIFICATION_TRANSPORT } from '../src/modules/notifications/notifications.types';
import { OrdersService } from '../src/modules/orders/orders.service';
import { Order } from '../src/modules/orders/schemas/order.schema';
import { SettingsService } from '../src/modules/settings/settings.service';
import { StaffService } from '../src/modules/staff/staff.service';
import { UsersService } from '../src/modules/users/users.service';
import { WalletService } from '../src/modules/wallet/wallet.service';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

interface CapturedGroupMessage {
  method: string;
  payload: Record<string, unknown>;
}

const CUSTOMER_BOT_TOKEN = '123456789:QR_FLOW_CUSTOMER_BOT_TOKEN_TEST';
const ORDER_BOT_TOKEN = '555555555:AAH_qr_order_bot_token_123456789';

describe('Order Bot Formatted Cards, 1-Order Worker Lock, Failure Reasons & Multi-Step QR Flow (E2E)', () => {
  let ctx: TestApiContext;
  let customerBotService: CustomerBotService;
  let orderBotRegistry: OrderBotRegistryService;
  let orderBotTelegram: OrderBotTelegramClient;
  let fulfillmentGroups: FulfillmentGroupsService;
  let manualFulfillment: ManualFulfillmentService;
  let notificationTransport: InMemoryNotificationTransport;
  let ordersService: OrdersService;
  let settingsService: SettingsService;
  let staffService: StaffService;
  let usersService: UsersService;
  let walletService: WalletService;
  let categoriesService: CategoriesService;
  let productsService: ProductsService;
  let packagesService: PackagesService;
  let aesGcm: AesGcmService;
  let orderModel: Model<Order>;
  let orderBotModel: Model<OrderBot>;

  const groupCalls: CapturedGroupMessage[] = [];
  const customerBotCalls: CapturedGroupMessage[] = [];
  let nextUpdateId = 9000;
  let nextMessageId = 500;

  let orderBotId: string;
  let orderBotSecret: string;
  let mlbbPkgId: string;
  let qrPkgId: string;
  let customerUserId: string;
  const CUSTOMER_TG = '770001';
  const OP1_TG = '770101';
  const OP2_TG = '770102';
  const ADMIN_ACTOR = { staffId: 'seed-admin', staffEmail: 'admin@dsdukan.local' };

  async function sendOrderBotWebhook(payload: Record<string, unknown>) {
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/webhooks/telegram/order-bot/${orderBotId}`,
      headers: { 'x-telegram-bot-api-secret-token': orderBotSecret },
      payload: {
        update_id: (nextUpdateId += 1),
        ...payload,
      },
    });
    expect(res.statusCode).toBe(200);
    return res;
  }

  async function sendCustomerCallback(data: string) {
    const update: Update = {
      update_id: (nextUpdateId += 1),
      callback_query: {
        id: `cb_cust_${nextUpdateId}`,
        from: {
          id: Number(CUSTOMER_TG),
          is_bot: false,
          first_name: 'Buyer',
          username: 'dsdukan',
        },
        chat_instance: 'ci_cust',
        data,
        message: {
          message_id: (nextMessageId += 1),
          date: Math.floor(Date.now() / 1000),
          chat: { id: Number(CUSTOMER_TG), type: 'private', first_name: 'Buyer' },
          text: 'qr',
        },
      },
    };
    await customerBotService.processUpdate(update);
  }

  beforeAll(async () => {
    ctx = await createTestApiApp({
      env: {
        BOT_MODE: 'webhook',
        API_PUBLIC_URL: 'https://api.test.local',
        CUSTOMER_BOT_TOKEN,
      },
    });

    customerBotService = ctx.app.get(CustomerBotService);
    orderBotRegistry = ctx.app.get(OrderBotRegistryService);
    orderBotTelegram = ctx.app.get(OrderBotTelegramClient);
    fulfillmentGroups = ctx.app.get(FulfillmentGroupsService);
    manualFulfillment = ctx.app.get(ManualFulfillmentService);
    notificationTransport = ctx.app.get(NOTIFICATION_TRANSPORT);
    ordersService = ctx.app.get(OrdersService);
    settingsService = ctx.app.get(SettingsService);
    staffService = ctx.app.get(StaffService);
    usersService = ctx.app.get(UsersService);
    walletService = ctx.app.get(WalletService);
    categoriesService = ctx.app.get(CategoriesService);
    productsService = ctx.app.get(ProductsService);
    packagesService = ctx.app.get(PackagesService);
    aesGcm = ctx.app.get(AesGcmService);
    orderModel = ctx.app.get(getModelToken(Order.name));
    orderBotModel = ctx.app.get(getModelToken(OrderBot.name));

    // Mock Customer Bot HTTP calls
    const customerBot = customerBotService.getBot();
    expect(customerBot).not.toBeNull();
    const customerTransformer: Transformer = async (_prev, method, payload) => {
      customerBotCalls.push({ method, payload: payload as Record<string, unknown> });
      if (method === 'answerCallbackQuery') return { ok: true, result: true } as never;
      return {
        ok: true,
        result: {
          message_id: (nextMessageId += 1),
          date: Math.floor(Date.now() / 1000),
          chat: { id: Number(CUSTOMER_TG), type: 'private' },
          text: 'ok',
        },
      } as never;
    };
    customerBot!.api.config.use(customerTransformer);

    // Mock Order Bot Telegram registration client
    vi.spyOn(orderBotTelegram, 'getMe').mockResolvedValue({
      id: 555555555,
      username: 'ds_order_bot',
      firstName: 'DS Order Bot',
    });
    vi.spyOn(orderBotTelegram, 'setWebhook').mockResolvedValue(undefined);
    vi.spyOn(orderBotTelegram, 'deleteWebhook').mockResolvedValue(undefined);

    const createdBot = await orderBotRegistry.createBot(
      { name: 'DS Order Bot', token: ORDER_BOT_TOKEN },
      {
        ...ADMIN_ACTOR,
        name: 'Seed Admin',
        role: StaffRole.SUPER_ADMIN,
        permissions: [],
        email: ADMIN_ACTOR.staffEmail,
      },
    );
    orderBotId = createdBot.id;
    const rawBotDoc = await orderBotModel.findById(orderBotId).exec();
    orderBotSecret = aesGcm.decrypt(rawBotDoc!.webhookSecretEncrypted);

    const runtime = orderBotRegistry.getRuntimeBot(orderBotId);
    expect(runtime).not.toBeNull();
    const orderBotTransformer: Transformer = async (_prev, method, payload) => {
      groupCalls.push({ method, payload: payload as Record<string, unknown> });
      if (method === 'answerCallbackQuery') return { ok: true, result: true } as never;
      return {
        ok: true,
        result: {
          message_id: (nextMessageId += 1),
          date: Math.floor(Date.now() / 1000),
          chat: { id: -100777888999, type: 'supergroup' },
          text: 'ok',
        },
      } as never;
    };
    runtime!.bot.api.config.use(orderBotTransformer);

    // Mock downloading QR photo from Telegram file API
    vi.spyOn(orderBotRegistry, 'downloadBotFileBase64').mockResolvedValue(
      Buffer.from('fake-qr-jpeg-bytes').toString('base64'),
    );

    // Create 2 active operators
    await staffService.create(
      {
        email: 'ovijit@dsdukan.local',
        name: 'ovijit',
        password: 'OpPassword123!',
        role: StaffRole.OPERATOR,
        telegramUserId: OP1_TG,
        operatorAutoRefundCap: '100.0000',
        customPermissions: [],
        isActive: true,
      },
      ADMIN_ACTOR,
    );
    await staffService.create(
      {
        email: 'worker2@dsdukan.local',
        name: 'worker2',
        password: 'OpPassword123!',
        role: StaffRole.OPERATOR,
        telegramUserId: OP2_TG,
        operatorAutoRefundCap: '100.0000',
        customPermissions: [],
        isActive: true,
      },
      ADMIN_ACTOR,
    );

    // Create customer & fund wallet
    const { user: customer } = await usersService.registerOrLoad({
      telegramId: CUSTOMER_TG,
      username: 'dsdukan',
      firstName: 'DS Buyer',
    });
    customerUserId = customer.id;
    await walletService.adminAdjust(
      {
        userId: customerUserId,
        direction: 'CREDIT',
        amount: '200.0000',
        idempotencyKey: 'qr-flow-seed-fund',
        note: 'Test funds',
      },
      ADMIN_ACTOR,
    );

    // Create Mobile Legends (Myanmar) & PUBG Mobile Login QR (Huawei) products
    const mlbbCat = await categoriesService.create(
      { name: 'Mobile Legends Bang Bang', slug: 'mlbb-test', fallbackEmoji: '•', sortOrder: 1, isActive: true },
      ADMIN_ACTOR,
    );
    const mlbbProduct = await productsService.create(
      {
        categoryId: mlbbCat.id,
        name: 'Mobile Legends (Myanmar)',
        slug: 'mlbb-myanmar-test',
        description: '',
        fallbackEmoji: '•',
        sortOrder: 1,
        productType: ProductType.MANUAL_DIRECT,
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: false,
        inputSchema: [
          { key: 'uid', label: 'Game UID', type: InputFieldType.TEXT, required: true, isSensitive: false, stepOrder: 1 },
          { key: 'server_id', label: 'Server ID', type: InputFieldType.TEXT, required: true, isSensitive: false, stepOrder: 2 },
        ],
        isActive: true,
      },
      ADMIN_ACTOR,
    );
    const mlbbPkg = await packagesService.create(
      {
        productId: mlbbProduct.id,
        name: '404 Diamonds',
        fallbackEmoji: '•',
        sortOrder: 1,
        price: '5.2000',
        costPrice: '4.5000',
        minQuantity: 1,
        maxQuantity: 1,
        isActive: true,
      },
      ADMIN_ACTOR,
    );
    mlbbPkgId = mlbbPkg.id;

    const pubgQrCat = await categoriesService.create(
      { name: 'PUBG Mobile', slug: 'pubg-qr-test', fallbackEmoji: '•', sortOrder: 2, isActive: true },
      ADMIN_ACTOR,
    );
    const qrProduct = await productsService.create(
      {
        categoryId: pubgQrCat.id,
        name: 'PUBG Mobile Login QR (Huawei)',
        slug: 'pubg-mobile-login-qr-huawei-test',
        description: '',
        fallbackEmoji: '•',
        sortOrder: 1,
        productType: ProductType.MANUAL_DIRECT,
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: false,
        inputSchema: [],
        isActive: true,
      },
      ADMIN_ACTOR,
    );
    const qrPkg = await packagesService.create(
      {
        productId: qrProduct.id,
        name: '325 UC',
        fallbackEmoji: '•',
        sortOrder: 1,
        price: '4.0000',
        costPrice: '3.5000',
        minQuantity: 1,
        maxQuantity: 1,
        isActive: true,
      },
      ADMIN_ACTOR,
    );
    qrPkgId = qrPkg.id;

    // Bind fulfillment group covering both products
    await fulfillmentGroups.createGroup(
      {
        name: 'MOBILE LEGENDS BANG BANG',
        telegramChatId: '-100777888999',
        orderBotId,
        assignedCategoryIds: [mlbbCat.id, pubgQrCat.id],
        assignedProductIds: [mlbbProduct.id, qrProduct.id],
        isActive: true,
      },
      ADMIN_ACTOR,
    );
  });

  afterAll(async () => {
    delete process.env.CUSTOMER_BOT_TOKEN;
    await ctx.close();
  });

  it('formats group order cards with sequential numbers, enforces 1-order-per-worker lock, and supports WRONG UID & OTHER REASON refunds', async () => {
    // Create 2 MLBB orders
    const order1Res = await ordersService.createOrder({
      userId: customerUserId,
      dto: {
        packageId: mlbbPkgId,
        quantity: 1,
        customerInputs: { uid: '5276623312', server_id: '2091' },
        idempotencyKey: 'mlbb-order-1',
      },
      customerMessageId: 4401,
    });
    const order2Res = await ordersService.createOrder({
      userId: customerUserId,
      dto: {
        packageId: mlbbPkgId,
        quantity: 1,
        customerInputs: { uid: '999000111', server_id: '8812' },
        idempotencyKey: 'mlbb-order-2',
      },
    });

    await manualFulfillment.dispatchManualOrder(order1Res.order.id);
    const sentCard1 = groupCalls.filter((c) => c.method === 'sendMessage').at(-1);
    expect(sentCard1).toBeDefined();
    const card1Text = String(sentCard1!.payload.text);
    expect(card1Text).toContain(`Order ID : <code>${order1Res.order.orderCode}</code>`);
    expect(card1Text).toContain('Order From : <code>@dsdukan</code>');
    expect(card1Text).toContain('Processed By : <code>Waiting to claim</code>');
    expect(card1Text).toContain('Game UID/ID : <code>5276623312</code>');
    expect(card1Text).toContain('Game Server ID : <code>2091</code>');
    expect(card1Text).toContain('Package : <code>404 Diamonds</code>');
    expect(card1Text).toContain('Region : <code>MYANMAR</code>');
    expect(card1Text).toContain('<b>Status:</b> Order Queued');

    await manualFulfillment.dispatchManualOrder(order2Res.order.id);
    const sentCard2 = groupCalls.filter((c) => c.method === 'sendMessage').at(-1);
    expect(String(sentCard2!.payload.text)).toContain(
      `Order ID : <code>${order2Res.order.orderCode}</code>`,
    );

    // Op1 claims Order 1
    const claim1 = await manualFulfillment.handleClaimCallback(
      orderBotId,
      OP1_TG,
      '@ovijit',
      order1Res.order.id,
    );
    expect(claim1.ok).toBe(true);

    // Customer's single order card is edited in place from Order Queued -> Order Processing
    const customerStatusUpdate = notificationTransport.records
      .filter(
        (r) =>
          r.metadata?.kind === 'ORDER_STATUS_LIVE_UPDATE' &&
          r.metadata?.orderId === order1Res.order.id,
      )
      .at(-1);
    expect(customerStatusUpdate).toBeDefined();
    expect(customerStatusUpdate!.action).toBe('editMessageText');
    expect(customerStatusUpdate!.messageId).toBe(4401);
    expect(customerStatusUpdate!.html).toContain('Order Processing');
    expect(customerStatusUpdate!.html).toContain('Status:</b> Processing');

    // Op2 cannot claim Order 1 (already claimed)
    const claim1ByOp2 = await manualFulfillment.handleClaimCallback(
      orderBotId,
      OP2_TG,
      '@worker2',
      order1Res.order.id,
    );
    expect(claim1ByOp2.ok).toBe(false);
    expect(claim1ByOp2.alert).toContain('already claimed');

    // Op1 cannot claim Order 2 while Order 1 is still active (1-order-at-a-time worker limit)
    const claim2ByOp1Blocked = await manualFulfillment.handleClaimCallback(
      orderBotId,
      OP1_TG,
      '@ovijit',
      order2Res.order.id,
    );
    expect(claim2ByOp1Blocked.ok).toBe(false);
    expect(claim2ByOp1Blocked.alert).toContain('already have an active claimed order');

    // Updated group card shows By @ovijit and COMPLETED / WRONG UID / ERROR / OTHER REASON buttons
    const cardUpdate1 = notificationTransport.records
      .filter((r) => r.metadata?.kind === 'ORDER_GROUP_CARD_UPDATE' && r.metadata?.orderId === order1Res.order.id)
      .at(-1);
    expect(cardUpdate1).toBeDefined();
    expect(cardUpdate1!.html).toContain('Processed By : <code>@ovijit</code>');
    expect(cardUpdate1!.html).toContain('<b>Status:</b> Order Processing');
    const serializedMarkup = JSON.stringify(cardUpdate1!.extra?.reply_markup ?? {});
    expect(serializedMarkup).toContain('COMPLETED');
    expect(serializedMarkup).toContain('WRONG UID');
    expect(serializedMarkup).toContain('ERROR');
    expect(serializedMarkup).toContain('OTHER REASON');

    // Op1 clicks WRONG UID via webhook -> refunds Order 1 with reason "Wrong UID / Account ID"
    const order1Doc = await orderModel.findById(order1Res.order.id).exec();
    await sendOrderBotWebhook({
      callback_query: {
        id: 'cb_wrong_uid',
        from: { id: Number(OP1_TG), is_bot: false, first_name: 'ovijit', username: 'ovijit' },
        chat_instance: 'ci_op1',
        data: `mord:fail_wrong_uid:${order1Res.order.id}`,
        message: {
          message_id: order1Doc!.groupMessageId!,
          date: Math.floor(Date.now() / 1000),
          chat: { id: -100777888999, type: 'supergroup' },
          text: 'card',
        },
      },
    });
    const refunded1 = await orderModel.findById(order1Res.order.id).exec();
    expect(refunded1!.status).toBe(OrderStatus.REFUNDED);

    // Now Op1 is free to claim Order 2!
    const claim2ByOp1 = await manualFulfillment.handleClaimCallback(
      orderBotId,
      OP1_TG,
      '@ovijit',
      order2Res.order.id,
    );
    expect(claim2ByOp1.ok).toBe(true);

    // Op1 clicks OTHER REASON -> bot asks for reason -> Op1 replies -> Order 2 refunded with custom reason
    const order2Doc = await orderModel.findById(order2Res.order.id).exec();
    await sendOrderBotWebhook({
      callback_query: {
        id: 'cb_other_reason',
        from: { id: Number(OP1_TG), is_bot: false, first_name: 'ovijit', username: 'ovijit' },
        chat_instance: 'ci_op1',
        data: `mord:fail_other:${order2Res.order.id}`,
        message: {
          message_id: order2Doc!.groupMessageId!,
          date: Math.floor(Date.now() / 1000),
          chat: { id: -100777888999, type: 'supergroup' },
          text: 'card',
        },
      },
    });
    await sendOrderBotWebhook({
      message: {
        message_id: (nextMessageId += 1),
        date: Math.floor(Date.now() / 1000),
        chat: { id: -100777888999, type: 'supergroup' },
        from: { id: Number(OP1_TG), is_bot: false, first_name: 'ovijit', username: 'ovijit' },
        text: 'Region server under maintenance',
      },
    });
    const refunded2 = await orderModel.findById(order2Res.order.id).exec();
    expect(refunded2!.status).toBe(OrderStatus.REFUNDED);
    const cardUpdate2 = notificationTransport.records
      .filter((r) => r.metadata?.kind === 'ORDER_GROUP_CARD_UPDATE' && r.metadata?.orderId === order2Res.order.id)
      .at(-1);
    expect(cardUpdate2!.html).toContain('Region server under maintenance');
  });

  it('executes full multi-step PUBG QR Login flow: claim -> staff sends QR -> customer expires & requests new QR -> staff resends -> customer clicks Scan Done -> staff completes', async () => {
    const qrOrderRes = await ordersService.createOrder({
      userId: customerUserId,
      dto: {
        packageId: qrPkgId,
        quantity: 1,
        customerInputs: {},
        idempotencyKey: 'pubg-qr-order-1',
      },
    });

    await manualFulfillment.dispatchManualOrder(qrOrderRes.order.id);
    const claimRes = await manualFulfillment.handleClaimCallback(
      orderBotId,
      OP1_TG,
      '@ovijit',
      qrOrderRes.order.id,
    );
    expect(claimRes.ok).toBe(true);

    // Card includes "Send QR Code" button for QR Login products
    const claimedCard = notificationTransport.records
      .filter((r) => r.metadata?.kind === 'ORDER_GROUP_CARD_UPDATE' && r.metadata?.orderId === qrOrderRes.order.id)
      .at(-1);
    expect(JSON.stringify(claimedCard!.extra?.reply_markup ?? {})).toContain('Send QR Code');

    const qrDoc = await orderModel.findById(qrOrderRes.order.id).exec();

    // 1. Staff taps "Send QR Code"
    await sendOrderBotWebhook({
      callback_query: {
        id: 'cb_qr_send_1',
        from: { id: Number(OP1_TG), is_bot: false, first_name: 'ovijit', username: 'ovijit' },
        chat_instance: 'ci_op1',
        data: `mord:qr_send:${qrOrderRes.order.id}`,
        message: {
          message_id: qrDoc!.groupMessageId!,
          date: Math.floor(Date.now() / 1000),
          chat: { id: -100777888999, type: 'supergroup' },
          text: 'card',
        },
      },
    });

    // 2. Staff uploads QR photo to Order Bot
    await sendOrderBotWebhook({
      message: {
        message_id: (nextMessageId += 1),
        date: Math.floor(Date.now() / 1000),
        chat: { id: -100777888999, type: 'supergroup' },
        from: { id: Number(OP1_TG), is_bot: false, first_name: 'ovijit', username: 'ovijit' },
        photo: [
          { file_id: 'small_qr_id', file_unique_id: 'u1', width: 90, height: 90 },
          { file_id: 'large_qr_id_1', file_unique_id: 'u2', width: 800, height: 800 },
        ],
      },
    });

    // Customer receives sendPhoto notification with Scan Done & QR Expired buttons
    const qrPhotoJobs = notificationTransport.records.filter(
      (r) => r.metadata?.kind === 'ORDER_QR_CODE_SENT' && r.metadata?.orderId === qrOrderRes.order.id,
    );
    expect(qrPhotoJobs).toHaveLength(1);
    expect(qrPhotoJobs[0]!.action).toBe('sendPhoto');
    expect(qrPhotoJobs[0]!.photoBase64).toBe(Buffer.from('fake-qr-jpeg-bytes').toString('base64'));
    const qrPhotoMarkup = JSON.stringify(qrPhotoJobs[0]!.extra?.reply_markup ?? {});
    expect(qrPhotoMarkup).toContain(`ord:qr_done:${qrOrderRes.order.id}`);
    expect(qrPhotoMarkup).toContain(`ord:qr_expired:${qrOrderRes.order.id}`);

    // 3. Customer taps "QR Expired — New QR" in Customer Bot
    await sendCustomerCallback(`ord:qr_expired:${qrOrderRes.order.id}`);
    expect((await orderModel.findById(qrOrderRes.order.id))!.qrStatus).toBe('QR_EXPIRED');
    const expiredNotify = notificationTransport.records.find(
      (r) => r.metadata?.kind === 'ORDER_QR_EXPIRED_REQUEST' && r.metadata?.orderId === qrOrderRes.order.id,
    );
    expect(expiredNotify).toBeDefined();
    expect(expiredNotify!.html).toContain('QR Expired');

    const cardAfterExpire = notificationTransport.records
      .filter((r) => r.metadata?.kind === 'ORDER_GROUP_CARD_UPDATE' && r.metadata?.orderId === qrOrderRes.order.id)
      .at(-1);
    expect(JSON.stringify(cardAfterExpire!.extra?.reply_markup ?? {})).toContain('Send New QR');

    // 4. Staff sends a fresh second QR photo
    await sendOrderBotWebhook({
      callback_query: {
        id: 'cb_qr_send_2',
        from: { id: Number(OP1_TG), is_bot: false, first_name: 'ovijit', username: 'ovijit' },
        chat_instance: 'ci_op1',
        data: `mord:qr_send:${qrOrderRes.order.id}`,
        message: {
          message_id: qrDoc!.groupMessageId!,
          date: Math.floor(Date.now() / 1000),
          chat: { id: -100777888999, type: 'supergroup' },
          text: 'card',
        },
      },
    });
    await sendOrderBotWebhook({
      message: {
        message_id: (nextMessageId += 1),
        date: Math.floor(Date.now() / 1000),
        chat: { id: -100777888999, type: 'supergroup' },
        from: { id: Number(OP1_TG), is_bot: false, first_name: 'ovijit', username: 'ovijit' },
        photo: [{ file_id: 'large_qr_id_2', file_unique_id: 'u3', width: 800, height: 800 }],
      },
    });
    expect(
      notificationTransport.records.filter(
        (r) => r.metadata?.kind === 'ORDER_QR_CODE_SENT' && r.metadata?.orderId === qrOrderRes.order.id,
      ),
    ).toHaveLength(2);

    // 5. Customer scans and taps "Scan Done"
    await sendCustomerCallback(`ord:qr_done:${qrOrderRes.order.id}`);
    const afterScanDoc = await orderModel.findById(qrOrderRes.order.id).exec();
    expect(afterScanDoc!.qrStatus).toBe('SCAN_DONE');
    expect(afterScanDoc!.awaitingCustomerInfo).toBe(false);

    const scanDoneNotify = notificationTransport.records.find(
      (r) => r.metadata?.kind === 'ORDER_QR_SCAN_DONE' && r.metadata?.orderId === qrOrderRes.order.id,
    );
    expect(scanDoneNotify).toBeDefined();
    expect(scanDoneNotify!.html).toContain('QR Scan Done');

    // 6. Staff taps COMPLETED -> Order marked COMPLETED
    await sendOrderBotWebhook({
      callback_query: {
        id: 'cb_qr_complete',
        from: { id: Number(OP1_TG), is_bot: false, first_name: 'ovijit', username: 'ovijit' },
        chat_instance: 'ci_op1',
        data: `mord:done:${qrOrderRes.order.id}`,
        message: {
          message_id: qrDoc!.groupMessageId!,
          date: Math.floor(Date.now() / 1000),
          chat: { id: -100777888999, type: 'supergroup' },
          text: 'card',
        },
      },
    });
    const finalOrder = await orderModel.findById(qrOrderRes.order.id).exec();
    expect(finalOrder!.status).toBe(OrderStatus.COMPLETED);

    // Verify every status transition updated the SAME group messageId via editMessageText (zero extra group cards)
    const qrGroupUpdates = notificationTransport.records.filter(
      (r) => r.metadata?.orderId === qrOrderRes.order.id && r.chatId === '-100777888999',
    );
    expect(qrGroupUpdates.length).toBeGreaterThanOrEqual(5);
    expect(qrGroupUpdates.every((r) => r.action === 'editMessageText')).toBe(true);
    expect(qrGroupUpdates.every((r) => r.messageId === qrDoc!.groupMessageId)).toBe(true);
  });

  it('syncs Admin Panel actions (reassign, complete, refund) back to the Telegram Order Bot group card in-place', async () => {
    const adminStaff = await staffService.create(
      {
        email: 'super-sync@dsdukan.local',
        name: 'Super Sync Admin',
        password: 'AdminPassword123!',
        role: StaffRole.SUPER_ADMIN,
        telegramUserId: '770999',
        customPermissions: [],
        isActive: true,
      },
      ADMIN_ACTOR,
    );
    const worker2 = (await staffService.findAll()).find((s) => s.telegramUserId === OP2_TG)!;
    const syncActor = { staffId: adminStaff.id, staffEmail: adminStaff.email };

    // Order A: Reassign -> Complete from Admin Panel
    const orderA = await ordersService.createOrder({
      userId: customerUserId,
      dto: {
        packageId: mlbbPkgId,
        quantity: 1,
        customerInputs: { uid: '44556677', server_id: '1122' },
        idempotencyKey: 'admin-sync-order-a',
      },
    });
    await manualFulfillment.dispatchManualOrder(orderA.order.id);
    const docA = await orderModel.findById(orderA.order.id).exec();
    expect(docA!.groupMessageId).toBeTypeOf('number');

    await ordersService.forceReassignOrder(orderA.order.id, worker2.id, 'Admin panel reassign', syncActor);
    const reassignSync = notificationTransport.records
      .filter((r) => r.metadata?.kind === 'ORDER_GROUP_CARD_UPDATE' && r.metadata?.orderId === orderA.order.id)
      .at(-1);
    expect(reassignSync).toBeDefined();
    expect(reassignSync!.action).toBe('editMessageText');
    expect(reassignSync!.messageId).toBe(docA!.groupMessageId);
    expect(reassignSync!.html).toContain('Processed By : <code>worker2</code>');

    await ordersService.manualCompleteOrder(orderA.order.id, 'Delivered from Admin', 'Admin complete', syncActor);
    const completeSync = notificationTransport.records
      .filter((r) => r.metadata?.kind === 'ORDER_GROUP_CARD_UPDATE' && r.metadata?.orderId === orderA.order.id)
      .at(-1);
    expect(completeSync!.action).toBe('editMessageText');
    expect(completeSync!.messageId).toBe(docA!.groupMessageId);
    expect(completeSync!.html).toContain('<b>Status:</b> Order Completed');
    expect(completeSync!.html).toContain('Super Sync Admin');
    expect(JSON.stringify(completeSync!.extra?.reply_markup ?? {})).not.toContain('mord:');

    // Order B: Refund from Admin Panel -> updates Telegram group card & clears buttons
    const orderB = await ordersService.createOrder({
      userId: customerUserId,
      dto: {
        packageId: mlbbPkgId,
        quantity: 1,
        customerInputs: { uid: '88776655', server_id: '3344' },
        idempotencyKey: 'admin-sync-order-b',
      },
    });
    await manualFulfillment.dispatchManualOrder(orderB.order.id);
    const docB = await orderModel.findById(orderB.order.id).exec();

    await ordersService.refundOrder(
      orderB.order.id,
      { mode: 'FULL', restockItems: false, reason: 'Refunded from Admin Panel' },
      syncActor,
    );
    const refundSync = notificationTransport.records
      .filter((r) => r.metadata?.kind === 'ORDER_GROUP_CARD_UPDATE' && r.metadata?.orderId === orderB.order.id)
      .at(-1);
    expect(refundSync!.action).toBe('editMessageText');
    expect(refundSync!.messageId).toBe(docB!.groupMessageId);
    expect(refundSync!.html).toContain('<b>Status:</b> Order Refunded');
    expect(refundSync!.html).toContain('Refunded from Admin Panel');
    expect(JSON.stringify(refundSync!.extra?.reply_markup ?? {})).not.toContain('mord:');
  });

  it('executes individual eFootball Konami OTP/Resend flow and TikTok Admin @username claim notice end-to-end', async () => {
    // Configure Admin TikTok Contact Username in System Settings
    await settingsService.updateSettings({ tiktokContactUsername: 'ds_tiktok_desk' }, ADMIN_ACTOR);
    const savedSettings = await settingsService.getFreshSettings();
    expect(savedSettings.tiktokContactUsername).toBe('@ds_tiktok_desk');

    // Create eFootball and TikTok seeded-slug categories & products
    const efCat = await categoriesService.create(
      { name: 'eFootball', slug: 'login-efootball', fallbackEmoji: '•', sortOrder: 10, isActive: true },
      ADMIN_ACTOR,
    );
    const efProd = await productsService.create(
      {
        categoryId: efCat.id,
        name: 'eFootball Coin (iOS)',
        slug: 'efootball-coin-ios',
        description: '',
        fallbackEmoji: '•',
        sortOrder: 1,
        productType: ProductType.MANUAL_DIRECT,
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: false,
        inputSchema: [
          { key: 'konami_mail', label: 'Konami Mail', type: InputFieldType.EMAIL, required: true, isSensitive: true, stepOrder: 1 },
          { key: 'konami_password', label: 'Password', type: InputFieldType.PASSWORD, required: true, isSensitive: true, stepOrder: 2 },
        ],
        isActive: true,
      },
      ADMIN_ACTOR,
    );
    const efPkg = await packagesService.create(
      {
        productId: efProd.id,
        name: '1000 Coins',
        fallbackEmoji: '•',
        sortOrder: 1,
        price: '7.2000',
        costPrice: '6.6200',
        minQuantity: 1,
        maxQuantity: 1,
        isActive: true,
      },
      ADMIN_ACTOR,
    );

    const ttCat = await categoriesService.create(
      { name: 'TikTok Coins', slug: 'login-tiktok-coins', fallbackEmoji: '•', sortOrder: 11, isActive: true },
      ADMIN_ACTOR,
    );
    const ttProd = await productsService.create(
      {
        categoryId: ttCat.id,
        name: 'TikTok Coins Login (Visa Card)',
        slug: 'tiktok-coins-login-visa',
        description: '',
        fallbackEmoji: '•',
        sortOrder: 1,
        productType: ProductType.MANUAL_DIRECT,
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: false,
        inputSchema: [
          { key: 'tiktok_login', label: 'Username / Mail / Number', type: InputFieldType.TEXT, required: true, isSensitive: true, stepOrder: 1 },
          { key: 'tiktok_password', label: 'Password', type: InputFieldType.PASSWORD, required: true, isSensitive: true, stepOrder: 2 },
        ],
        isActive: true,
      },
      ADMIN_ACTOR,
    );
    const ttPkg = await packagesService.create(
      {
        productId: ttProd.id,
        name: '3500 Coins',
        fallbackEmoji: '•',
        sortOrder: 1,
        price: '36.5000',
        costPrice: '33.5800',
        minQuantity: 1,
        maxQuantity: 1,
        isActive: true,
      },
      ADMIN_ACTOR,
    );

    await fulfillmentGroups.createGroup(
      {
        name: 'EFOOTBALL TOP-UP',
        telegramChatId: '-100777888901',
        orderBotId,
        assignedCategoryIds: [efCat.id],
        assignedProductIds: [efProd.id],
        isActive: true,
      },
      ADMIN_ACTOR,
    );
    await fulfillmentGroups.createGroup(
      {
        name: 'TIKTOK COIN LOGIN',
        telegramChatId: '-100777888902',
        orderBotId,
        assignedCategoryIds: [ttCat.id],
        assignedProductIds: [ttProd.id],
        isActive: true,
      },
      ADMIN_ACTOR,
    );

    // 1. eFootball flow: Claim -> private Konami DM -> Request Konami OTP -> Customer sends OTP -> OTP Expired / Resend OTP -> Complete
    const efOrder = await ordersService.createOrder({
      userId: customerUserId,
      dto: {
        packageId: efPkg.id,
        quantity: 1,
        customerInputs: { konami_mail: 'user@konami.com', konami_password: 'MySecretPassword' },
        idempotencyKey: 'ef-flow-order-1',
      },
    });
    await manualFulfillment.dispatchManualOrder(efOrder.order.id);
    const efClaim = await manualFulfillment.handleClaimCallback(
      orderBotId,
      OP1_TG,
      '@ovijit',
      efOrder.order.id,
    );
    expect(efClaim.ok).toBe(true);

    // Operator DM received formatted Konami Mail + Password (never exposed on group card)
    const dmCall = groupCalls
      .filter((c) => c.method === 'sendMessage' && String(c.payload.chat_id) === OP1_TG)
      .at(-1);
    expect(String(dmCall!.payload.text)).toContain('Konami Mail');
    expect(String(dmCall!.payload.text)).toContain('user@konami.com');
    expect(String(dmCall!.payload.text)).toContain('MySecretPassword');

    const efCardAfterClaim = notificationTransport.records
      .filter((r) => r.metadata?.kind === 'ORDER_GROUP_CARD_UPDATE' && r.metadata?.orderId === efOrder.order.id)
      .at(-1)!;
    expect(efCardAfterClaim.html).not.toContain('MySecretPassword');
    expect(JSON.stringify(efCardAfterClaim.extra?.reply_markup ?? {})).toContain('Request Konami OTP');

    // Staff taps Request Konami OTP -> customer prompted & button switches to OTP Expired / Resend OTP
    const efDoc = await orderModel.findById(efOrder.order.id).exec();
    await sendOrderBotWebhook({
      callback_query: {
        id: 'cb_ef_otp',
        from: { id: Number(OP1_TG), is_bot: false, first_name: 'ovijit', username: 'ovijit' },
        chat_instance: 'ci_op1',
        data: `mord:otp_direct:${efOrder.order.id}`,
        message: {
          message_id: efDoc!.groupMessageId!,
          date: Math.floor(Date.now() / 1000),
          chat: { id: -100777888901, type: 'supergroup' },
          text: 'card',
        },
      },
    });
    const efCardAfterOtpReq = notificationTransport.records
      .filter((r) => r.metadata?.kind === 'ORDER_GROUP_CARD_UPDATE' && r.metadata?.orderId === efOrder.order.id)
      .at(-1)!;
    expect(JSON.stringify(efCardAfterOtpReq.extra?.reply_markup ?? {})).toContain(
      'OTP Expired / Resend OTP',
    );

    // Customer sends OTP -> reflected on group card -> Staff clicks OTP Expired / Resend OTP -> Customer sends fresh OTP -> Complete
    await manualFulfillment.submitCustomerInfoReply(customerUserId, efOrder.order.id, '112233');
    await sendOrderBotWebhook({
      callback_query: {
        id: 'cb_ef_resend',
        from: { id: Number(OP1_TG), is_bot: false, first_name: 'ovijit', username: 'ovijit' },
        chat_instance: 'ci_op1',
        data: `mord:otp_resend:${efOrder.order.id}`,
        message: {
          message_id: efDoc!.groupMessageId!,
          date: Math.floor(Date.now() / 1000),
          chat: { id: -100777888901, type: 'supergroup' },
          text: 'card',
        },
      },
    });
    const resendCustomerNotice = notificationTransport.records
      .filter((r) => r.metadata?.kind === 'ORDER_INFO_REQUEST' && r.metadata?.orderId === efOrder.order.id)
      .at(-1)!;
    expect(resendCustomerNotice.html).toContain('expired');

    await manualFulfillment.submitCustomerInfoReply(customerUserId, efOrder.order.id, '445566');
    const efDone = await manualFulfillment.handleCompleteCallback(orderBotId, OP1_TG, efOrder.order.id);
    expect(efDone.ok).toBe(true);

    // 2. TikTok Coin Login flow: Claim sends private DM to staff + sends Admin @ds_tiktok_desk to customer
    const ttOrder = await ordersService.createOrder({
      userId: customerUserId,
      dto: {
        packageId: ttPkg.id,
        quantity: 1,
        customerInputs: { tiktok_login: '+8801712345678', tiktok_password: 'TikTokPassword!' },
        idempotencyKey: 'tt-flow-order-1',
      },
    });
    await manualFulfillment.dispatchManualOrder(ttOrder.order.id);
    const ttClaim = await manualFulfillment.handleClaimCallback(
      orderBotId,
      OP1_TG,
      '@ovijit',
      ttOrder.order.id,
    );
    expect(ttClaim.ok).toBe(true);

    const ttCustomerContact = notificationTransport.records
      .filter(
        (r) =>
          r.metadata?.kind === 'ORDER_CLAIM_CONTACT_NOTICE' &&
          r.metadata?.orderId === ttOrder.order.id,
      )
      .at(-1);
    expect(ttCustomerContact).toBeDefined();
    expect(ttCustomerContact!.html).toContain('@ds_tiktok_desk');
    expect(ttCustomerContact!.html).toContain(ttOrder.order.orderCode);

    const ttDone = await manualFulfillment.handleCompleteCallback(orderBotId, OP1_TG, ttOrder.order.id);
    expect(ttDone.ok).toBe(true);
  });
});
