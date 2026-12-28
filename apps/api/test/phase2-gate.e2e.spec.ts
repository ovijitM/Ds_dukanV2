import {
  FulfillmentMode,
  OrderStatus,
  ProductType,
  StaffRole,
  StockItemStatus,
  WalletTxType,
} from '@dsdukan/shared';
import { getModelToken } from '@nestjs/mongoose';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { type Transformer } from 'grammy';
import type { Update } from 'grammy/types';
import { Model, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fromDecimal128 } from '../src/common/db/decimal128.util';
import { AdminAuditLog } from '../src/modules/audit/schemas/admin-audit-log.schema';
import { CustomerBotService } from '../src/modules/bots/customer-bot/customer-bot.service';
import { Package } from '../src/modules/catalog/schemas/package.schema';
import { InMemoryNotificationTransport } from '../src/modules/notifications/notifications.service';
import { NOTIFICATION_TRANSPORT } from '../src/modules/notifications/notifications.types';
import { OrdersService } from '../src/modules/orders/orders.service';
import { ReferralsService } from '../src/modules/referrals/referrals.service';
import { Order } from '../src/modules/orders/schemas/order.schema';
import { StaffService } from '../src/modules/staff/staff.service';
import { StockItem } from '../src/modules/stock/schemas/stock-item.schema';
import { User } from '../src/modules/users/schemas/user.schema';
import { WalletTransaction } from '../src/modules/wallet/schemas/wallet-transaction.schema';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

type InjectResponse = Awaited<ReturnType<NestFastifyApplication['inject']>>;

interface CapturedBotCall {
  method: string;
  payload: Record<string, unknown>;
}

const BOT_TOKEN = '123456:TEST_TOKEN';
const WEBHOOK_SECRET = 'gate2-secret-32chars';

function getCookieHeader(res: InjectResponse): string {
  return res.cookies
    .filter((c) => Boolean(c.value))
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

describe('Phase 2 Verification Gate 2 (Admin + Customer Bot + Wallet + Stock + Refunds E2E)', () => {
  let ctx: TestApiContext;
  let customerBotService: CustomerBotService;
  let ordersService: OrdersService;
  let notificationTransport: InMemoryNotificationTransport;
  let userModel: Model<User>;
  let orderModel: Model<Order>;
  let packageModel: Model<Package>;
  let stockItemModel: Model<StockItem>;
  let walletTxModel: Model<WalletTransaction>;
  let auditModel: Model<AdminAuditLog>;

  const botCalls: CapturedBotCall[] = [];
  let nextUpdateId = 2000;
  let nextMessageId = 9000;

  let managerCookie: string;
  let financeCookie: string;

  const userATgId = 710001;
  const userBTgId = 710002;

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
          username: `gate_${userId}`,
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
        id: `cbq-gate-${nextUpdateId}`,
        from: {
          id: userId,
          is_bot: false,
          first_name: firstName,
          username: `gate_${userId}`,
        },
        chat_instance: `ci-gate-${userId}`,
        data,
        message: {
          message_id: 8000,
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
      },
    });

    customerBotService = ctx.app.get(CustomerBotService);
    ordersService = ctx.app.get(OrdersService);
    notificationTransport = ctx.app.get<InMemoryNotificationTransport>(NOTIFICATION_TRANSPORT);
    userModel = ctx.app.get<Model<User>>(getModelToken(User.name));
    orderModel = ctx.app.get<Model<Order>>(getModelToken(Order.name));
    packageModel = ctx.app.get<Model<Package>>(getModelToken(Package.name));
    stockItemModel = ctx.app.get<Model<StockItem>>(getModelToken(StockItem.name));
    walletTxModel = ctx.app.get<Model<WalletTransaction>>(getModelToken(WalletTransaction.name));
    auditModel = ctx.app.get<Model<AdminAuditLog>>(getModelToken(AdminAuditLog.name));

    await Promise.all([
      userModel.syncIndexes(),
      orderModel.syncIndexes(),
      packageModel.syncIndexes(),
      stockItemModel.syncIndexes(),
      walletTxModel.syncIndexes(),
    ]);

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
          chat: { id: chatId, type: 'private', first_name: 'GateUser' },
          text: String(recordPayload.text ?? ''),
        },
      } as never;
    };

    bot!.api.config.use(transformer);

    const staffService = ctx.app.get(StaffService);
    const seedActor = { staffId: 'gate-seed', staffEmail: 'seed@dsdukan.local' };

    await staffService.create(
      {
        email: 'gate-mgr@dsdukan.local',
        name: 'Gate Manager',
        password: 'ManagerPassword123!',
        role: StaffRole.MANAGER,
        customPermissions: [],
        isActive: true,
      },
      seedActor,
    );

    await staffService.create(
      {
        email: 'gate-fin@dsdukan.local',
        name: 'Gate Finance',
        password: 'FinancePassword123!',
        role: StaffRole.FINANCE,
        customPermissions: [],
        isActive: true,
      },
      seedActor,
    );

    managerCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'gate-mgr@dsdukan.local', password: 'ManagerPassword123!' },
      }),
    );
    financeCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'gate-fin@dsdukan.local', password: 'FinancePassword123!' },
      }),
    );
  });

  afterAll(async () => {
    await ctx?.close();
  });

  it('completes end-to-end Gate 2 journey across catalog, stock, bot checkout, referral 1% commission, spend, partial refund, full refund, and ledger/audit invariants', async () => {
    // Step 1: Admin creates AUTO_STOCK $10.0000 package (maxQuantity: 5) with 3 codes (GATE-CODE-1..3)
    // and $0.2000 AUTO_STOCK spend-test package with 1 code (SPEND-CODE-1).
    const catRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/categories',
      headers: { cookie: managerCookie },
      payload: {
        name: 'Gate Digital Vault',
        slug: 'gate-digital-vault',
        fallbackEmoji: '🔐',
        sortOrder: 1,
        isActive: true,
      },
    });
    expect(catRes.statusCode).toBe(201);
    const categoryId = (catRes.json() as { id: string }).id;

    const prod10Res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: { cookie: managerCookie },
      payload: {
        categoryId,
        name: 'Gate Gift Card',
        slug: 'gate-gift-card',
        fallbackEmoji: '🎟️',
        productType: ProductType.DIGITAL_STOCK,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        referralCommissionEnabled: true,
        inputSchema: [],
        isActive: true,
        sortOrder: 1,
      },
    });
    expect(prod10Res.statusCode).toBe(201);
    const prod10Id = (prod10Res.json() as { id: string }).id;

    const pkg10Res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/packages',
      headers: { cookie: managerCookie },
      payload: {
        productId: prod10Id,
        name: '$10 Gate Voucher',
        fallbackEmoji: '💵',
        price: '10.0000',
        costPrice: '8.5000',
        minQuantity: 1,
        maxQuantity: 5,
        isActive: true,
        sortOrder: 1,
      },
    });
    expect(pkg10Res.statusCode).toBe(201);
    const pkg10Id = (pkg10Res.json() as { id: string }).id;

    const uploadGateRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/stock/upload',
      headers: { cookie: managerCookie },
      payload: {
        packageId: pkg10Id,
        items: ['GATE-CODE-1', 'GATE-CODE-2', 'GATE-CODE-3'],
      },
    });
    expect([200, 201]).toContain(uploadGateRes.statusCode);
    expect((uploadGateRes.json() as { insertedCount: number }).insertedCount).toBe(3);

    const spendProdRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: { cookie: managerCookie },
      payload: {
        categoryId,
        name: 'Micro Pass',
        slug: 'micro-pass-gate',
        fallbackEmoji: '🪙',
        productType: ProductType.DIGITAL_STOCK,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        referralCommissionEnabled: false,
        inputSchema: [],
        isActive: true,
        sortOrder: 2,
      },
    });
    expect(spendProdRes.statusCode).toBe(201);
    const spendProdId = (spendProdRes.json() as { id: string }).id;

    const spendPkgRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/packages',
      headers: { cookie: managerCookie },
      payload: {
        productId: spendProdId,
        name: '$0.03 Spend Test',
        fallbackEmoji: '🧪',
        price: '0.0300',
        costPrice: '0.0200',
        minQuantity: 1,
        maxQuantity: 1,
        isActive: true,
        sortOrder: 1,
      },
    });
    expect(spendPkgRes.statusCode).toBe(201);
    const spendPkgId = (spendPkgRes.json() as { id: string }).id;

    const uploadSpendRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/stock/upload',
      headers: { cookie: managerCookie },
      payload: {
        packageId: spendPkgId,
        items: ['SPEND-CODE-1'],
      },
    });
    expect([200, 201]).toContain(uploadSpendRes.statusCode);

    // Step 2: User A /start registers; User B /start ref_<UserA.referralCode> registers under User A
    await sendWebhook(makeTextUpdate(userATgId, '/start', 'Alice'));

    const usersSearchA = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/users?search=${userATgId}`,
      headers: { cookie: financeCookie },
    });
    expect(usersSearchA.statusCode).toBe(200);
    const userAView = (
      usersSearchA.json() as {
        items: Array<{ id: string; referralCode: string; referralStats: { totalReferred: number } }>;
      }
    ).items[0]!;
    expect(userAView).toBeDefined();

    await sendWebhook(makeTextUpdate(userBTgId, `/start ref_${userAView.referralCode}`, 'Bob'));

    const userAAfterRefRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/users/${userAView.id}`,
      headers: { cookie: financeCookie },
    });
    expect(userAAfterRefRes.statusCode).toBe(200);
    expect(
      (userAAfterRefRes.json() as { referralStats: { totalReferred: number } }).referralStats
        .totalReferred,
    ).toBe(1);

    const usersSearchB = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/users?search=${userBTgId}`,
      headers: { cookie: financeCookie },
    });
    expect(usersSearchB.statusCode).toBe(200);
    const userBView = (usersSearchB.json() as { items: Array<{ id: string }> }).items[0]!;
    expect(userBView).toBeDefined();

    // Step 3: Finance credits User B 25.0000 USDT via Admin API
    const creditRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/wallet/adjustments',
      headers: { cookie: financeCookie },
      payload: {
        userId: userBView.id,
        direction: 'CREDIT',
        amount: '25.0000',
        note: 'Gate 2 initial funding',
        idempotencyKey: 'gate2-fund-user-b-25',
      },
    });
    expect([200, 201]).toContain(creditRes.statusCode);
    expect((creditRes.json() as { userBalance: string }).userBalance).toBe('25.0000');

    // Step 4: User B navigates Customer Bot and buys 2x (20.0000 USDT) of the $10.0000 package
    await sendWebhook(makeCallbackUpdate(userBTgId, 'cat:root', 'Bob'));
    await sendWebhook(makeCallbackUpdate(userBTgId, `cat:${categoryId}:1`, 'Bob'));
    await sendWebhook(makeCallbackUpdate(userBTgId, `prod:${prod10Id}`, 'Bob'));
    await sendWebhook(makeCallbackUpdate(userBTgId, `pkg:${pkg10Id}`, 'Bob'));
    await sendWebhook(makeCallbackUpdate(userBTgId, `qty:${pkg10Id}:2`, 'Bob'));
    await sendWebhook(makeCallbackUpdate(userBTgId, 'buy:confirm', 'Bob'));

    const userBMessages = getUserMessages(userBTgId);
    const userBReceipts = userBMessages.filter((msg) => msg.includes('Order Delivered'));
    expect(userBReceipts).toHaveLength(1);
    const userBReceipt = userBReceipts[0]!;
    expect(userBReceipt).toContain('GATE-CODE-1');
    expect(userBReceipt).toContain('GATE-CODE-2');
    expect(
      notificationTransport.getJobs().filter((j) => j.metadata?.kind === 'ORDER_DELIVERED'),
    ).toHaveLength(0);

    // Step 5: commission (1% of $3.00 profit) stays pending until the weekly payout credits User A
    const userAPending = await userModel.findById(userAView.id).lean();
    expect(fromDecimal128(userAPending!.walletBalance)).toBe('0.0000');
    expect(fromDecimal128(userAPending!.referralStats.pendingEarned)).toBe('0.0300');
    await ctx.app.get(ReferralsService).distributePendingWeeklyCommissions();
    const userADocAfterBuy = await userModel.findById(userAView.id).lean();
    const userBDocAfterBuy = await userModel.findById(userBView.id).lean();
    expect(fromDecimal128(userBDocAfterBuy!.walletBalance)).toBe('5.0000');
    expect(fromDecimal128(userADocAfterBuy!.walletBalance)).toBe('0.0300');
    expect(fromDecimal128(userADocAfterBuy!.referralStats.totalEarned)).toBe('0.0300');

    const pkg10AfterBuy = await packageModel.findById(pkg10Id).lean();
    expect(pkg10AfterBuy!.stockCountCached).toBe(1);

    const commissionNotif = notificationTransport
      .getJobs()
      .find(
        (j) =>
          j.metadata?.kind === 'REFERRAL_COMMISSION_PENDING' &&
          j.chatId === String(userATgId),
      );
    expect(commissionNotif).toBeDefined();
    expect(commissionNotif!.html).toContain('0.0300');

    // Step 6: User A purchases $0.2000 AUTO_STOCK item (SPEND-CODE-1), bringing User A balance to 0.0000
    await sendWebhook(makeCallbackUpdate(userATgId, 'cat:root', 'Alice'));
    await sendWebhook(makeCallbackUpdate(userATgId, `cat:${categoryId}:1`, 'Alice'));
    await sendWebhook(makeCallbackUpdate(userATgId, `prod:${spendProdId}`, 'Alice'));
    await sendWebhook(makeCallbackUpdate(userATgId, `pkg:${spendPkgId}`, 'Alice'));
    await sendWebhook(makeCallbackUpdate(userATgId, `qty:${spendPkgId}:1`, 'Alice'));
    await sendWebhook(makeCallbackUpdate(userATgId, 'buy:confirm', 'Alice'));

    const userAMessages = getUserMessages(userATgId);
    const userAReceipt = userAMessages.find((msg) => msg.includes('SPEND-CODE-1'));
    expect(userAReceipt).toBeDefined();
    expect(fromDecimal128((await userModel.findById(userAView.id).lean())!.walletBalance)).toBe(
      '0.0000',
    );

    // Fetch User B's $20.0000 order via Admin HTTP API
    const ordersListRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/orders?userId=${userBView.id}`,
      headers: { cookie: financeCookie },
    });
    expect(ordersListRes.statusCode).toBe(200);
    const userBOrderId = (
      ordersListRes.json() as { items: Array<{ id: string; totalAmount: string }> }
    ).items[0]!.id;

    const orderDetailRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/orders/${userBOrderId}`,
      headers: { cookie: financeCookie },
    });
    expect(orderDetailRes.statusCode).toBe(200);
    const orderDetail = orderDetailRes.json() as {
      id: string;
      orderCode: string;
      stockItems: Array<{ id: string; maskedPreview: string; status: StockItemStatus }>;
    };
    expect(orderDetail.stockItems).toHaveLength(2);
    expect(JSON.stringify(orderDetail)).not.toContain('GATE-CODE-1');
    expect(JSON.stringify(orderDetail)).not.toContain('GATE-CODE-2');

    const item1 = orderDetail.stockItems.find((s) => s.maskedPreview.endsWith('1'))!;
    const item2 = orderDetail.stockItems.find((s) => s.maskedPreview.endsWith('2'))!;
    expect(item1).toBeDefined();
    expect(item2).toBeDefined();

    // Step 7: Admin issues item-level partial refund for GATE-CODE-1 (restockItems: false)
    const partialRefundRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/orders/${userBOrderId}/refund`,
      headers: { cookie: financeCookie },
      payload: {
        mode: 'PARTIAL_ITEMS',
        stockItemIds: [item1.id],
        restockItems: false,
        reason: 'GATE-CODE-1 invalid per Gate 2 verification',
      },
    });
    expect(partialRefundRes.statusCode).toBe(200);
    const partialOrder = partialRefundRes.json() as {
      status: OrderStatus;
      refundedAmount: string;
      refundedQuantity: number;
    };
    expect(partialOrder.status).toBe(OrderStatus.PARTIALLY_REFUNDED);
    expect(partialOrder.refundedAmount).toBe('10.0000');
    expect(partialOrder.refundedQuantity).toBe(1);

    expect(fromDecimal128((await userModel.findById(userBView.id).lean())!.walletBalance)).toBe(
      '15.0000',
    );
    expect(fromDecimal128((await userModel.findById(userAView.id).lean())!.walletBalance)).toBe(
      '-0.0150',
    );
    expect((await stockItemModel.findById(item1.id).lean())!.status).toBe(StockItemStatus.INVALID);
    expect((await packageModel.findById(pkg10Id).lean())!.stockCountCached).toBe(1);

    // Step 8: Admin issues full remaining refund (GATE-CODE-2, restockItems: false)
    const fullRefundRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/orders/${userBOrderId}/refund`,
      headers: { cookie: financeCookie },
      payload: {
        mode: 'FULL',
        restockItems: false,
        reason: 'GATE-CODE-2 invalid full remaining refund',
      },
    });
    expect(fullRefundRes.statusCode).toBe(200);
    const fullOrder = fullRefundRes.json() as {
      status: OrderStatus;
      refundedAmount: string;
      refundedQuantity: number;
      referralCommissionClawedBack: boolean;
    };
    expect(fullOrder.status).toBe(OrderStatus.REFUNDED);
    expect(fullOrder.refundedAmount).toBe('20.0000');
    expect(fullOrder.refundedQuantity).toBe(2);
    expect(fullOrder.referralCommissionClawedBack).toBe(true);

    expect(fromDecimal128((await userModel.findById(userBView.id).lean())!.walletBalance)).toBe(
      '25.0000',
    );
    expect(fromDecimal128((await userModel.findById(userAView.id).lean())!.walletBalance)).toBe(
      '-0.0300',
    );
    expect((await stockItemModel.findById(item2.id).lean())!.status).toBe(StockItemStatus.INVALID);
    expect((await packageModel.findById(pkg10Id).lean())!.stockCountCached).toBe(1);

    // Verify wallet_transactions balanceBefore -> balanceAfter invariants for User A & User B
    const userBTxs = await walletTxModel
      .find({ userId: new Types.ObjectId(userBView.id) })
      .sort({ createdAt: 1, _id: 1 })
      .lean();
    expect(userBTxs.map((t) => t.type)).toEqual([
      WalletTxType.ADMIN_CREDIT,
      WalletTxType.PURCHASE_DEBIT,
      WalletTxType.REFUND_CREDIT,
      WalletTxType.REFUND_CREDIT,
    ]);
    expect(fromDecimal128(userBTxs[0]!.balanceBefore)).toBe('0.0000');
    expect(fromDecimal128(userBTxs[0]!.balanceAfter)).toBe('25.0000');
    expect(fromDecimal128(userBTxs[1]!.balanceBefore)).toBe('25.0000');
    expect(fromDecimal128(userBTxs[1]!.balanceAfter)).toBe('5.0000');
    expect(fromDecimal128(userBTxs[2]!.balanceBefore)).toBe('5.0000');
    expect(fromDecimal128(userBTxs[2]!.balanceAfter)).toBe('15.0000');
    expect(fromDecimal128(userBTxs[3]!.balanceBefore)).toBe('15.0000');
    expect(fromDecimal128(userBTxs[3]!.balanceAfter)).toBe('25.0000');

    const userATxs = await walletTxModel
      .find({ userId: new Types.ObjectId(userAView.id) })
      .sort({ createdAt: 1, _id: 1 })
      .lean();
    expect(userATxs.map((t) => t.type)).toEqual([
      WalletTxType.REFERRAL_COMMISSION,
      WalletTxType.PURCHASE_DEBIT,
      WalletTxType.REFERRAL_CLAWBACK,
      WalletTxType.REFERRAL_CLAWBACK,
    ]);
    expect(fromDecimal128(userATxs[0]!.balanceAfter)).toBe('0.0300');
    expect(fromDecimal128(userATxs[1]!.balanceAfter)).toBe('0.0000');
    expect(fromDecimal128(userATxs[2]!.balanceAfter)).toBe('-0.0150');
    expect(fromDecimal128(userATxs[3]!.balanceAfter)).toBe('-0.0300');

    // Verify admin_audit_logs invariants
    const refundAudits = await auditModel
      .find({ targetId: userBOrderId, action: 'ORDER_REFUNDED' })
      .sort({ createdAt: 1, _id: 1 })
      .lean();
    expect(refundAudits).toHaveLength(2);
    expect(refundAudits[0]!.afterSnapshot).toMatchObject({
      status: OrderStatus.PARTIALLY_REFUNDED,
      refundAmount: '10.0000',
      clawbackAmount: '0.0150',
      restockItems: false,
    });
    expect(refundAudits[1]!.afterSnapshot).toMatchObject({
      status: OrderStatus.REFUNDED,
      refundAmount: '10.0000',
      clawbackAmount: '0.0150',
      restockItems: false,
    });

    const walletAudit = await auditModel
      .findOne({ targetId: userBView.id, action: 'WALLET_ADJUSTED' })
      .lean();
    expect(walletAudit).not.toBeNull();

    // Verify refund & clawback notifications were enqueued cleanly, with no duplicate ORDER_DELIVERED from bot checkout
    const allJobs = notificationTransport.getJobs();
    expect(allJobs.filter((j) => j.metadata?.kind === 'ORDER_DELIVERED')).toHaveLength(0);
    expect(
      allJobs.filter(
        (j) => j.metadata?.kind === 'ORDER_REFUNDED' && j.metadata?.orderId === userBOrderId,
      ),
    ).toHaveLength(2);
    expect(
      allJobs.filter(
        (j) => j.metadata?.kind === 'REFERRAL_CLAWBACK' && j.metadata?.orderId === userBOrderId,
      ),
    ).toHaveLength(2);

    // Direct OrdersService.createAutoStockOrder (without notifyCustomerReceipt: false) DOES enqueue ORDER_DELIVERED
    notificationTransport.clear();
    const directCheckout = await ordersService.createAutoStockOrder({
      userId: userBView.id,
      dto: {
        packageId: pkg10Id,
        quantity: 1,
        customerInputs: {},
        idempotencyKey: 'gate2-direct-order-delivered-notif',
      },
    });
    expect(directCheckout.deliveredItems).toEqual(['GATE-CODE-3']);
    const directJobs = notificationTransport.getJobs();
    const directDelivered = directJobs.filter(
      (j) =>
        j.metadata?.kind === 'ORDER_DELIVERED' &&
        j.metadata?.orderId === directCheckout.order.id,
    );
    expect(directDelivered).toHaveLength(1);
    expect(directDelivered[0]!.html).toContain('Order Delivered');
    expect(directDelivered[0]!.html).toContain('GATE-CODE-3');
  });
});
