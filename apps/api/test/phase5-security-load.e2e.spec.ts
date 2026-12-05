import { OrderBotStatus, FulfillmentMode, OrderStatus, ProductType, StaffRole } from '@dsdukan/shared';
import { getModelToken } from '@nestjs/mongoose';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Model, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AesGcmService } from '../src/common/crypto/aes-gcm.service';
import { toDecimal128 } from '../src/common/db/decimal128.util';
import { AdminAuditLog } from '../src/modules/audit/schemas/admin-audit-log.schema';
import { FulfillmentGroup } from '../src/modules/bots/order-bots/schemas/fulfillment-group.schema';
import { OrderBot } from '../src/modules/bots/order-bots/schemas/order-bot.schema';
import { Category } from '../src/modules/catalog/schemas/category.schema';
import { Package } from '../src/modules/catalog/schemas/package.schema';
import { Product } from '../src/modules/catalog/schemas/product.schema';
import { ManualFulfillmentService } from '../src/modules/fulfillment/manual-fulfillment.service';
import { OrdersService } from '../src/modules/orders/orders.service';
import { Order } from '../src/modules/orders/schemas/order.schema';
import { StaffUser } from '../src/modules/staff/schemas/staff-user.schema';
import { StaffService } from '../src/modules/staff/staff.service';
import { StockItem } from '../src/modules/stock/schemas/stock-item.schema';
import { StockService } from '../src/modules/stock/stock.service';
import { UsersService } from '../src/modules/users/users.service';
import { User } from '../src/modules/users/schemas/user.schema';
import { WalletService } from '../src/modules/wallet/wallet.service';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

type InjectResponse = Awaited<ReturnType<NestFastifyApplication['inject']>>;
function cookie(res: InjectResponse): string {
  return res.cookies
    .filter((item) => item.value)
    .map((item) => `${item.name}=${item.value}`)
    .join('; ');
}

describe('Phase 5 Security, Encryption & Concurrency Audit (e2e)', () => {
  let ctx: TestApiContext;
  const cookies = new Map<StaffRole, string>();
  const staffPasswords = {
    super: 'SuperSecretPass!2026',
    manager: 'ManagerSecretPass!2026',
    finance: 'FinanceSecretPass!2026',
    operator: 'OperatorSecretPass!2026',
    support: 'SupportSecretPass!2026',
  };

  beforeAll(async () => {
    process.env.CUSTOMER_BOT_WEBHOOK_SECRET = 'customer-webhook-secret-phase5';
    ctx = await createTestApiApp();
    const staff = ctx.app.get(StaffService);

    const actors: Array<[StaffRole, string, string, string, string | undefined]> = [
      [StaffRole.SUPER_ADMIN, 'sec-super@dsdukan.local', 'Sec Super', staffPasswords.super, undefined],
      [StaffRole.MANAGER, 'sec-manager@dsdukan.local', 'Sec Manager', staffPasswords.manager, undefined],
      [StaffRole.FINANCE, 'sec-finance@dsdukan.local', 'Sec Finance', staffPasswords.finance, undefined],
      [StaffRole.OPERATOR, 'sec-operator@dsdukan.local', 'Sec Operator', staffPasswords.operator, '880001'],
      [StaffRole.SUPPORT, 'sec-support@dsdukan.local', 'Sec Support', staffPasswords.support, undefined],
    ];

    for (const [role, email, name, password, telegramUserId] of actors) {
      await staff.create(
        {
          email,
          name,
          password,
          role,
          telegramUserId,
          customPermissions: [],
          isActive: true,
        },
        { staffId: 'sec-seed', staffEmail: 'sec-seed@dsdukan.local' },
      );
      const loginRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email, password },
      });
      expect(loginRes.statusCode).toBe(200);
      cookies.set(role, cookie(loginRes));
    }
  });

  afterAll(async () => {
    delete process.env.CUSTOMER_BOT_WEBHOOK_SECRET;
    await ctx?.close();
  });

  it('enforces exhaustive 5-role RBAC matrix and 401 unauthenticated guards across admin endpoints', async () => {
    const matrix: Array<{ url: string; allowed: StaffRole[] }> = [
      { url: '/api/v1/staff', allowed: [StaffRole.SUPER_ADMIN] },
      { url: '/api/v1/settings', allowed: [StaffRole.SUPER_ADMIN] },
      { url: '/api/v1/audit-logs', allowed: [StaffRole.SUPER_ADMIN] },
      { url: '/api/v1/reports/audit_logs', allowed: [StaffRole.SUPER_ADMIN] },
      {
        url: '/api/v1/reports/orders',
        allowed: [StaffRole.SUPER_ADMIN, StaffRole.MANAGER, StaffRole.FINANCE],
      },
      { url: '/api/v1/payments/deposits', allowed: [StaffRole.SUPER_ADMIN, StaffRole.FINANCE] },
      { url: '/api/v1/stock', allowed: [StaffRole.SUPER_ADMIN, StaffRole.MANAGER] },
      { url: '/api/v1/order-bots', allowed: [StaffRole.SUPER_ADMIN, StaffRole.MANAGER] },
      { url: '/api/v1/fulfillment-groups', allowed: [StaffRole.SUPER_ADMIN, StaffRole.MANAGER] },
      { url: '/api/v1/support/tickets', allowed: [StaffRole.SUPER_ADMIN, StaffRole.MANAGER, StaffRole.SUPPORT] },
      {
        url: '/api/v1/orders',
        allowed: [
          StaffRole.SUPER_ADMIN,
          StaffRole.MANAGER,
          StaffRole.FINANCE,
          StaffRole.OPERATOR,
          StaffRole.SUPPORT,
        ],
      },
    ];

    for (const entry of matrix) {
      const unauth = await ctx.app.inject({ method: 'GET', url: entry.url });
      expect(unauth.statusCode, `unauth ${entry.url}`).toBe(401);

      for (const role of Object.values(StaffRole)) {
        const res = await ctx.app.inject({
          method: 'GET',
          url: entry.url,
          headers: { cookie: cookies.get(role)! },
        });
        if (entry.allowed.includes(role)) {
          expect(res.statusCode, `${role} allowed ${entry.url}`).toBe(200);
        } else {
          expect(res.statusCode, `${role} denied ${entry.url}`).toBe(403);
        }
      }
    }
  });

  it('rejects spoofed webhook secrets and stores zero plaintext secrets in MongoDB or audit logs', async () => {
    const badCustomerWebhook = await ctx.app.inject({
      method: 'POST',
      url: '/webhooks/telegram/customer',
      headers: { 'x-telegram-bot-api-secret-token': 'wrong-secret' },
      payload: { update_id: 1 },
    });
    expect(badCustomerWebhook.statusCode).toBe(401);

    const badOrderBotWebhook = await ctx.app.inject({
      method: 'POST',
      url: `/webhooks/telegram/order-bot/${new Types.ObjectId().toString()}`,
      headers: { 'x-telegram-bot-api-secret-token': 'wrong-secret' },
      payload: { update_id: 2 },
    });
    expect([401, 404]).toContain(badOrderBotWebhook.statusCode);

    // Seed encrypted stock secret and sensitive manual order input
    const categoryModel = ctx.app.get<Model<Category>>(getModelToken(Category.name));
    const productModel = ctx.app.get<Model<Product>>(getModelToken(Product.name));
    const packageModel = ctx.app.get<Model<Package>>(getModelToken(Package.name));
    const stockService = ctx.app.get(StockService);
    const usersService = ctx.app.get(UsersService);
    const walletService = ctx.app.get(WalletService);
    const ordersService = ctx.app.get(OrdersService);

    const cat = await categoryModel.create({ name: 'SecCat', slug: 'sec-cat', fallbackEmoji: '🔐' });
    const stockProd = await productModel.create({
      categoryId: cat._id,
      name: 'SecStockProd',
      slug: 'sec-stock-prod',
      fallbackEmoji: '🔑',
      productType: ProductType.DIGITAL_STOCK,
      fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    });
    const stockPkg = await packageModel.create({
      productId: stockProd._id,
      name: 'SecStockPkg',
      fallbackEmoji: '🔑',
      price: toDecimal128('1.0000'),
      costPrice: toDecimal128('0.5000'),
      maxQuantity: 10,
    });

    const plainStockSecret = 'PLAIN_GIFT_CARD_SECRET_99887766';
    await stockService.bulkUpload(
      { packageId: stockPkg._id.toString(), items: [plainStockSecret] },
      { staffId: 'sec-seed', staffEmail: 'sec-seed@dsdukan.local' },
    );

    const cryptoService = ctx.app.get(AesGcmService);
    const botModel = ctx.app.get<Model<OrderBot>>(getModelToken(OrderBot.name));
    const groupModel = ctx.app.get<Model<FulfillmentGroup>>(getModelToken(FulfillmentGroup.name));
    const plainOrderBotToken = '987654321:AAH_ORDER_BOT_PLAIN_TOKEN_SECRET';
    const orderBot = await botModel.create({
      name: 'Sec Order Bot',
      botTelegramId: '987654321',
      botUsername: 'sec_order_bot',
      tokenEncrypted: cryptoService.encrypt(plainOrderBotToken),
      webhookSecretEncrypted: cryptoService.encrypt('order-bot-webhook-secret-999'),
      status: OrderBotStatus.ACTIVE,
    });
    const group = await groupModel.create({
      name: 'Sec Fulfillment Group',
      orderBotId: orderBot._id,
      telegramChatId: '-100555444333',
      assignedCategoryIds: [cat._id],
      isActive: true,
    });

    const manualProd = await productModel.create({
      categoryId: cat._id,
      fulfillmentGroupId: group._id,
      name: 'SecManualProd',
      slug: 'sec-manual-prod',
      fallbackEmoji: '📩',
      productType: ProductType.MANUAL_DIRECT,
      fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
      inputSchema: [
        { key: 'email', label: 'Email', type: 'email', required: true, isSensitive: false, stepOrder: 1 },
        { key: 'pass', label: 'Password', type: 'text', required: true, isSensitive: true, stepOrder: 2 },
      ],
    });
    const manualPkg = await packageModel.create({
      productId: manualProd._id,
      name: 'SecManualPkg',
      fallbackEmoji: '📩',
      price: toDecimal128('2.0000'),
      costPrice: toDecimal128('1.0000'),
    });

    const { user } = await usersService.registerOrLoad({ telegramId: '991501', username: 'sec_buyer' });
    await walletService.adminAdjust(
      {
        userId: user.id,
        direction: 'CREDIT',
        amount: '10.0000',
        note: 'security test fund',
        idempotencyKey: 'sec-fund-1',
      },
      { staffId: 'sec-seed', staffEmail: 'sec-seed@dsdukan.local' },
    );

    const plainLoginPassword = 'USER_PLAIN_LOGIN_PASS_445566!';
    await ordersService.createOrder({
      userId: user.id,
      dto: {
        packageId: manualPkg._id.toString(),
        quantity: 1,
        idempotencyKey: 'sec-manual-order-1',
        customerInputs: { email: 'buyer@example.com', pass: plainLoginPassword },
      },
    });

    // Query raw MongoDB documents directly to assert zero plaintext leakage
    const staffRaw = JSON.stringify(await ctx.app.get<Model<StaffUser>>(getModelToken(StaffUser.name)).find({}).lean());
    const stockRaw = JSON.stringify(await ctx.app.get<Model<StockItem>>(getModelToken(StockItem.name)).find({}).lean());
    const orderRaw = JSON.stringify(await ctx.app.get<Model<Order>>(getModelToken(Order.name)).find({}).lean());
    const auditRaw = JSON.stringify(await ctx.app.get<Model<AdminAuditLog>>(getModelToken(AdminAuditLog.name)).find({}).lean());
    const botRaw = JSON.stringify(await ctx.app.get<Model<OrderBot>>(getModelToken(OrderBot.name)).find({}).lean());

    expect(staffRaw).not.toContain(staffPasswords.super);
    expect(stockRaw).not.toContain(plainStockSecret);
    expect(orderRaw).not.toContain(plainLoginPassword);
    expect(auditRaw).not.toContain(plainStockSecret);
    expect(auditRaw).not.toContain(plainLoginPassword);
    expect(auditRaw).not.toContain(staffPasswords.super);
    expect(botRaw).not.toContain(plainOrderBotToken);
    expect(botRaw).not.toContain('order-bot-webhook-secret-999');
  });

  it('prevents double-spend, stock overselling, and dual operator claims under parallel load', async () => {
    const categoryModel = ctx.app.get<Model<Category>>(getModelToken(Category.name));
    const productModel = ctx.app.get<Model<Product>>(getModelToken(Product.name));
    const packageModel = ctx.app.get<Model<Package>>(getModelToken(Package.name));
    const userModel = ctx.app.get<Model<User>>(getModelToken(User.name));
    const stockModel = ctx.app.get<Model<StockItem>>(getModelToken(StockItem.name));
    const orderModel = ctx.app.get<Model<Order>>(getModelToken(Order.name));

    const stockService = ctx.app.get(StockService);
    const usersService = ctx.app.get(UsersService);
    const walletService = ctx.app.get(WalletService);
    const ordersService = ctx.app.get(OrdersService);
    const manualFulfillment = ctx.app.get(ManualFulfillmentService);

    const cat = await categoryModel.create({ name: 'LoadCat', slug: 'load-cat', fallbackEmoji: '⚡' });
    const prod = await productModel.create({
      categoryId: cat._id,
      name: 'LoadProd',
      slug: 'load-prod',
      fallbackEmoji: '⚡',
      productType: ProductType.DIGITAL_STOCK,
      fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    });
    const pkg = await packageModel.create({
      productId: prod._id,
      name: 'LoadPkg',
      fallbackEmoji: '⚡',
      price: toDecimal128('3.0000'),
      costPrice: toDecimal128('1.5000'),
      maxQuantity: 1,
    });

    await stockService.bulkUpload(
      { packageId: pkg._id.toString(), items: ['LOAD-CODE-1', 'LOAD-CODE-2', 'LOAD-CODE-3'] },
      { staffId: 'sec-seed', staffEmail: 'sec-seed@dsdukan.local' },
    );

    const { user } = await usersService.registerOrLoad({ telegramId: '991599', username: 'load_buyer' });
    await walletService.adminAdjust(
      {
        userId: user.id,
        direction: 'CREDIT',
        amount: '30.0000',
        note: 'load balance',
        idempotencyKey: 'sec-fund-2',
      },
      { staffId: 'sec-seed', staffEmail: 'sec-seed@dsdukan.local' },
    );

    // 8 parallel purchases against 3 stock items -> strictly 3 succeed
    const attempts = await Promise.allSettled(
      Array.from({ length: 8 }, (_, idx) =>
        ordersService.createAutoStockOrder({
          userId: user.id,
          dto: {
            packageId: pkg._id.toString(),
            quantity: 1,
            idempotencyKey: `load-checkout-${idx}`,
            customerInputs: {},
          },
        }),
      ),
    );
    const succeeded = attempts.filter((r) => r.status === 'fulfilled');
    expect(succeeded).toHaveLength(3);
    expect(await stockModel.countDocuments({ packageId: pkg._id, status: 'SOLD' })).toBe(3);

    const updatedUser = await userModel.findById(user.id).lean();
    expect(updatedUser?.walletBalance.toString()).toBe('21.0000');

    // Parallel exclusive claim test across 5 operators
    const orderBotId = new Types.ObjectId();
    const manualOrder = await orderModel.create({
      orderCode: 'LOAD-MAN-1',
      idempotencyKey: 'load-man-1',
      userId: user.id,
      productId: prod._id,
      packageId: pkg._id,
      quantity: 1,
      unitPrice: toDecimal128('3.0000'),
      unitCostPrice: toDecimal128('1.5000'),
      totalAmount: toDecimal128('3.0000'),
      fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
      status: OrderStatus.QUEUED_MANUAL,
      assignedOrderBotId: orderBotId,
    });

    const staffService = ctx.app.get(StaffService);
    const opTgIds = ['880101', '880102', '880103', '880104', '880105'];
    for (const tgId of opTgIds) {
      await staffService.create(
        {
          email: `op-${tgId}@dsdukan.local`,
          name: `Op ${tgId}`,
          password: 'OpPassword123!',
          role: StaffRole.OPERATOR,
          telegramUserId: tgId,
          customPermissions: [],
          isActive: true,
        },
        { staffId: 'sec-seed', staffEmail: 'sec-seed@dsdukan.local' },
      );
    }

    const claimAttempts = await Promise.all(
      opTgIds.map((tgId) =>
        manualFulfillment.handleClaimCallback(
          orderBotId.toString(),
          tgId,
          `@op_${tgId}`,
          manualOrder._id.toString(),
        ),
      ),
    );
    const claimWinners = claimAttempts.filter((r) => r.ok);
    expect(claimWinners).toHaveLength(1);
  });
});
