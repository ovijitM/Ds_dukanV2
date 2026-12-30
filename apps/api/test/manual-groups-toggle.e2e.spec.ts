import { FulfillmentMode, OrderBotStatus, ProductType, StaffRole } from '@dsdukan/shared';
import { getModelToken } from '@nestjs/mongoose';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Model, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdminAuditLog } from '../src/modules/audit/schemas/admin-audit-log.schema';
import { FulfillmentGroupsService } from '../src/modules/bots/order-bots/fulfillment-groups.service';
import { FulfillmentGroup } from '../src/modules/bots/order-bots/schemas/fulfillment-group.schema';
import { OrderBot } from '../src/modules/bots/order-bots/schemas/order-bot.schema';
import { Category } from '../src/modules/catalog/schemas/category.schema';
import { Product } from '../src/modules/catalog/schemas/product.schema';
import { StaffService } from '../src/modules/staff/staff.service';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

type InjectResponse = Awaited<ReturnType<NestFastifyApplication['inject']>>;

function getCookieHeader(res: InjectResponse): string {
  return res.cookies
    .filter((c) => Boolean(c.value))
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

describe('Manual Fulfillment Groups Global & Individual ON/OFF System (e2e)', () => {
  let ctx: TestApiContext;
  let adminCookie: string;
  let groupsService: FulfillmentGroupsService;
  let botModel: Model<OrderBot>;
  let groupModel: Model<FulfillmentGroup>;
  let categoryModel: Model<Category>;
  let productModel: Model<Product>;
  let auditModel: Model<AdminAuditLog>;

  beforeAll(async () => {
    ctx = await createTestApiApp();
    groupsService = ctx.app.get(FulfillmentGroupsService);
    botModel = ctx.app.get<Model<OrderBot>>(getModelToken(OrderBot.name));
    groupModel = ctx.app.get<Model<FulfillmentGroup>>(getModelToken(FulfillmentGroup.name));
    categoryModel = ctx.app.get<Model<Category>>(getModelToken(Category.name));
    productModel = ctx.app.get<Model<Product>>(getModelToken(Product.name));
    auditModel = ctx.app.get<Model<AdminAuditLog>>(getModelToken(AdminAuditLog.name));

    const staffService = ctx.app.get(StaffService);
    await staffService.create(
      {
        email: 'admin-toggle@dsdukan.local',
        name: 'Toggle Admin',
        password: 'AdminPassword123!',
        role: StaffRole.SUPER_ADMIN,
        customPermissions: [],
        isActive: true,
      },
      { staffId: 'seed', staffEmail: 'seed@dsdukan.local' },
    );

    adminCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'admin-toggle@dsdukan.local', password: 'AdminPassword123!' },
      }),
    );
  });

  afterAll(async () => {
    if (ctx) await ctx.close();
  });

  it('supports global ON/OFF master switch and individual group ON/OFF without falling back to another group', async () => {
    const bot = await botModel.create({
      name: 'Manual Bot',
      botTelegramId: '111222333',
      botUsername: 'manual_toggle_bot',
      tokenEncrypted: 'encrypted:token',
      webhookSecretEncrypted: 'encrypted:secret',
      isWebhookEnabled: false,
      status: OrderBotStatus.ACTIVE,
    });

    const catA = await categoryModel.create({
      name: 'Game A',
      slug: 'game-a',
      fallbackEmoji: '🎮',
      sortOrder: 1,
      isActive: true,
    });
    const catB = await categoryModel.create({
      name: 'Game B',
      slug: 'game-b',
      fallbackEmoji: '🎯',
      sortOrder: 2,
      isActive: true,
    });

    const groupA = await groupModel.create({
      name: 'Desk A',
      orderBotId: bot._id,
      telegramChatId: '-100100000001',
      messageThreadId: null,
      assignedCategoryIds: [catA._id],
      isActive: true,
    });
    const groupB = await groupModel.create({
      name: 'Desk B',
      orderBotId: bot._id,
      telegramChatId: '-100100000002',
      messageThreadId: null,
      assignedCategoryIds: [catB._id],
      isActive: true,
    });

    const prodA = await productModel.create({
      categoryId: catA._id,
      name: 'Manual Product A',
      slug: 'manual-product-a',
      description: 'Manual A',
      fallbackEmoji: '🎮',
      productType: ProductType.MANUAL_DIRECT,
      fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
      fulfillmentGroupId: groupA._id,
      isActive: true,
    });
    const prodB = await productModel.create({
      categoryId: catB._id,
      name: 'Manual Product B',
      slug: 'manual-product-b',
      description: 'Manual B',
      fallbackEmoji: '🎯',
      productType: ProductType.MANUAL_DIRECT,
      fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
      fulfillmentGroupId: groupB._id,
      isActive: true,
    });
    const autoProd = await productModel.create({
      categoryId: catA._id,
      name: 'Auto Stock Card',
      slug: 'auto-stock-card',
      description: 'Auto',
      fallbackEmoji: '⚡',
      productType: ProductType.GIFT_CARD,
      fulfillmentMode: FulfillmentMode.AUTO_STOCK,
      fulfillmentGroupId: null,
      isActive: true,
    });

    // 1. Initially all online
    const listInit = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/fulfillment-groups',
      headers: { cookie: adminCookie },
    });
    expect(listInit.statusCode).toBe(200);
    expect(listInit.json().manualFulfillmentEnabled).toBe(true);
    expect(await groupsService.checkManualProductAvailability(prodA.id)).toEqual({
      available: true,
    });
    expect(await groupsService.checkManualProductAvailability(prodB.id)).toEqual({
      available: true,
    });

    // 2. Turn OFF individual Group A only -> Product A offline (does NOT route to Desk B!), Product B still online
    const toggleARes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/fulfillment-groups/${groupA.id}`,
      headers: { cookie: adminCookie },
      payload: { isActive: false },
    });
    expect(toggleARes.statusCode).toBe(200);
    expect(toggleARes.json().isActive).toBe(false);

    const availA = await groupsService.checkManualProductAvailability(prodA.id);
    expect(availA.available).toBe(false);
    if (!availA.available) {
      expect(availA.reason).toContain('Desk A is currently offline');
    }
    expect(await groupsService.checkManualProductAvailability(prodB.id)).toEqual({
      available: true,
    });
    expect(await groupsService.checkManualProductAvailability(autoProd.id)).toEqual({
      available: true,
    });

    // 3. Turn Group A back ON -> both online again
    const enableARes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/fulfillment-groups/${groupA.id}`,
      headers: { cookie: adminCookie },
      payload: { isActive: true },
    });
    expect(enableARes.statusCode).toBe(200);
    expect(enableARes.json().isActive).toBe(true);
    expect(await groupsService.checkManualProductAvailability(prodA.id)).toEqual({
      available: true,
    });

    // 4. Turn ALL manual groups OFF via Master Switch with custom offline message
    const masterOffRes = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/v1/fulfillment-groups/manual-status',
      headers: { cookie: adminCookie },
      payload: {
        enabled: false,
        offlineMessage: 'Admin sleeping — manual desk returns at 9 AM!',
      },
    });
    expect(masterOffRes.statusCode).toBe(200);
    expect(masterOffRes.json()).toEqual({
      manualFulfillmentEnabled: false,
      manualFulfillmentOfflineMessage: 'Admin sleeping — manual desk returns at 9 AM!',
    });

    const availAOff = await groupsService.checkManualProductAvailability(prodA.id);
    const availBOff = await groupsService.checkManualProductAvailability(prodB.id);
    expect(availAOff).toEqual({
      available: false,
      reason: 'Admin sleeping — manual desk returns at 9 AM!',
    });
    expect(availBOff).toEqual({
      available: false,
      reason: 'Admin sleeping — manual desk returns at 9 AM!',
    });
    // Auto-stock product stays available 24/7
    expect(await groupsService.checkManualProductAvailability(autoProd.id)).toEqual({
      available: true,
    });

    const auditEntry = await auditModel
      .findOne({ action: 'MANUAL_FULFILLMENT_TOGGLED', module: 'fulfillment_groups' })
      .lean();
    expect(auditEntry).toBeTruthy();

    // 5. Turn ALL manual groups back ON -> both resume without losing individual settings
    const masterOnRes = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/v1/fulfillment-groups/manual-status',
      headers: { cookie: adminCookie },
      payload: { enabled: true },
    });
    expect(masterOnRes.statusCode).toBe(200);
    expect(masterOnRes.json().manualFulfillmentEnabled).toBe(true);
    expect(await groupsService.checkManualProductAvailability(prodA.id)).toEqual({
      available: true,
    });
    expect(await groupsService.checkManualProductAvailability(prodB.id)).toEqual({
      available: true,
    });

    // 6. Bulk toggle active: turn OFF only selected Group A, then bulk turn ON both
    const bulkOffRes = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/v1/fulfillment-groups/bulk-active',
      headers: { cookie: adminCookie },
      payload: { groupIds: [groupA.id], isActive: false },
    });
    expect(bulkOffRes.statusCode).toBe(200);
    expect(bulkOffRes.json()).toMatchObject({
      updatedCount: 1,
      skippedCount: 0,
      isActive: false,
    });
    expect((await groupsService.checkManualProductAvailability(prodA.id)).available).toBe(false);
    expect((await groupsService.checkManualProductAvailability(prodB.id)).available).toBe(true);

    const bulkOnRes = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/v1/fulfillment-groups/bulk-active',
      headers: { cookie: adminCookie },
      payload: { groupIds: [groupA.id, groupB.id], isActive: true },
    });
    expect(bulkOnRes.statusCode).toBe(200);
    expect(bulkOnRes.json()).toMatchObject({
      updatedCount: 2,
      skippedCount: 0,
      isActive: true,
    });
    expect((await groupsService.checkManualProductAvailability(prodA.id)).available).toBe(true);
    expect((await groupsService.checkManualProductAvailability(prodB.id)).available).toBe(true);
    expect(new Types.ObjectId(prodA.id)).toBeTruthy();
  });
});
