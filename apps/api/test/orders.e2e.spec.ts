import {
  FulfillmentMode,
  InputFieldType,
  OrderStatus,
  Permission,
  ProductType,
  StaffRole,
  StockItemStatus,
  UserStatus,
  WalletTxType,
  ReferralCommissionStatus,
} from '@dsdukan/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Model, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdminAuditLog } from '../src/modules/audit/schemas/admin-audit-log.schema';
import { Package } from '../src/modules/catalog/schemas/package.schema';
import { Order } from '../src/modules/orders/schemas/order.schema';
import { OrdersService } from '../src/modules/orders/orders.service';
import { ReferralsService } from '../src/modules/referrals/referrals.service';
import { SettingsService } from '../src/modules/settings/settings.service';
import { StaffService } from '../src/modules/staff/staff.service';
import { StockItem } from '../src/modules/stock/schemas/stock-item.schema';
import { UsersService } from '../src/modules/users/users.service';
import { WalletTransaction } from '../src/modules/wallet/schemas/wallet-transaction.schema';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

type InjectResponse = Awaited<ReturnType<NestFastifyApplication['inject']>>;

function getCookieHeader(res: InjectResponse): string {
  return res.cookies
    .filter((c) => Boolean(c.value))
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

describe('Orders Module: AUTO_STOCK Multi-Qty Checkout, Partial Refunds & Guards (e2e)', () => {
  let ctx: TestApiContext;
  let ordersService: OrdersService;
  let usersService: UsersService;
  let settingsService: SettingsService;
  let orderModel: Model<Order>;
  let packageModel: Model<Package>;
  let stockItemModel: Model<StockItem>;
  let walletTxModel: Model<WalletTransaction>;
  let auditModel: Model<AdminAuditLog>;

  let managerCookie: string;
  let financeCookie: string;
  let operatorCookie: string;
  let supportCookie: string;

  let stockPkg3Id: string;
  let stockPkg10Id: string;
  let autoApiPkgId: string;

  beforeAll(async () => {
    ctx = await createTestApiApp();
    ordersService = ctx.app.get(OrdersService);
    usersService = ctx.app.get(UsersService);
    settingsService = ctx.app.get(SettingsService);
    orderModel = ctx.app.get<Model<Order>>(getModelToken(Order.name));
    packageModel = ctx.app.get<Model<Package>>(getModelToken(Package.name));
    stockItemModel = ctx.app.get<Model<StockItem>>(getModelToken(StockItem.name));
    walletTxModel = ctx.app.get<Model<WalletTransaction>>(getModelToken(WalletTransaction.name));
    auditModel = ctx.app.get<Model<AdminAuditLog>>(getModelToken(AdminAuditLog.name));

    await Promise.all([
      orderModel.syncIndexes(),
      packageModel.syncIndexes(),
      stockItemModel.syncIndexes(),
      walletTxModel.syncIndexes(),
    ]);

    const staffService = ctx.app.get(StaffService);
    const seedActor = { staffId: 'seed', staffEmail: 'seed@dsdukan.local' };

    await staffService.create(
      {
        email: 'ord-mgr@dsdukan.local',
        name: 'Order Manager',
        password: 'ManagerPassword123!',
        role: StaffRole.MANAGER,
        customPermissions: [],
        isActive: true,
      },
      seedActor,
    );
    await staffService.create(
      {
        email: 'ord-fin@dsdukan.local',
        name: 'Order Finance',
        password: 'FinancePassword123!',
        role: StaffRole.FINANCE,
        customPermissions: [],
        isActive: true,
      },
      seedActor,
    );
    await staffService.create(
      {
        email: 'ord-op@dsdukan.local',
        name: 'Order Operator',
        password: 'OperatorPassword123!',
        role: StaffRole.OPERATOR,
        operatorAutoRefundCap: '5.0000',
        customPermissions: [],
        isActive: true,
      },
      seedActor,
    );
    await staffService.create(
      {
        email: 'ord-sup@dsdukan.local',
        name: 'Order Support',
        password: 'SupportPassword123!',
        role: StaffRole.SUPPORT,
        customPermissions: [Permission.ORDERS_REFUND],
        isActive: true,
      },
      seedActor,
    );

    managerCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'ord-mgr@dsdukan.local', password: 'ManagerPassword123!' },
      }),
    );
    financeCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'ord-fin@dsdukan.local', password: 'FinancePassword123!' },
      }),
    );
    operatorCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'ord-op@dsdukan.local', password: 'OperatorPassword123!' },
      }),
    );
    supportCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'ord-sup@dsdukan.local', password: 'SupportPassword123!' },
      }),
    );

    const catRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/categories',
      headers: { cookie: managerCookie },
      payload: {
        name: 'Game Keys',
        slug: 'game-keys-orders-test',
        fallbackEmoji: '🎮',
        sortOrder: 1,
      },
    });
    expect(catRes.statusCode).toBe(201);
    const categoryId = (catRes.json() as { id: string }).id;

    const stockProdRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: { cookie: managerCookie },
      payload: {
        categoryId,
        name: 'Loaded Account Key',
        slug: 'loaded-account-key-test',
        fallbackEmoji: '🔑',
        productType: ProductType.DIGITAL_STOCK,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        referralCommissionEnabled: true,
        inputSchema: [
          {
            key: 'player_id',
            label: 'Player ID',
            type: InputFieldType.TEXT,
            required: true,
            validationRegex: '^\\d{5,12}$',
            isSensitive: false,
            stepOrder: 1,
          },
          {
            key: 'account_pin',
            label: 'Account PIN',
            type: InputFieldType.PASSWORD,
            required: true,
            isSensitive: true,
            stepOrder: 2,
          },
          {
            key: 'region',
            label: 'Region',
            type: InputFieldType.SELECT,
            required: false,
            options: ['GLOBAL', 'MENA'],
            isSensitive: false,
            stepOrder: 3,
          },
        ],
      },
    });
    expect(stockProdRes.statusCode).toBe(201);
    const stockProdId = (stockProdRes.json() as { id: string }).id;

    const pkg3Res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/packages',
      headers: { cookie: managerCookie },
      payload: {
        productId: stockProdId,
        name: '$3 Pack',
        fallbackEmoji: '📦',
        price: '3.0000',
        costPrice: '2.5000',
        minQuantity: 1,
        maxQuantity: 5,
      },
    });
    expect(pkg3Res.statusCode).toBe(201);
    stockPkg3Id = (pkg3Res.json() as { id: string }).id;

    const pkg10Res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/packages',
      headers: { cookie: managerCookie },
      payload: {
        productId: stockProdId,
        name: '$10 Pack',
        fallbackEmoji: '📦',
        price: '10.0000',
        costPrice: '8.0000',
        minQuantity: 1,
        maxQuantity: 5,
      },
    });
    expect(pkg10Res.statusCode).toBe(201);
    stockPkg10Id = (pkg10Res.json() as { id: string }).id;

    const upload3Res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/stock/upload',
      headers: { cookie: managerCookie },
      payload: {
        packageId: stockPkg3Id,
        items: ['ORD-CODE-1', 'ORD-CODE-2', 'ORD-CODE-3', 'ORD-CODE-4'],
      },
    });
    expect([200, 201]).toContain(upload3Res.statusCode);

    const upload10Res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/stock/upload',
      headers: { cookie: managerCookie },
      payload: {
        packageId: stockPkg10Id,
        items: ['CAP-CODE-1', 'CAP-CODE-2'],
      },
    });
    expect([200, 201]).toContain(upload10Res.statusCode);

    const apiProdRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: { cookie: managerCookie },
      payload: {
        categoryId,
        name: 'PUBG Auto Top-up',
        slug: 'pubg-auto-topup-orders-test',
        fallbackEmoji: '⚡',
        productType: ProductType.API_TOPUP,
        fulfillmentMode: FulfillmentMode.AUTO_API,
        apiProviderConfig: {
          providerKey: 'pubg_mock',
          externalProductId: 'pubg_uc',
          supportsNicknameCheck: true,
        },
        inputSchema: [],
      },
    });
    expect(apiProdRes.statusCode).toBe(201);
    const apiProdId = (apiProdRes.json() as { id: string }).id;

    const apiPkgRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/packages',
      headers: { cookie: managerCookie },
      payload: {
        productId: apiProdId,
        name: '60 UC',
        fallbackEmoji: '💎',
        price: '1.0000',
        costPrice: '0.8000',
        apiPackageCode: '60',
        minQuantity: 1,
        maxQuantity: 1,
      },
    });
    expect(apiPkgRes.statusCode).toBe(201);
    autoApiPkgId = (apiPkgRes.json() as { id: string }).id;
  });

  afterAll(async () => {
    if (ctx) {
      await ctx.close();
    }
  });

  it('registers all 8 spec order indexes and omits externalApiRef when absent', async () => {
    const indexes = await orderModel.collection.indexes();
    const keyStrings = indexes.map((i) => JSON.stringify(i.key));
    expect(keyStrings).toContain(JSON.stringify({ orderCode: 1 }));
    expect(keyStrings).toContain(JSON.stringify({ idempotencyKey: 1 }));
    expect(keyStrings).toContain(JSON.stringify({ userId: 1, createdAt: -1 }));
    expect(keyStrings).toContain(
      JSON.stringify({ status: 1, fulfillmentMode: 1, createdAt: 1 }),
    );
    expect(keyStrings).toContain(JSON.stringify({ assignedOrderBotId: 1, status: 1 }));
    expect(keyStrings).toContain(JSON.stringify({ status: 1, claimedAt: 1 }));
    expect(keyStrings).toContain(
      JSON.stringify({ status: 1, updatedAt: 1, customerInputsPurgedAt: 1 }),
    );
    expect(keyStrings).toContain(JSON.stringify({ externalApiRef: 1 }));
    const extIdx = indexes.find((i) => JSON.stringify(i.key) === JSON.stringify({ externalApiRef: 1 }));
    expect(extIdx?.sparse).toBe(true);
  });

  it('completes 2x AUTO_STOCK checkout with input validation, AES-GCM encryption, 1% referral, idempotency replay, and partial->full refunds with negative clawback (Review Focus #3 & #4)', async () => {
    const { user: referrerA } = await usersService.registerOrLoad({
      telegramId: '5001',
      username: 'referrer_a',
      firstName: 'Referrer',
    });
    const { user: buyerB } = await usersService.registerOrLoad(
      { telegramId: '5002', username: 'buyer_b', firstName: 'Buyer' },
      referrerA.referralCode,
    );

    const creditRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/wallet/adjustments',
      headers: { cookie: financeCookie },
      payload: {
        userId: buyerB.id,
        direction: 'CREDIT',
        amount: '20.0000',
        note: 'Initial buyer funding',
        idempotencyKey: 'ord-fund-b-001',
      },
    });
    expect([200, 201]).toContain(creditRes.statusCode);

    // Input schema validation failures -> 400 with zero wallet debit
    await expect(
      ordersService.createAutoStockOrder({
        userId: buyerB.id,
        dto: {
          packageId: stockPkg3Id,
          quantity: 1,
          idempotencyKey: 'ord-bad-input-001',
          customerInputs: { player_id: 'not-digits', account_pin: '1234' },
        },
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      ordersService.createAutoStockOrder({
        userId: buyerB.id,
        dto: {
          packageId: stockPkg3Id,
          quantity: 1,
          idempotencyKey: 'ord-bad-select-001',
          customerInputs: { player_id: '123456', account_pin: '1234', region: 'INVALID_OPT' },
        },
      }),
    ).rejects.toThrow(BadRequestException);

    expect((await usersService.findByTelegramId('5002'))?.walletBalance).toBe('20.0000');

    // Valid 2x checkout
    const checkout = await ordersService.createAutoStockOrder({
      userId: buyerB.id,
      dto: {
        packageId: stockPkg3Id,
        quantity: 2,
        idempotencyKey: 'ord-checkout-2x-001',
        customerInputs: {
          player_id: '987654321',
          account_pin: 'TOP-SECRET-PIN',
          region: 'MENA',
        },
      },
    });

    expect(checkout.duplicateReplay).toBe(false);
    expect(checkout.deliveredItems).toEqual(['ORD-CODE-1', 'ORD-CODE-2']);
    expect(checkout.order.status).toBe(OrderStatus.COMPLETED);
    expect(checkout.order.quantity).toBe(2);
    expect(checkout.order.unitPrice).toBe('3.0000');
    expect(checkout.order.totalAmount).toBe('6.0000');
    expect(checkout.order.customerInputsPlain).toEqual({
      player_id: '987654321',
      region: 'MENA',
    });
    expect(checkout.order.hasSensitiveInputs).toBe(true);

    // Raw DB invariants: encrypted blobs at rest, sparse externalApiRef omitted
    const rawOrder = await orderModel.findById(checkout.order.id).lean();
    expect(rawOrder).not.toBeNull();
    expect(rawOrder?.unitCostPrice?.toString()).toBe('2.5000');
    await packageModel.findByIdAndUpdate(stockPkg3Id, { costPrice: '1.0000' });
    expect((await orderModel.findById(checkout.order.id).lean())?.unitCostPrice?.toString()).toBe('2.5000');
    await packageModel.findByIdAndUpdate(stockPkg3Id, { costPrice: '2.5000' });
    expect('externalApiRef' in (rawOrder ?? {})).toBe(false);
    expect(rawOrder?.customerInputsEncrypted?.startsWith('v1:')).toBe(true);
    expect(rawOrder?.customerInputsEncrypted).not.toContain('TOP-SECRET-PIN');
    expect(JSON.stringify(rawOrder?.customerInputsPlain)).not.toContain('TOP-SECRET-PIN');
    expect(rawOrder?.deliveryDataEncrypted?.startsWith('v1:')).toBe(true);
    expect(rawOrder?.deliveryDataEncrypted).not.toContain('ORD-CODE-1');
    // Commission accrues as PENDING and only reaches the wallet in the weekly payout
    expect(rawOrder?.referralCommissionPaid).toBe(false);
    expect(rawOrder?.referralCommissionStatus).toBe(ReferralCommissionStatus.PENDING);
    const pendingReferrer = await usersService.findByTelegramId('5001');
    expect(pendingReferrer?.walletBalance).toBe('0.0000');
    expect(pendingReferrer?.referralStats.pendingEarned).toBe('0.0100');
    const payout = await ctx.app.get(ReferralsService).distributePendingWeeklyCommissions();
    expect(payout.totalDistributedUsdt).toBe('0.0100');
    expect((await orderModel.findById(checkout.order.id).lean())?.referralCommissionPaid).toBe(true);

    // Wallet, referral, and stock count state (profit = 6.0000 - 5.0000 = 1.0000; Tier 1 1% = 0.0100)
    expect((await usersService.findByTelegramId('5002'))?.walletBalance).toBe('14.0000');
    const updatedReferrer = await usersService.findByTelegramId('5001');
    expect(updatedReferrer?.walletBalance).toBe('0.0100');
    expect(updatedReferrer?.referralStats.totalEarned).toBe('0.0100');
    expect(updatedReferrer?.referralStats.qualifiedReferred).toBe(1);
    expect((await packageModel.findById(stockPkg3Id).lean())?.stockCountCached).toBe(2);

    // Idempotency replay returns same order without double debit or claim
    const replay = await ordersService.createAutoStockOrder({
      userId: buyerB.id,
      dto: {
        packageId: stockPkg3Id,
        quantity: 2,
        idempotencyKey: 'ord-checkout-2x-001',
        customerInputs: {
          player_id: '987654321',
          account_pin: 'TOP-SECRET-PIN',
          region: 'MENA',
        },
      },
    });
    expect(replay.duplicateReplay).toBe(true);
    expect(replay.order.orderCode).toBe(checkout.order.orderCode);
    expect(replay.deliveredItems).toEqual(['ORD-CODE-1', 'ORD-CODE-2']);
    expect((await usersService.findByTelegramId('5002'))?.walletBalance).toBe('14.0000');

    // Reusing key with different user throws ConflictException
    await expect(
      ordersService.createAutoStockOrder({
        userId: referrerA.id,
        dto: {
          packageId: stockPkg3Id,
          quantity: 1,
          idempotencyKey: 'ord-checkout-2x-001',
          customerInputs: { player_id: '123456', account_pin: '9999' },
        },
      }),
    ).rejects.toThrow(ConflictException);

    // Admin REST GET /orders and GET /orders/:id return masked stock items with zero plaintext leaks
    const listRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/orders?search=${checkout.order.orderCode}`,
      headers: { cookie: financeCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json() as { items: Array<{ id: string }>; total: number };
    expect(listBody.total).toBe(1);
    expect(listBody.items[0]!.id).toBe(checkout.order.id);
    expect(JSON.stringify(listBody)).not.toContain('ORD-CODE-1');
    expect(JSON.stringify(listBody)).not.toContain('TOP-SECRET-PIN');

    const detailRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/orders/${checkout.order.id}`,
      headers: { cookie: financeCookie },
    });
    expect(detailRes.statusCode).toBe(200);
    const detailBody = detailRes.json() as {
      id: string;
      stockItems: Array<{ id: string; maskedPreview: string; status: StockItemStatus }>;
      statusTimeline: Array<{ status: OrderStatus }>;
    };
    expect(detailBody.stockItems).toHaveLength(2);
    expect(detailBody.stockItems.every((s) => s.status === StockItemStatus.SOLD)).toBe(true);
    expect(JSON.stringify(detailBody)).not.toContain('ORD-CODE-1');
    expect(JSON.stringify(detailBody)).not.toContain('ORD-CODE-2');
    expect(JSON.stringify(detailBody)).not.toContain('TOP-SECRET-PIN');

    // Referrer spends entire 0.0100 commission before refund -> clawback must drive balance negative!
    const spendCommRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/wallet/adjustments',
      headers: { cookie: financeCookie },
      payload: {
        userId: referrerA.id,
        direction: 'DEBIT',
        amount: '0.0100',
        note: 'Simulated commission spend',
        idempotencyKey: 'ord-spend-comm-a-001',
      },
    });
    expect([200, 201]).toContain(spendCommRes.statusCode);
    expect((await usersService.findByTelegramId('5001'))?.walletBalance).toBe('0.0000');

    // Item-level partial refund (1 of 2 items, default restockItems: false -> INVALID)
    const item1Id = detailBody.stockItems[0]!.id;
    const item2Id = detailBody.stockItems[1]!.id;

    const partialRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/orders/${checkout.order.id}/refund`,
      headers: { cookie: financeCookie },
      payload: {
        mode: 'PARTIAL_ITEMS',
        stockItemIds: [item1Id],
        reason: 'Customer reported code #1 invalid',
      },
    });
    expect(partialRes.statusCode).toBe(200);
    const partialBody = partialRes.json() as {
      status: OrderStatus;
      refundedQuantity: number;
      refundedAmount: string;
    };
    expect(partialBody.status).toBe(OrderStatus.PARTIALLY_REFUNDED);
    expect(partialBody.refundedQuantity).toBe(1);
    expect(partialBody.refundedAmount).toBe('3.0000');

    expect((await usersService.findByTelegramId('5002'))?.walletBalance).toBe('17.0000');
    expect((await usersService.findByTelegramId('5001'))?.walletBalance).toBe('-0.0050');
    expect((await stockItemModel.findById(item1Id).lean())?.status).toBe(StockItemStatus.INVALID);
    expect((await packageModel.findById(stockPkg3Id).lean())?.stockCountCached).toBe(2);

    // Re-refunding already refunded item or > remaining returns 400
    const dupItemRefundRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/orders/${checkout.order.id}/refund`,
      headers: { cookie: financeCookie },
      payload: {
        mode: 'PARTIAL_ITEMS',
        stockItemIds: [item1Id],
        reason: 'Duplicate item refund attempt',
      },
    });
    expect(dupItemRefundRes.statusCode).toBe(400);

    const tooManyRefundRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/orders/${checkout.order.id}/refund`,
      headers: { cookie: financeCookie },
      payload: {
        mode: 'PARTIAL_ITEMS',
        stockItemIds: [item1Id, item2Id],
        reason: 'Exceeds remaining quantity',
      },
    });
    expect(tooManyRefundRes.statusCode).toBe(400);

    // Subsequent FULL remaining refund transitions to REFUNDED, invalidates 2nd item, claws back remaining 0.0300
    const fullRemRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/orders/${checkout.order.id}/refund`,
      headers: { cookie: financeCookie },
      payload: {
        mode: 'FULL',
        restockItems: false,
        reason: 'Second code also invalid',
      },
    });
    expect(fullRemRes.statusCode).toBe(200);
    const fullRemBody = fullRemRes.json() as {
      status: OrderStatus;
      refundedQuantity: number;
      refundedAmount: string;
      referralCommissionClawedBack: boolean;
    };
    expect(fullRemBody.status).toBe(OrderStatus.REFUNDED);
    expect(fullRemBody.refundedQuantity).toBe(2);
    expect(fullRemBody.refundedAmount).toBe('6.0000');
    expect(fullRemBody.referralCommissionClawedBack).toBe(true);

    expect((await usersService.findByTelegramId('5002'))?.walletBalance).toBe('20.0000');
    expect((await usersService.findByTelegramId('5001'))?.walletBalance).toBe('-0.0100');
    expect((await stockItemModel.findById(item2Id).lean())?.status).toBe(StockItemStatus.INVALID);
    expect((await packageModel.findById(stockPkg3Id).lean())?.stockCountCached).toBe(2);

    const clawbackTxs = await walletTxModel
      .find({
        userId: new Types.ObjectId(referrerA.id),
        type: WalletTxType.REFERRAL_CLAWBACK,
      })
      .lean();
    expect(clawbackTxs).toHaveLength(2);

    // Already REFUNDED order cannot be refunded again
    const alreadyRefundedRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/orders/${checkout.order.id}/refund`,
      headers: { cookie: financeCookie },
      payload: { mode: 'FULL', reason: 'Double refund blocked' },
    });
    expect(alreadyRefundedRes.statusCode).toBe(400);
  });

  it('blocks checkout during maintenanceMode (503), RESTRICTED/BLOCKED users (403), invalid qty/mode (400) with zero side effects (Review Focus #5)', async () => {
    const { user: buyerC } = await usersService.registerOrLoad({
      telegramId: '5003',
      username: 'buyer_c',
    });

    await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/wallet/adjustments',
      headers: { cookie: financeCookie },
      payload: {
        userId: buyerC.id,
        direction: 'CREDIT',
        amount: '30.0000',
        note: 'Funding buyer C',
        idempotencyKey: 'ord-fund-c-001',
      },
    });

    const mgrActor = { staffId: 'test-mgr', staffEmail: 'ord-mgr@dsdukan.local' };

    // Maintenance mode -> 503
    await settingsService.updateSettings(
      { maintenanceMode: true, maintenanceMessage: 'Scheduled upgrade' },
      mgrActor,
    );
    try {
      await expect(
        ordersService.createAutoStockOrder({
          userId: buyerC.id,
          dto: {
            packageId: stockPkg3Id,
            quantity: 1,
            idempotencyKey: 'ord-maint-block-001',
            customerInputs: { player_id: '123456', account_pin: 'secret' },
          },
        }),
      ).rejects.toThrow(ServiceUnavailableException);
    } finally {
      await settingsService.updateSettings({ maintenanceMode: false }, mgrActor);
    }

    // RESTRICTED user -> 403
    await usersService.updateStatus(
      buyerC.id,
      { status: UserStatus.RESTRICTED, restrictionReason: 'Suspicious activity' },
      mgrActor,
    );
    await expect(
      ordersService.createAutoStockOrder({
        userId: buyerC.id,
        dto: {
          packageId: stockPkg3Id,
          quantity: 1,
          idempotencyKey: 'ord-restricted-block-001',
          customerInputs: { player_id: '123456', account_pin: 'secret' },
        },
      }),
    ).rejects.toThrow(ForbiddenException);

    // BLOCKED user -> 403
    await usersService.updateStatus(
      buyerC.id,
      { status: UserStatus.BLOCKED, restrictionReason: 'Abuse confirmed' },
      mgrActor,
    );
    await expect(
      ordersService.createAutoStockOrder({
        userId: buyerC.id,
        dto: {
          packageId: stockPkg3Id,
          quantity: 1,
          idempotencyKey: 'ord-blocked-block-001',
          customerInputs: { player_id: '123456', account_pin: 'secret' },
        },
      }),
    ).rejects.toThrow(ForbiddenException);

    // Reactivate -> test quantity > maxQuantity (400) & non-AUTO_STOCK mode (400)
    await usersService.updateStatus(buyerC.id, { status: UserStatus.ACTIVE }, mgrActor);

    await expect(
      ordersService.createAutoStockOrder({
        userId: buyerC.id,
        dto: {
          packageId: stockPkg3Id,
          quantity: 6,
          idempotencyKey: 'ord-over-max-qty-001',
          customerInputs: { player_id: '123456', account_pin: 'secret' },
        },
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      ordersService.createAutoStockOrder({
        userId: buyerC.id,
        dto: {
          packageId: autoApiPkgId,
          quantity: 1,
          idempotencyKey: 'ord-wrong-mode-001',
          customerInputs: {},
        },
      }),
    ).rejects.toThrow(BadRequestException);

    expect((await usersService.findByTelegramId('5003'))?.walletBalance).toBe('30.0000');
    expect((await packageModel.findById(stockPkg3Id).lean())?.stockCountCached).toBe(2);

    // Self-healing stockCountCached when stale count > actual AVAILABLE items on INSUFFICIENT_STOCK abort
    await packageModel.updateOne({ _id: new Types.ObjectId(stockPkg3Id) }, { $set: { stockCountCached: 99 } });
    await expect(
      ordersService.createAutoStockOrder({
        userId: buyerC.id,
        dto: {
          packageId: stockPkg3Id,
          quantity: 5,
          idempotencyKey: 'ord-insufficient-heal-001',
          customerInputs: { player_id: '123456', account_pin: 'secret' },
        },
      }),
    ).rejects.toThrow(ConflictException);
    expect((await usersService.findByTelegramId('5003'))?.walletBalance).toBe('30.0000');
    expect((await packageModel.findById(stockPkg3Id).lean())?.stockCountCached).toBe(2);
  });

  it('enforces operatorAutoRefundCap on refunds (403) and restricts reject-no-refund to SUPER_ADMIN/MANAGER/FINANCE', async () => {
    const { user: buyerD } = await usersService.registerOrLoad({
      telegramId: '5004',
      username: 'buyer_d',
    });

    await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/wallet/adjustments',
      headers: { cookie: financeCookie },
      payload: {
        userId: buyerD.id,
        direction: 'CREDIT',
        amount: '30.0000',
        note: 'Funding buyer D',
        idempotencyKey: 'ord-fund-d-001',
      },
    });

    const bigOrder = await ordersService.createAutoStockOrder({
      userId: buyerD.id,
      dto: {
        packageId: stockPkg10Id,
        quantity: 1,
        idempotencyKey: 'ord-cap-big-001',
        customerInputs: { player_id: '123456', account_pin: 'pin1' },
      },
    });
    const smallOrder = await ordersService.createAutoStockOrder({
      userId: buyerD.id,
      dto: {
        packageId: stockPkg3Id,
        quantity: 1,
        idempotencyKey: 'ord-cap-small-001',
        customerInputs: { player_id: '123456', account_pin: 'pin2' },
      },
    });

    // OPERATOR cap is 5.0000 -> refunding 10.0000 fails with 403
    const overCapRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/orders/${bigOrder.order.id}/refund`,
      headers: { cookie: operatorCookie },
      payload: { mode: 'FULL', reason: 'Attempt above operator cap' },
    });
    expect(overCapRes.statusCode).toBe(403);
    expect((await orderModel.findById(bigOrder.order.id).lean())?.status).toBe(OrderStatus.COMPLETED);

    // OPERATOR refunding 3.0000 <= 5.0000 succeeds
    const underCapRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/orders/${smallOrder.order.id}/refund`,
      headers: { cookie: operatorCookie },
      payload: { mode: 'FULL', restockItems: true, reason: 'Within cap and restocked' },
    });
    expect(underCapRes.statusCode).toBe(200);
    expect((await orderModel.findById(smallOrder.order.id).lean())?.status).toBe(
      OrderStatus.REFUNDED,
    );
    // Restock brought ORD-CODE-3 back to AVAILABLE
    expect((await packageModel.findById(stockPkg3Id).lean())?.stockCountCached).toBe(2);

    // Seed a FAILED_PENDING_REFUND order to test reject-no-refund RBAC and transitions
    const pendingOrder = await orderModel.create({
      orderCode: 'ORD-20261204-PENDING1',
      idempotencyKey: 'ord-pending-reject-001',
      userId: new Types.ObjectId(buyerD.id),
      productId: new Types.ObjectId(bigOrder.order.productId),
      packageId: new Types.ObjectId(autoApiPkgId),
      quantity: 1,
      unitPrice: Types.Decimal128.fromString('1.0000'),
      totalAmount: Types.Decimal128.fromString('1.0000'),
      fulfillmentMode: FulfillmentMode.AUTO_API,
      status: OrderStatus.FAILED_PENDING_REFUND,
      statusTimeline: [
        {
          status: OrderStatus.FAILED_PENDING_REFUND,
          actor: 'system:test',
          note: 'Ambiguous failure',
          at: new Date(),
        },
      ],
    });

    // OPERATOR and SUPPORT (even with custom ORDERS_REFUND) get 403 on reject-no-refund
    const opReject = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/orders/${pendingOrder._id.toString()}/reject-no-refund`,
      headers: { cookie: operatorCookie },
      payload: { reason: 'Operator cannot reject without refund' },
    });
    expect(opReject.statusCode).toBe(403);

    const supReject = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/orders/${pendingOrder._id.toString()}/reject-no-refund`,
      headers: { cookie: supportCookie },
      payload: { reason: 'Support cannot reject without refund' },
    });
    expect(supReject.statusCode).toBe(403);

    // Cannot reject already COMPLETED order -> 400
    const completedReject = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/orders/${bigOrder.order.id}/reject-no-refund`,
      headers: { cookie: financeCookie },
      payload: { reason: 'Completed order cannot be rejected no refund' },
    });
    expect(completedReject.statusCode).toBe(400);

    // FINANCE transitions FAILED_PENDING_REFUND -> REJECTED_NO_REFUND with audit log
    const finReject = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/orders/${pendingOrder._id.toString()}/reject-no-refund`,
      headers: { cookie: financeCookie },
      payload: { reason: 'Confirmed chargeback abuse' },
    });
    expect(finReject.statusCode).toBe(200);
    const finRejectBody = finReject.json() as { status: OrderStatus; failureReason: string };
    expect(finRejectBody.status).toBe(OrderStatus.REJECTED_NO_REFUND);
    expect(finRejectBody.failureReason).toBe('Confirmed chargeback abuse');

    const rejectAudit = await auditModel
      .findOne({ action: 'ORDER_REJECTED_NO_REFUND', targetId: pendingOrder._id.toString() })
      .lean();
    expect(rejectAudit).not.toBeNull();

    // Cannot refund REJECTED_NO_REFUND order
    const refundRejected = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/orders/${pendingOrder._id.toString()}/refund`,
      headers: { cookie: financeCookie },
      payload: { mode: 'FULL', reason: 'Should fail on REJECTED_NO_REFUND' },
    });
    expect(refundRejected.statusCode).toBe(400);

    // Customer listByUser returns CustomerOrderView with decrypted deliveredItems and Admin filters work
    const customerList = await ordersService.listByUser(buyerD.id, 1, 10);
    expect(customerList.total).toBe(3);
    const bigCustomerView = customerList.items.find((o) => o.id === bigOrder.order.id);
    expect(bigCustomerView?.deliveredItems).toEqual(['CAP-CODE-1']);
    expect(bigCustomerView?.productName).toBe('Loaded Account Key');
    expect(bigCustomerView?.packageName).toBe('$10 Pack');

    const filteredRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/orders?userId=${buyerD.id}&status=${OrderStatus.REJECTED_NO_REFUND}&fulfillmentMode=${FulfillmentMode.AUTO_API}`,
      headers: { cookie: financeCookie },
    });
    expect(filteredRes.statusCode).toBe(200);
    const filteredBody = filteredRes.json() as { items: Array<{ id: string }>; total: number };
    expect(filteredBody.total).toBe(1);
    expect(filteredBody.items[0]!.id).toBe(pendingOrder._id.toString());
  });

  it('blocks OPERATOR from bypassing operatorAutoRefundCap via sequential PARTIAL_ITEMS refunds (403)', async () => {
    const staffService = ctx.app.get(StaffService);
    await staffService.create(
      {
        email: 'ord-op-cap10@dsdukan.local',
        name: 'Operator Cap 10',
        password: 'OperatorPassword123!',
        role: StaffRole.OPERATOR,
        operatorAutoRefundCap: '10.0000',
        customPermissions: [],
        isActive: true,
      },
      { staffId: 'seed', staffEmail: 'seed@dsdukan.local' },
    );
    const opCap10Cookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'ord-op-cap10@dsdukan.local', password: 'OperatorPassword123!' },
      }),
    );

    const uploadRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/stock/upload',
      headers: { cookie: managerCookie },
      payload: {
        packageId: stockPkg10Id,
        items: ['SEQ-CAP-1', 'SEQ-CAP-2'],
      },
    });
    expect([200, 201]).toContain(uploadRes.statusCode);

    const { user: buyerE } = await usersService.registerOrLoad({
      telegramId: '5005',
      username: 'buyer_e',
    });

    await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/wallet/adjustments',
      headers: { cookie: financeCookie },
      payload: {
        userId: buyerE.id,
        direction: 'CREDIT',
        amount: '25.0000',
        note: 'Funding buyer E',
        idempotencyKey: 'ord-fund-e-001',
      },
    });

    const seqOrder = await ordersService.createAutoStockOrder({
      userId: buyerE.id,
      dto: {
        packageId: stockPkg10Id,
        quantity: 2,
        idempotencyKey: 'ord-seq-cap-001',
        customerInputs: { player_id: '123456', account_pin: 'pin-seq' },
      },
    });

    const detailRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/orders/${seqOrder.order.id}`,
      headers: { cookie: opCap10Cookie },
    });
    expect(detailRes.statusCode).toBe(200);
    const detail = detailRes.json() as { stockItems: Array<{ id: string }> };
    expect(detail.stockItems).toHaveLength(2);
    const [firstItem, secondItem] = detail.stockItems;

    // First 10.0000 PARTIAL_ITEMS refund matches cap 10.0000 -> 200 OK
    const firstRefundRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/orders/${seqOrder.order.id}/refund`,
      headers: { cookie: opCap10Cookie },
      payload: {
        mode: 'PARTIAL_ITEMS',
        stockItemIds: [firstItem!.id],
        restockItems: false,
        reason: 'First item defective',
      },
    });
    expect(firstRefundRes.statusCode).toBe(200);
    expect((firstRefundRes.json() as { refundedAmount: string }).refundedAmount).toBe('10.0000');

    // Second 10.0000 PARTIAL_ITEMS refund pushes cumulative refundedAmount to 20.0000 > 10.0000 -> 403 Forbidden
    const secondRefundRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/orders/${seqOrder.order.id}/refund`,
      headers: { cookie: opCap10Cookie },
      payload: {
        mode: 'PARTIAL_ITEMS',
        stockItemIds: [secondItem!.id],
        restockItems: false,
        reason: 'Attempt cap bypass on second item',
      },
    });
    expect(secondRefundRes.statusCode).toBe(403);

    const persistedOrder = await orderModel.findById(seqOrder.order.id).lean();
    expect(persistedOrder?.status).toBe(OrderStatus.PARTIALLY_REFUNDED);
    expect(persistedOrder?.refundedAmount.toString()).toBe('10.0000');
    expect(persistedOrder?.refundedQuantity).toBe(1);
    expect((await stockItemModel.findById(secondItem!.id).lean())?.status).toBe(
      StockItemStatus.SOLD,
    );
  });
});
