import {
  DepositMethod,
  DepositStatus,
  FulfillmentMode,
  OrderStatus,
  ProductType,
  StaffRole,
  WalletReferenceType,
  WalletTxType,
} from '@dsdukan/shared';
import { getModelToken } from '@nestjs/mongoose';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Model, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdminAuditLog } from '../src/modules/audit/schemas/admin-audit-log.schema';
import { toDecimal128 } from '../src/common/db/decimal128.util';
import { Category } from '../src/modules/catalog/schemas/category.schema';
import { Package } from '../src/modules/catalog/schemas/package.schema';
import { Product } from '../src/modules/catalog/schemas/product.schema';
import { Order } from '../src/modules/orders/schemas/order.schema';
import { Deposit } from '../src/modules/payments/schemas/deposit.schema';
import { StaffService } from '../src/modules/staff/staff.service';
import { UsersService } from '../src/modules/users/users.service';
import { WalletTransaction } from '../src/modules/wallet/schemas/wallet-transaction.schema';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

type InjectResponse = Awaited<ReturnType<NestFastifyApplication['inject']>>;
function cookie(res: InjectResponse): string {
  return res.cookies.filter((item) => item.value).map((item) => `${item.name}=${item.value}`).join('; ');
}

describe('Phase 5 Reports API (e2e)', () => {
  let ctx: TestApiContext;
  let users: UsersService;
  let orderModel: Model<Order>;
  let packageModel: Model<Package>;
  let productModel: Model<Product>;
  let categoryModel: Model<Category>;
  let depositModel: Model<Deposit>;
  let walletTxModel: Model<WalletTransaction>;
  let auditModel: Model<AdminAuditLog>;
  const cookies = new Map<StaffRole, string>();

  beforeAll(async () => {
    ctx = await createTestApiApp();
    users = ctx.app.get(UsersService);
    orderModel = ctx.app.get<Model<Order>>(getModelToken(Order.name));
    packageModel = ctx.app.get<Model<Package>>(getModelToken(Package.name));
    productModel = ctx.app.get<Model<Product>>(getModelToken(Product.name));
    categoryModel = ctx.app.get<Model<Category>>(getModelToken(Category.name));
    depositModel = ctx.app.get<Model<Deposit>>(getModelToken(Deposit.name));
    walletTxModel = ctx.app.get<Model<WalletTransaction>>(getModelToken(WalletTransaction.name));
    auditModel = ctx.app.get<Model<AdminAuditLog>>(getModelToken(AdminAuditLog.name));

    const staff = ctx.app.get(StaffService);
    const actors = [
      [StaffRole.SUPER_ADMIN, 'rpt-super', 'Report Super', 'SuperPassword123!'],
      [StaffRole.MANAGER, 'rpt-manager', 'Report Manager', 'ManagerPassword123!'],
      [StaffRole.FINANCE, 'rpt-finance', 'Report Finance', 'FinancePassword123!'],
      [StaffRole.OPERATOR, 'rpt-operator', 'Report Operator', 'OperatorPassword123!'],
      [StaffRole.SUPPORT, 'rpt-support', 'Report Support', 'SupportPassword123!'],
    ] as const;
    for (const [role, prefix, name, password] of actors) {
      const email = `${prefix}@dsdukan.local`;
      await staff.create({ email, name, password, role, customPermissions: [], isActive: true }, {
        staffId: 'phase5-seed', staffEmail: 'phase5-seed@dsdukan.local',
      });
      const response = await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password } });
      expect(response.statusCode).toBe(200);
      cookies.set(role, cookie(response));
    }

    const { user } = await users.registerOrLoad({ telegramId: '990501', username: "=CMD|' /C calc'!A0" });
    const category = await categoryModel.create({ name: 'Reports', slug: 'reports-phase5', fallbackEmoji: '📊' });
    const product = await productModel.create({
      categoryId: category._id,
      name: 'Report Product', slug: 'report-product-phase5', fallbackEmoji: '📦',
      productType: ProductType.DIGITAL_STOCK, fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    });
    const pkg = await packageModel.create({
      productId: product._id, name: 'Report Package', fallbackEmoji: '📦',
      price: toDecimal128('2.5000'), costPrice: toDecimal128('1.0000'),
    });
    const orderId = new Types.ObjectId();
    await orderModel.create({
      _id: orderId, orderCode: 'RPT-000001', idempotencyKey: 'rpt-order-1', userId: user.id,
      productId: product._id, packageId: pkg._id, quantity: 2,
      unitPrice: toDecimal128('2.5000'), unitCostPrice: toDecimal128('1.0000'),
      totalAmount: toDecimal128('5.0000'), refundedAmount: toDecimal128('0.2500'), refundedQuantity: 1,
      fulfillmentMode: FulfillmentMode.AUTO_STOCK, status: OrderStatus.COMPLETED,
    });
    await depositModel.create({
      depositCode: 'RPTDEP1', userId: user.id, method: DepositMethod.BINANCE_PAY_RO,
      creditedAmount: toDecimal128('4.7500'), status: DepositStatus.VERIFIED_CREDITED,
    });
    await walletTxModel.create({
      txCode: 'RPTTX0001', userId: user.id, type: WalletTxType.REFERRAL_CLAWBACK,
      amount: toDecimal128('-0.0500'), balanceBefore: toDecimal128('1.0000'), balanceAfter: toDecimal128('0.9500'),
      referenceType: WalletReferenceType.REFERRAL, referenceId: 'rpt-order-1',
      idempotencyKey: 'rpt-tx-1', note: '+SUM(A1:A2)',
    });
    await auditModel.create({
      staffId: 'rpt-seed', staffEmail: 'rpt-seed@dsdukan.local', action: 'SEED', module: 'reports',
      afterSnapshot: { note: '+SUM(A1:A2)' },
    });
  });

  afterAll(async () => ctx?.close());

  it('serves all report types with exact margin math and formula-safe CSV exports', async () => {
    const rootCookie = cookies.get(StaffRole.SUPER_ADMIN)!;
    for (const type of ['orders', 'sales_margin', 'deposits', 'wallet_transactions', 'product_performance', 'fulfillment_sla', 'audit_logs']) {
      const response = await ctx.app.inject({ method: 'GET', url: `/api/v1/reports/${type}`, headers: { cookie: rootCookie } });
      expect(response.statusCode, `${type} report`).toBe(200);
    }

    const margin = await ctx.app.inject({ method: 'GET', url: '/api/v1/reports/sales_margin', headers: { cookie: rootCookie } });
    const marginBody = margin.json() as { summary: { grossRevenueUsdt: string; refundedUsdt: string; netRevenueUsdt: string; estimatedCogsUsdt: string; netMarginUsdt: string } };
    expect(marginBody.summary).toMatchObject({
      grossRevenueUsdt: '5.0000', refundedUsdt: '0.2500', netRevenueUsdt: '4.7500',
      estimatedCogsUsdt: '1.0000', netMarginUsdt: '3.7500',
    });

    await packageModel.updateMany({}, { $set: { costPrice: toDecimal128('99.0000') } });
    const marginAfterCostEdit = await ctx.app.inject({ method: 'GET', url: '/api/v1/reports/sales_margin', headers: { cookie: rootCookie } });
    expect((marginAfterCostEdit.json() as typeof marginBody).summary.estimatedCogsUsdt).toBe('1.0000');

    const overview = await ctx.app.inject({ method: 'GET', url: '/api/v1/reports/overview?days=7', headers: { cookie: rootCookie } });
    expect(overview.statusCode).toBe(200);
    const overviewBody = overview.json() as {
      days: number;
      includeFinancials: boolean;
      kpis: { netMarginUsdt: string; trueNetProfitUsdt: string; totalDepositsUsdt: string };
      dailySeries: unknown[];
      depositMethods: Array<{ method: string; amountUsdt: string }>;
      stockHealth: { totalAutoStockPackages: number; outOfStockCount: number };
    };
    expect(overviewBody.days).toBe(7);
    expect(overviewBody.includeFinancials).toBe(true);
    expect(overviewBody.dailySeries).toHaveLength(7);
    expect(overviewBody.kpis.netMarginUsdt).toBe('3.7500');
    expect(overviewBody.kpis.trueNetProfitUsdt).toBe('3.7500');
    expect(overviewBody.kpis.totalDepositsUsdt).toBe('4.7500');
    expect(overviewBody.depositMethods.find((m) => m.method === DepositMethod.BINANCE_PAY_RO)?.amountUsdt).toBe('4.7500');
    expect(overviewBody.stockHealth.totalAutoStockPackages).toBe(1);
    expect(overviewBody.stockHealth.outOfStockCount).toBe(1);

    const csv = await ctx.app.inject({ method: 'GET', url: '/api/v1/reports/orders/export.csv', headers: { cookie: rootCookie } });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body).toContain("'=CMD|' /C calc'!A0");
    expect(csv.body).toContain('5.0000');
    expect(await auditModel.countDocuments({ action: 'REPORT_EXPORTED', module: 'reports' })).toBeGreaterThan(0);
  });

  it('enforces report RBAC and restricts audit reports to AUDIT_VIEW', async () => {
    for (const role of [StaffRole.OPERATOR, StaffRole.SUPPORT]) {
      const staffCookie = cookies.get(role)!;
      const opOverview = await ctx.app.inject({ method: 'GET', url: '/api/v1/reports/overview', headers: { cookie: staffCookie } });
      expect(opOverview.statusCode).toBe(200);
      expect((opOverview.json() as { includeFinancials: boolean; kpis: { trueNetProfitUsdt: string } }).includeFinancials).toBe(false);
      expect((opOverview.json() as { kpis: { trueNetProfitUsdt: string } }).kpis.trueNetProfitUsdt).toBe('0.0000');
      expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/reports/orders', headers: { cookie: staffCookie } })).statusCode).toBe(403);
      expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/reports/orders/export.csv', headers: { cookie: staffCookie } })).statusCode).toBe(403);
    }
    for (const role of [StaffRole.FINANCE, StaffRole.MANAGER]) {
      const staffCookie = cookies.get(role)!;
      for (const type of ['orders', 'sales_margin', 'deposits', 'wallet_transactions', 'product_performance', 'fulfillment_sla']) {
        expect((await ctx.app.inject({ method: 'GET', url: `/api/v1/reports/${type}`, headers: { cookie: staffCookie } })).statusCode).toBe(200);
      }
      expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/reports/audit_logs', headers: { cookie: staffCookie } })).statusCode).toBe(403);
      expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/reports/audit_logs/export.csv', headers: { cookie: staffCookie } })).statusCode).toBe(403);
    }
  });
});
