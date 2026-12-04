import {
  FulfillmentMode,
  ProductType,
  StaffRole,
  StockItemStatus,
  WalletTxType,
} from '@dsdukan/shared';
import { getModelToken } from '@nestjs/mongoose';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Model, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Package } from '../src/modules/catalog/schemas/package.schema';
import { Order } from '../src/modules/orders/schemas/order.schema';
import { OrdersService } from '../src/modules/orders/orders.service';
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

describe('Orders Concurrency & Idempotency Stress Tests (e2e)', () => {
  let ctx: TestApiContext;
  let ordersService: OrdersService;
  let usersService: UsersService;
  let orderModel: Model<Order>;
  let packageModel: Model<Package>;
  let stockItemModel: Model<StockItem>;
  let walletTxModel: Model<WalletTransaction>;

  let managerCookie: string;
  let financeCookie: string;
  let productId: string;

  async function createAutoStockPkgWithCodes(
    name: string,
    price: string,
    codes: string[],
  ): Promise<string> {
    const pkgRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/packages',
      headers: { cookie: managerCookie },
      payload: {
        productId,
        name,
        fallbackEmoji: '📦',
        price,
        costPrice: '1.0000',
        minQuantity: 1,
        maxQuantity: 10,
      },
    });
    expect(pkgRes.statusCode).toBe(201);
    const pkgId = (pkgRes.json() as { id: string }).id;

    const uploadRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/stock/upload',
      headers: { cookie: managerCookie },
      payload: { packageId: pkgId, items: codes },
    });
    expect([200, 201]).toContain(uploadRes.statusCode);
    return pkgId;
  }

  async function createFundedBuyer(
    telegramId: string,
    amount: string,
    keySuffix: string,
  ): Promise<string> {
    const { user } = await usersService.registerOrLoad({
      telegramId,
      username: `race_buyer_${telegramId}`,
    });
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/wallet/adjustments',
      headers: { cookie: financeCookie },
      payload: {
        userId: user.id,
        direction: 'CREDIT',
        amount,
        note: 'Race test funding',
        idempotencyKey: `race-fund-${keySuffix}`,
      },
    });
    expect([200, 201]).toContain(res.statusCode);
    return user.id;
  }

  beforeAll(async () => {
    ctx = await createTestApiApp();
    ordersService = ctx.app.get(OrdersService);
    usersService = ctx.app.get(UsersService);
    orderModel = ctx.app.get<Model<Order>>(getModelToken(Order.name));
    packageModel = ctx.app.get<Model<Package>>(getModelToken(Package.name));
    stockItemModel = ctx.app.get<Model<StockItem>>(getModelToken(StockItem.name));
    walletTxModel = ctx.app.get<Model<WalletTransaction>>(getModelToken(WalletTransaction.name));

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
        email: 'race-mgr@dsdukan.local',
        name: 'Race Manager',
        password: 'ManagerPassword123!',
        role: StaffRole.MANAGER,
        customPermissions: [],
        isActive: true,
      },
      seedActor,
    );
    await staffService.create(
      {
        email: 'race-fin@dsdukan.local',
        name: 'Race Finance',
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
        payload: { email: 'race-mgr@dsdukan.local', password: 'ManagerPassword123!' },
      }),
    );
    financeCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'race-fin@dsdukan.local', password: 'FinancePassword123!' },
      }),
    );

    const catRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/categories',
      headers: { cookie: managerCookie },
      payload: { name: 'Race Keys', slug: 'race-keys-cat', fallbackEmoji: '🏁', sortOrder: 1 },
    });
    expect(catRes.statusCode).toBe(201);
    const categoryId = (catRes.json() as { id: string }).id;

    const prodRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: { cookie: managerCookie },
      payload: {
        categoryId,
        name: 'Race Stock Product',
        slug: 'race-stock-prod',
        fallbackEmoji: '🎯',
        productType: ProductType.DIGITAL_STOCK,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        inputSchema: [],
      },
    });
    expect(prodRes.statusCode).toBe(201);
    productId = (prodRes.json() as { id: string }).id;
  });

  afterAll(async () => {
    if (ctx) {
      await ctx.close();
    }
  });

  it('prevents overlapping multi-qty overselling between 2 parallel buyers (Review Focus #1)', async () => {
    const pkgId = await createAutoStockPkgWithCodes('Overlap $5 Pack', '5.0000', [
      'RACE-OV-1',
      'RACE-OV-2',
      'RACE-OV-3',
    ]);
    const buyerBId = await createFundedBuyer('8001', '20.0000', 'ov-b');
    const buyerCId = await createFundedBuyer('8002', '20.0000', 'ov-c');

    const results = await Promise.allSettled([
      ordersService.createAutoStockOrder({
        userId: buyerBId,
        dto: {
          packageId: pkgId,
          quantity: 2,
          idempotencyKey: 'race-ov-buy-b-001',
          customerInputs: {},
        },
      }),
      ordersService.createAutoStockOrder({
        userId: buyerCId,
        dto: {
          packageId: pkgId,
          quantity: 2,
          idempotencyKey: 'race-ov-buy-c-001',
          customerInputs: {},
        },
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const winner = fulfilled[0]!.value;
    expect(winner.deliveredItems).toHaveLength(2);
    expect(new Set(winner.deliveredItems).size).toBe(2);

    const err = rejected[0]!.reason as { status?: number; getStatus?: () => number };
    const status = typeof err.getStatus === 'function' ? err.getStatus() : err.status;
    expect(status).toBe(409);

    const winnerId = winner.order.userId;
    const loserId = winnerId === buyerBId ? buyerCId : buyerBId;

    const winnerUser = await usersService.findById(winnerId);
    const loserUser = await usersService.findById(loserId);
    expect(winnerUser.walletBalance).toBe('10.0000');
    expect(loserUser.walletBalance).toBe('20.0000');

    expect(await orderModel.countDocuments({ packageId: new Types.ObjectId(pkgId) })).toBe(1);
    expect((await packageModel.findById(pkgId).lean())?.stockCountCached).toBe(1);
    expect(
      await stockItemModel.countDocuments({
        packageId: new Types.ObjectId(pkgId),
        status: StockItemStatus.AVAILABLE,
      }),
    ).toBe(1);
  });

  it('allows exactly 2 of 5 parallel buyers to claim 2 available stock items with zero shared items (Review Focus #1)', async () => {
    const pkgId = await createAutoStockPkgWithCodes('5-Way Race $4 Pack', '4.0000', [
      'RACE-5W-1',
      'RACE-5W-2',
    ]);

    const buyerIds = await Promise.all([
      createFundedBuyer('8101', '20.0000', '5w-1'),
      createFundedBuyer('8102', '20.0000', '5w-2'),
      createFundedBuyer('8103', '20.0000', '5w-3'),
      createFundedBuyer('8104', '20.0000', '5w-4'),
      createFundedBuyer('8105', '20.0000', '5w-5'),
    ]);

    const results = await Promise.allSettled(
      buyerIds.map((userId, idx) =>
        ordersService.createAutoStockOrder({
          userId,
          dto: {
            packageId: pkgId,
            quantity: 1,
            idempotencyKey: `race-5w-buyer-${idx}-001`,
            customerInputs: {},
          },
        }),
      ),
    );

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(2);
    expect(rejected).toHaveLength(3);

    const allDelivered = fulfilled.flatMap((f) => f.value.deliveredItems);
    expect(allDelivered).toHaveLength(2);
    expect(new Set(allDelivered).size).toBe(2);

    for (const rej of rejected) {
      const err = rej.reason as { status?: number; getStatus?: () => number };
      const status = typeof err.getStatus === 'function' ? err.getStatus() : err.status;
      expect(status).toBe(409);
    }

    const soldItems = await stockItemModel
      .find({ packageId: new Types.ObjectId(pkgId), status: StockItemStatus.SOLD })
      .lean();
    expect(soldItems).toHaveLength(2);
    expect(new Set(soldItems.map((s) => s._id.toString())).size).toBe(2);
    expect((await packageModel.findById(pkgId).lean())?.stockCountCached).toBe(0);

    const winnerUserIds = new Set(fulfilled.map((f) => f.value.order.userId));
    for (const bId of buyerIds) {
      const u = await usersService.findById(bId);
      expect(u.walletBalance).toBe(winnerUserIds.has(bId) ? '16.0000' : '20.0000');
    }
  });

  it('deduplicates concurrent double-click checkout with identical idempotencyKey (Review Focus #4)', async () => {
    const pkgId = await createAutoStockPkgWithCodes('Idempotency Race $3 Pack', '3.0000', [
      'RACE-IDEM-1',
      'RACE-IDEM-2',
      'RACE-IDEM-3',
      'RACE-IDEM-4',
      'RACE-IDEM-5',
    ]);
    const buyerId = await createFundedBuyer('8201', '20.0000', 'idem-1');

    const [r1, r2] = await Promise.all([
      ordersService.createAutoStockOrder({
        userId: buyerId,
        dto: {
          packageId: pkgId,
          quantity: 1,
          idempotencyKey: 'same-key-race-001',
          customerInputs: {},
        },
      }),
      ordersService.createAutoStockOrder({
        userId: buyerId,
        dto: {
          packageId: pkgId,
          quantity: 1,
          idempotencyKey: 'same-key-race-001',
          customerInputs: {},
        },
      }),
    ]);

    expect(r1.order.orderCode).toBe(r2.order.orderCode);
    expect(r1.order.id).toBe(r2.order.id);
    expect(r1.deliveredItems).toEqual(r2.deliveredItems);
    expect(r1.deliveredItems).toHaveLength(1);
    expect(r1.duplicateReplay || r2.duplicateReplay).toBe(true);

    expect(await orderModel.countDocuments({ idempotencyKey: 'same-key-race-001' })).toBe(1);
    expect(
      await walletTxModel.countDocuments({
        userId: new Types.ObjectId(buyerId),
        type: WalletTxType.PURCHASE_DEBIT,
      }),
    ).toBe(1);
    expect((await usersService.findById(buyerId)).walletBalance).toBe('17.0000');
    expect((await packageModel.findById(pkgId).lean())?.stockCountCached).toBe(4);

    // Also verify exact-balance concurrent double-click does not trigger false insufficient-funds failure
    const exactBuyerId = await createFundedBuyer('8202', '3.0000', 'idem-exact');
    const [e1, e2] = await Promise.all([
      ordersService.createAutoStockOrder({
        userId: exactBuyerId,
        dto: {
          packageId: pkgId,
          quantity: 1,
          idempotencyKey: 'same-key-exact-002',
          customerInputs: {},
        },
      }),
      ordersService.createAutoStockOrder({
        userId: exactBuyerId,
        dto: {
          packageId: pkgId,
          quantity: 1,
          idempotencyKey: 'same-key-exact-002',
          customerInputs: {},
        },
      }),
    ]);

    expect(e1.order.orderCode).toBe(e2.order.orderCode);
    expect(e1.deliveredItems).toEqual(e2.deliveredItems);
    expect((await usersService.findById(exactBuyerId)).walletBalance).toBe('0.0000');
    expect((await packageModel.findById(pkgId).lean())?.stockCountCached).toBe(3);
  });
});
