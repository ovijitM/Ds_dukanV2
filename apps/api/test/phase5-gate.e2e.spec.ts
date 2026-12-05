import {
  DepositMethod,
  DepositStatus,
  FulfillmentMode,
  OrderBotStatus,
  OrderStatus,
  ProductType,
  StaffRole,
} from '@dsdukan/shared';
import { getModelToken } from '@nestjs/mongoose';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AesGcmService } from '../src/common/crypto/aes-gcm.service';
import { toDecimal128 } from '../src/common/db/decimal128.util';
import { OrderBot } from '../src/modules/bots/order-bots/schemas/order-bot.schema';
import { Category } from '../src/modules/catalog/schemas/category.schema';
import { Package } from '../src/modules/catalog/schemas/package.schema';
import { Product } from '../src/modules/catalog/schemas/product.schema';
import { WorkerHeartbeatService } from '../src/modules/observability/worker-heartbeat.service';
import { OrdersService } from '../src/modules/orders/orders.service';
import { Order } from '../src/modules/orders/schemas/order.schema';
import { Deposit } from '../src/modules/payments/schemas/deposit.schema';
import { StaffService } from '../src/modules/staff/staff.service';
import { StockService } from '../src/modules/stock/stock.service';
import { UsersService } from '../src/modules/users/users.service';
import { WalletService } from '../src/modules/wallet/wallet.service';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

const REPO_ROOT = path.resolve(__dirname, '../../..');

type InjectResponse = Awaited<ReturnType<NestFastifyApplication['inject']>>;
function cookie(res: InjectResponse): string {
  return res.cookies
    .filter((item) => item.value)
    .map((item) => `${item.name}=${item.value}`)
    .join('; ');
}

describe('Phase 5 Verification Gate (e2e + deployment artifacts)', () => {
  let ctx: TestApiContext;
  let superCookie: string;
  let financeCookie: string;

  beforeAll(async () => {
    ctx = await createTestApiApp();
    const staff = ctx.app.get(StaffService);

    for (const [role, email, password] of [
      [StaffRole.SUPER_ADMIN, 'gate5-super@dsdukan.local', 'Gate5Super123!'],
      [StaffRole.FINANCE, 'gate5-finance@dsdukan.local', 'Gate5Finance123!'],
    ] as const) {
      await staff.create(
        { email, name: role, password, role, customPermissions: [], isActive: true },
        { staffId: 'gate5-seed', staffEmail: 'gate5-seed@dsdukan.local' },
      );
      const login = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email, password },
      });
      expect(login.statusCode).toBe(200);
      if (role === StaffRole.SUPER_ADMIN) superCookie = cookie(login);
      else financeCookie = cookie(login);
    }
  });

  afterAll(async () => ctx?.close());

  it('passes end-to-end Gate 5: checkout unitCostPrice snapshot -> reports & CSV -> RBAC -> health', async () => {
    const categoryModel = ctx.app.get<Model<Category>>(getModelToken(Category.name));
    const productModel = ctx.app.get<Model<Product>>(getModelToken(Product.name));
    const packageModel = ctx.app.get<Model<Package>>(getModelToken(Package.name));
    const orderModel = ctx.app.get<Model<Order>>(getModelToken(Order.name));
    const depositModel = ctx.app.get<Model<Deposit>>(getModelToken(Deposit.name));
    const botModel = ctx.app.get<Model<OrderBot>>(getModelToken(OrderBot.name));
    const crypto = ctx.app.get(AesGcmService);

    await botModel.create({
      name: 'Gate5 Order Bot',
      botTelegramId: '777888999',
      botUsername: 'gate5_order_bot',
      tokenEncrypted: crypto.encrypt('777888999:AAH_GATE5_BOT_TOKEN'),
      webhookSecretEncrypted: crypto.encrypt('gate5-secret'),
      status: OrderBotStatus.ACTIVE,
    });

    const cat = await categoryModel.create({ name: 'Gate5', slug: 'gate5-cat', fallbackEmoji: '🚀' });
    const prod = await productModel.create({
      categoryId: cat._id,
      name: 'Gate5 Stock',
      slug: 'gate5-stock',
      fallbackEmoji: '🔑',
      productType: ProductType.DIGITAL_STOCK,
      fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    });
    const pkg = await packageModel.create({
      productId: prod._id,
      name: 'Gate5 10 USDT Key',
      fallbackEmoji: '🔑',
      price: toDecimal128('10.0000'),
      costPrice: toDecimal128('6.2500'),
      maxQuantity: 5,
    });

    await ctx.app.get(StockService).bulkUpload(
      { packageId: pkg._id.toString(), items: ['GATE5-CODE-A', 'GATE5-CODE-B'] },
      { staffId: 'gate5-seed', staffEmail: 'gate5-seed@dsdukan.local' },
    );

    const { user } = await ctx.app.get(UsersService).registerOrLoad({
      telegramId: '995501',
      username: 'gate5_customer',
    });

    await ctx.app.get(WalletService).adminAdjust(
      {
        userId: user.id,
        direction: 'CREDIT',
        amount: '25.0000',
        note: 'Gate 5 seed funds',
        idempotencyKey: 'gate5-fund-1',
      },
      { staffId: 'gate5-seed', staffEmail: 'gate5-seed@dsdukan.local' },
    );

    await depositModel.create({
      depositCode: 'G5DEP01',
      userId: user.id,
      method: DepositMethod.BEP20_USDT,
      creditedAmount: toDecimal128('25.0000'),
      status: DepositStatus.VERIFIED_CREDITED,
    });

    const checkout = await ctx.app.get(OrdersService).createAutoStockOrder({
      userId: user.id,
      dto: {
        packageId: pkg._id.toString(),
        quantity: 2,
        idempotencyKey: 'gate5-order-1',
        customerInputs: {},
      },
    });
    expect(checkout.order.status).toBe(OrderStatus.COMPLETED);

    // Mutate catalog costPrice after checkout — historical margin MUST use snapshotted 6.2500
    await packageModel.updateOne({ _id: pkg._id }, { $set: { costPrice: toDecimal128('9.9900') } });
    const storedOrder = await orderModel.findById(checkout.order.id).lean();
    expect(storedOrder?.unitCostPrice?.toString()).toBe('6.2500');

    // Publish worker heartbeat and check /api/v1/health
    await ctx.app.get(WorkerHeartbeatService).publishHeartbeat();
    const healthRes = await ctx.app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.json()).toMatchObject({
      status: 'ok',
      mongoReplicaSet: 'rs0',
      redis: 'ok',
      orderBots: { total: 1, active: 1, webhookError: 0 },
      worker: { status: 'ok' },
    });

    // Overview KPIs: revenue 20.0000, COGS 12.5000 (2 * 6.2500), margin 7.5000, deposits 25.0000
    const overviewRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/reports/overview?days=14',
      headers: { cookie: superCookie },
    });
    expect(overviewRes.statusCode).toBe(200);
    expect(overviewRes.json().kpis).toMatchObject({
      netRevenueUsdt: '20.0000',
      estimatedCogsUsdt: '12.5000',
      netMarginUsdt: '7.5000',
      totalDepositsUsdt: '25.0000',
    });

    // FINANCE can export sales_margin CSV but is blocked from audit_logs
    const financeCsv = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/reports/sales_margin/export.csv',
      headers: { cookie: financeCookie },
    });
    expect(financeCsv.statusCode).toBe(200);
    expect(financeCsv.body).toContain('7.5000');

    const financeAudit = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/reports/audit_logs',
      headers: { cookie: financeCookie },
    });
    expect(financeAudit.statusCode).toBe(403);
  });

  it('verifies non-root Dockerfiles, Traefik-only prod compose (zero Caddy), and deployment runbook', () => {
    const dockerignore = fs.readFileSync(path.join(REPO_ROOT, '.dockerignore'), 'utf8');
    const apiDockerfile = fs.readFileSync(path.join(REPO_ROOT, 'apps/api/Dockerfile'), 'utf8');
    const adminDockerfile = fs.readFileSync(path.join(REPO_ROOT, 'apps/admin/Dockerfile'), 'utf8');
    const nextConfig = fs.readFileSync(path.join(REPO_ROOT, 'apps/admin/next.config.ts'), 'utf8');
    const prodCompose = fs.readFileSync(path.join(REPO_ROOT, 'infra/docker-compose.prod.yml'), 'utf8');
    const runbook = fs.readFileSync(path.join(REPO_ROOT, 'docs/DEPLOYMENT.md'), 'utf8');

    expect(dockerignore).toContain('.env');
    expect(apiDockerfile).toContain('USER node');
    expect(apiDockerfile).toContain('dist/main.js');
    expect(adminDockerfile).toContain('USER nextjs');
    expect(adminDockerfile).toContain('.next/standalone');
    expect(nextConfig).toContain("output: 'standalone'");

    expect(prodCompose).toContain('traefik.enable=true');
    expect(prodCompose).toContain('PathPrefix(`/api/v1`) || PathPrefix(`/webhooks`)');
    expect(prodCompose).toContain('dsdukan-api.priority=100');
    expect(prodCompose).toContain('dsdukan-admin.priority=10');
    expect(prodCompose).toContain('http://127.0.0.1:4000/api/v1/health');
    expect(prodCompose).toContain('["node", "dist/worker.js"]');
    expect(prodCompose.toLowerCase()).not.toContain('caddy');

    expect(runbook).toContain('backup-mongo.sh');
    expect(runbook).toContain('restore-mongo.sh');
    expect(runbook).toContain('--confirm-restore');
  });
});
