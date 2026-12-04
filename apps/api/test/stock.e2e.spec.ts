import {
  FulfillmentMode,
  Permission,
  ProductType,
  StaffRole,
  StockItemStatus,
} from '@dsdukan/shared';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdminAuditLog } from '../src/modules/audit/schemas/admin-audit-log.schema';
import { Package } from '../src/modules/catalog/schemas/package.schema';
import { StaffService } from '../src/modules/staff/staff.service';
import { StockItem } from '../src/modules/stock/schemas/stock-item.schema';
import { StockService } from '../src/modules/stock/stock.service';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

type InjectResponse = Awaited<ReturnType<NestFastifyApplication['inject']>>;

function getCookieHeader(res: InjectResponse): string {
  return res.cookies
    .filter((c) => Boolean(c.value))
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

describe('Encrypted Stock Vault & Atomic Claim (e2e)', () => {
  let ctx: TestApiContext;
  let connection: Connection;
  let stockService: StockService;
  let auditModel: Model<AdminAuditLog>;
  let packageModel: Model<Package>;
  let stockItemModel: Model<StockItem>;

  let managerCookie: string;
  let operatorCookie: string;
  let financeCookie: string;
  let uploaderOnlyCookie: string;

  let autoStockProdId: string;
  let autoStockPackageId: string;
  let autoApiProdId: string;
  let autoApiPackageId: string;

  async function runInTx<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
    const session = await connection.startSession();
    try {
      let result!: T;
      await session.withTransaction(async () => {
        result = await fn(session);
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  beforeAll(async () => {
    ctx = await createTestApiApp();
    connection = ctx.app.get<Connection>(getConnectionToken());
    stockService = ctx.app.get(StockService);
    auditModel = ctx.app.get<Model<AdminAuditLog>>(getModelToken(AdminAuditLog.name));
    packageModel = ctx.app.get<Model<Package>>(getModelToken(Package.name));
    stockItemModel = ctx.app.get<Model<StockItem>>(getModelToken(StockItem.name));

    await Promise.all([packageModel.syncIndexes(), stockItemModel.syncIndexes()]);

    const staffService = ctx.app.get(StaffService);
    const actor = { staffId: 'seed', staffEmail: 'seed@dsdukan.local' };

    await staffService.create(
      {
        email: 'stock-mgr@dsdukan.local',
        name: 'Stock Manager',
        password: 'ManagerPassword123!',
        role: StaffRole.MANAGER,
        customPermissions: [],
        isActive: true,
      },
      actor,
    );
    await staffService.create(
      {
        email: 'stock-op@dsdukan.local',
        name: 'Stock Operator',
        password: 'OperatorPassword123!',
        role: StaffRole.OPERATOR,
        customPermissions: [],
        isActive: true,
      },
      actor,
    );
    await staffService.create(
      {
        email: 'stock-fin@dsdukan.local',
        name: 'Stock Finance',
        password: 'FinancePassword123!',
        role: StaffRole.FINANCE,
        customPermissions: [],
        isActive: true,
      },
      actor,
    );
    await staffService.create(
      {
        email: 'stock-uploader@dsdukan.local',
        name: 'Stock Uploader Only',
        password: 'UploaderPassword123!',
        role: StaffRole.OPERATOR,
        customPermissions: [Permission.STOCK_UPLOAD],
        isActive: true,
      },
      actor,
    );

    managerCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'stock-mgr@dsdukan.local', password: 'ManagerPassword123!' },
      }),
    );
    operatorCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'stock-op@dsdukan.local', password: 'OperatorPassword123!' },
      }),
    );
    financeCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'stock-fin@dsdukan.local', password: 'FinancePassword123!' },
      }),
    );
    uploaderOnlyCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'stock-uploader@dsdukan.local', password: 'UploaderPassword123!' },
      }),
    );

    const catRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/categories',
      headers: { cookie: managerCookie },
      payload: { name: 'Gift Cards', slug: 'gift-cards-stock-test', fallbackEmoji: '🎁', sortOrder: 1 },
    });
    expect(catRes.statusCode).toBe(201);
    const categoryId = (catRes.json() as { id: string }).id;

    const autoStockProdRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: { cookie: managerCookie },
      payload: {
        categoryId,
        name: 'Steam Gift Card',
        slug: 'steam-gift-card-test',
        fallbackEmoji: '🎮',
        productType: ProductType.GIFT_CARD,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        inputSchema: [],
      },
    });
    expect(autoStockProdRes.statusCode).toBe(201);
    autoStockProdId = (autoStockProdRes.json() as { id: string }).id;

    const autoStockPkgRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/packages',
      headers: { cookie: managerCookie },
      payload: {
        productId: autoStockProdId,
        name: '$10 USD',
        fallbackEmoji: '💵',
        price: '10.0000',
        costPrice: '9.0000',
        minQuantity: 1,
        maxQuantity: 5,
      },
    });
    expect(autoStockPkgRes.statusCode).toBe(201);
    autoStockPackageId = (autoStockPkgRes.json() as { id: string }).id;

    const autoApiProdRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/products',
      headers: { cookie: managerCookie },
      payload: {
        categoryId,
        name: 'Direct API Topup',
        slug: 'direct-api-topup-test',
        fallbackEmoji: '⚡',
        productType: ProductType.API_TOPUP,
        fulfillmentMode: FulfillmentMode.AUTO_API,
        apiProviderConfig: {
          providerKey: 'smile_one',
          externalProductId: 'mlbb_br',
          supportsNicknameCheck: true,
        },
        inputSchema: [],
      },
    });
    expect(autoApiProdRes.statusCode).toBe(201);
    autoApiProdId = (autoApiProdRes.json() as { id: string }).id;

    const autoApiPkgRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/packages',
      headers: { cookie: managerCookie },
      payload: {
        productId: autoApiProdId,
        name: '86 Diamonds',
        fallbackEmoji: '💎',
        price: '1.5000',
        costPrice: '1.2000',
        apiPackageCode: '86',
        minQuantity: 1,
        maxQuantity: 1,
      },
    });
    expect(autoApiPkgRes.statusCode).toBe(201);
    autoApiPackageId = (autoApiPkgRes.json() as { id: string }).id;
  });

  afterAll(async () => {
    if (ctx) {
      await ctx.close();
    }
  });

  it('rejects preview/upload on non-AUTO_STOCK package (400) and enforces STOCK_UPLOAD RBAC (403)', async () => {
    const opPreviewRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/stock/preview',
      headers: { cookie: operatorCookie },
      payload: { packageId: autoStockPackageId, items: ['CODE-0001'] },
    });
    expect(opPreviewRes.statusCode).toBe(403);

    const previewNonStock = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/stock/preview',
      headers: { cookie: managerCookie },
      payload: { packageId: autoApiPackageId, items: ['CODE-0001'] },
    });
    expect(previewNonStock.statusCode).toBe(400);

    const uploadNonStock = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/stock/upload',
      headers: { cookie: managerCookie },
      payload: { packageId: autoApiPackageId, items: ['CODE-0001'] },
    });
    expect(uploadNonStock.statusCode).toBe(400);
  });

  it('deduplicates via payloadHash, encrypts at rest (v1:...), omits orderId, avoids plaintext in audit logs, and syncs stockCountCached (Review Focus #4)', async () => {
    const previewRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/stock/preview',
      headers: { cookie: uploaderOnlyCookie },
      payload: {
        packageId: autoStockPackageId,
        items: ['CODE-1111', ' CODE-1111 ', 'CODE-2222'],
      },
    });
    expect(previewRes.statusCode).toBe(200);
    const previewBody = previewRes.json() as {
      totalLines: number;
      uniqueValidCount: number;
      duplicateInBatchCount: number;
      alreadyInVaultCount: number;
      duplicatesSample: string[];
    };
    expect(previewBody.totalLines).toBe(3);
    expect(previewBody.uniqueValidCount).toBe(2);
    expect(previewBody.duplicateInBatchCount).toBe(1);
    expect(previewBody.alreadyInVaultCount).toBe(0);
    expect(previewBody.duplicatesSample.length).toBe(1);

    const upload1Res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/stock/upload',
      headers: { cookie: managerCookie },
      payload: {
        packageId: autoStockPackageId,
        items: ['CODE-1111', ' CODE-1111 ', 'CODE-2222'],
      },
    });
    expect([200, 201]).toContain(upload1Res.statusCode);
    expect(upload1Res.json()).toEqual({
      insertedCount: 2,
      skippedDuplicatesCount: 1,
      stockCountCached: 2,
    });

    const upload2Res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/stock/upload',
      headers: { cookie: managerCookie },
      payload: {
        packageId: autoStockPackageId,
        rawText: 'CODE-2222\nCODE-3333\n',
      },
    });
    expect([200, 201]).toContain(upload2Res.statusCode);
    expect(upload2Res.json()).toEqual({
      insertedCount: 1,
      skippedDuplicatesCount: 1,
      stockCountCached: 3,
    });

    const rawItems = await stockItemModel
      .find({ packageId: new Types.ObjectId(autoStockPackageId) })
      .sort({ createdAt: 1, _id: 1 })
      .lean();
    expect(rawItems).toHaveLength(3);

    for (const raw of rawItems) {
      expect(raw.payloadEncrypted.startsWith('v1:')).toBe(true);
      expect(raw.payloadEncrypted).not.toContain('CODE-1111');
      expect(raw.payloadEncrypted).not.toContain('CODE-2222');
      expect(raw.payloadEncrypted).not.toContain('CODE-3333');
      expect(raw.maskedPreview).not.toContain('CODE-1111');
      expect(raw.maskedPreview).not.toContain('CODE-2222');
      expect(raw.maskedPreview).not.toContain('CODE-3333');
      expect('orderId' in raw).toBe(false);
    }

    const pkgDoc = await packageModel.findById(autoStockPackageId).lean();
    expect(pkgDoc?.stockCountCached).toBe(3);

    const auditDocs = await auditModel.find({ module: 'stock' }).lean();
    expect(auditDocs.length).toBeGreaterThanOrEqual(2);
    const serializedAudit = JSON.stringify(auditDocs);
    expect(serializedAudit).not.toContain('CODE-1111');
    expect(serializedAudit).not.toContain('CODE-2222');
    expect(serializedAudit).not.toContain('CODE-3333');
  });

  it('lists maskedPreview only and gates reveal behind STOCK_VIEW_SECRET with audit logging', async () => {
    const listRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/stock?packageId=${autoStockPackageId}`,
      headers: { cookie: managerCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json() as {
      items: Array<{
        id: string;
        maskedPreview: string;
        status: StockItemStatus;
        orderId: string | null;
      }>;
      total: number;
    };
    expect(listBody.total).toBe(3);
    expect(listBody.items).toHaveLength(3);
    const listSerialized = JSON.stringify(listBody);
    expect(listSerialized).not.toContain('CODE-1111');
    expect(listSerialized).not.toContain('CODE-2222');
    expect(listSerialized).not.toContain('CODE-3333');
    expect(listSerialized).not.toContain('payloadEncrypted');

    const targetId = listBody.items[0]!.id;

    const opReveal = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/stock/${targetId}/reveal`,
      headers: { cookie: operatorCookie },
    });
    expect(opReveal.statusCode).toBe(403);

    const finReveal = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/stock/${targetId}/reveal`,
      headers: { cookie: financeCookie },
    });
    expect(finReveal.statusCode).toBe(403);

    const uploaderReveal = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/stock/${targetId}/reveal`,
      headers: { cookie: uploaderOnlyCookie },
    });
    expect(uploaderReveal.statusCode).toBe(403);

    const mgrReveal = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/stock/${targetId}/reveal`,
      headers: { cookie: managerCookie },
    });
    expect(mgrReveal.statusCode).toBe(200);
    const revealJson = mgrReveal.json() as { id: string; plaintext: string };
    expect(revealJson.id).toBe(targetId);
    expect(['CODE-1111', 'CODE-2222', 'CODE-3333']).toContain(revealJson.plaintext);

    const revealAudit = await auditModel
      .findOne({ action: 'STOCK_SECRET_REVEALED', targetId })
      .lean();
    expect(revealAudit).not.toBeNull();
    expect(JSON.stringify(revealAudit)).not.toContain(revealJson.plaintext);

    const byProdRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/stock?productId=${autoStockProdId}`,
      headers: { cookie: managerCookie },
    });
    expect(byProdRes.statusCode).toBe(200);
    expect((byProdRes.json() as { total: number }).total).toBe(3);

    const emptyProdRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/stock?productId=${autoApiProdId}`,
      headers: { cookie: managerCookie },
    });
    expect(emptyProdRes.statusCode).toBe(200);
    expect((emptyProdRes.json() as { total: number; items: unknown[] }).total).toBe(0);
    expect((emptyProdRes.json() as { items: unknown[] }).items).toHaveLength(0);

    const invalidProdRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/stock?productId=not-a-valid-object-id',
      headers: { cookie: managerCookie },
    });
    expect(invalidProdRes.statusCode).toBe(400);
  });

  it('toggles AVAILABLE <-> INVALID with stockCountCached sync and rejects SOLD status edits', async () => {
    const listRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/stock?packageId=${autoStockPackageId}&status=AVAILABLE`,
      headers: { cookie: managerCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const itemId = (listRes.json() as { items: Array<{ id: string }> }).items[0]!.id;

    const invalidateRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/stock/${itemId}/status`,
      headers: { cookie: managerCookie },
      payload: { status: StockItemStatus.INVALID, reason: 'Damaged batch check' },
    });
    expect(invalidateRes.statusCode).toBe(200);
    expect((invalidateRes.json() as { status: StockItemStatus }).status).toBe(
      StockItemStatus.INVALID,
    );
    expect((await packageModel.findById(autoStockPackageId).lean())?.stockCountCached).toBe(2);

    const restoreRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/stock/${itemId}/status`,
      headers: { cookie: managerCookie },
      payload: { status: StockItemStatus.AVAILABLE },
    });
    expect(restoreRes.statusCode).toBe(200);
    expect((restoreRes.json() as { status: StockItemStatus }).status).toBe(
      StockItemStatus.AVAILABLE,
    );
    expect((await packageModel.findById(autoStockPackageId).lean())?.stockCountCached).toBe(3);
  });

  it('claims FIFO atomically inside session, aborts on INSUFFICIENT_STOCK, rejects SOLD edits, and handles refunds', async () => {
    const orderId1 = new Types.ObjectId();
    const claimed = await runInTx((session) =>
      stockService.claimAvailableForOrder(
        { packageId: autoStockPackageId, quantity: 2, orderId: orderId1 },
        session,
      ),
    );
    expect(claimed).toHaveLength(2);
    expect(claimed.map((c) => c.plaintext)).toEqual(['CODE-1111', 'CODE-2222']);
    expect((await packageModel.findById(autoStockPackageId).lean())?.stockCountCached).toBe(1);

    const soldEditRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/stock/${claimed[0]!.id}/status`,
      headers: { cookie: managerCookie },
      payload: { status: StockItemStatus.INVALID },
    });
    expect(soldEditRes.statusCode).toBe(400);

    const orderId2 = new Types.ObjectId();
    await expect(
      runInTx((session) =>
        stockService.claimAvailableForOrder(
          { packageId: autoStockPackageId, quantity: 2, orderId: orderId2 },
          session,
        ),
      ),
    ).rejects.toThrow(ConflictException);

    // Transaction rolled back cleanly: CODE-3333 is still AVAILABLE and count is still 1
    expect((await packageModel.findById(autoStockPackageId).lean())?.stockCountCached).toBe(1);
    const availableCount = await stockItemModel.countDocuments({
      packageId: new Types.ObjectId(autoStockPackageId),
      status: StockItemStatus.AVAILABLE,
    });
    expect(availableCount).toBe(1);

    // Partial refund without restock -> INVALID, keeps orderId
    const invalidRefund = await runInTx((session) =>
      stockService.handleRefundedStockItems(
        {
          orderId: orderId1,
          stockItemIds: [claimed[0]!.id],
          restockItems: false,
        },
        session,
      ),
    );
    expect(invalidRefund).toEqual({
      affectedIds: [claimed[0]!.id],
      refundedQuantity: 1,
      affectedPackageId: autoStockPackageId,
    });
    const invalidatedRaw = await stockItemModel.findById(claimed[0]!.id).lean();
    expect(invalidatedRaw?.status).toBe(StockItemStatus.INVALID);
    expect(invalidatedRaw?.orderId?.toString()).toBe(orderId1.toString());
    expect((await packageModel.findById(autoStockPackageId).lean())?.stockCountCached).toBe(1);

    // Cannot refund already-invalidated item again
    await expect(
      runInTx((session) =>
        stockService.handleRefundedStockItems(
          {
            orderId: orderId1,
            stockItemIds: [claimed[0]!.id],
            restockItems: true,
          },
          session,
        ),
      ),
    ).rejects.toThrow(BadRequestException);

    // Full/remaining refund with restock -> AVAILABLE, unsets orderId & assignedAt
    const restockRefund = await runInTx((session) =>
      stockService.handleRefundedStockItems(
        {
          orderId: orderId1,
          restockItems: true,
        },
        session,
      ),
    );
    expect(restockRefund).toEqual({
      affectedIds: [claimed[1]!.id],
      refundedQuantity: 1,
      affectedPackageId: autoStockPackageId,
    });
    const restockedRaw = await stockItemModel.findById(claimed[1]!.id).lean();
    expect(restockedRaw?.status).toBe(StockItemStatus.AVAILABLE);
    expect('orderId' in (restockedRaw ?? {})).toBe(false);
    expect('assignedAt' in (restockedRaw ?? {})).toBe(false);
    expect((await packageModel.findById(autoStockPackageId).lean())?.stockCountCached).toBe(2);
  });
});
