import { FulfillmentMode, OrderBotStatus, OrderStatus, ProductType, StaffRole } from '@dsdukan/shared';
import { getModelToken } from '@nestjs/mongoose';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Model, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AesGcmService } from '../src/common/crypto/aes-gcm.service';
import { AdminAuditLog } from '../src/modules/audit/schemas/admin-audit-log.schema';
import { FulfillmentGroupsService } from '../src/modules/bots/order-bots/fulfillment-groups.service';
import { FulfillmentGroup } from '../src/modules/bots/order-bots/schemas/fulfillment-group.schema';
import { ORDER_BOT_TELEGRAM_CLIENT } from '../src/modules/bots/order-bots/order-bot.types';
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

  it('deletes an Order Bot only when no group or open order uses it', async () => {
    const telegram = ctx.app.get(ORDER_BOT_TELEGRAM_CLIENT);
    const deleteWebhook = vi.spyOn(telegram, 'deleteWebhook').mockResolvedValue(undefined);
    const bot = await botModel.create({
      name: 'Old Bot',
      botTelegramId: '444555666',
      botUsername: 'old_order_bot',
      tokenEncrypted: ctx.app.get(AesGcmService).encrypt('444555666:token'),
      webhookSecretEncrypted: 'unused',
      status: OrderBotStatus.ACTIVE,
    });
    const group = await groupModel.create({
      name: 'Old Desk',
      orderBotId: bot._id,
      telegramChatId: '-100100000009',
      isActive: true,
    });
    const orders = productModel.db.collection('orders');
    const { insertedId } = await orders.insertOne({
      orderCode: 'ORD-DELBOT',
      idempotencyKey: 'ORD-DELBOT',
      assignedOrderBotId: bot._id,
      status: OrderStatus.IN_PROGRESS_MANUAL,
    });
    const remove = (cookie?: string) =>
      ctx.app.inject({
        method: 'DELETE',
        url: `/api/v1/order-bots/${bot.id}`,
        ...(cookie ? { headers: { cookie } } : {}),
      });

    expect((await remove()).statusCode).toBe(401);
    const byGroup = await remove(adminCookie);
    expect(byGroup.statusCode).toBe(409);
    expect(byGroup.json().message).toContain('Old Desk');

    await groupModel.updateOne({ _id: group._id }, { orderBotId: null, isActive: false });
    const byOrder = await remove(adminCookie);
    expect(byOrder.statusCode).toBe(409);
    expect(byOrder.json().message).toContain('1 open order');
    expect(deleteWebhook).not.toHaveBeenCalled();

    await orders.updateOne({ _id: insertedId }, { $set: { status: OrderStatus.COMPLETED } });
    expect((await remove(adminCookie)).statusCode).toBe(200);
    expect(deleteWebhook).toHaveBeenCalledWith('444555666:token');
    expect(await botModel.findById(bot._id)).toBeNull();
    expect(await auditModel.findOne({ action: 'ORDER_BOT_DELETED', targetId: bot.id })).toBeTruthy();
    expect((await remove(adminCookie)).statusCode).toBe(404);
  });

  it('removes the retired Mobile Legends group on load defaults, but not while it is in use', async () => {
    const cat = await categoryModel.create({
      name: 'Mobile Legends',
      slug: 'mobile-legends',
      fallbackEmoji: '⚔️',
      sortOrder: 3,
      isActive: true,
    });
    const group = await groupModel.create({
      name: 'MLBB Desk',
      presetKey: 'mobile-legends',
      orderBotId: new Types.ObjectId(),
      telegramChatId: '-100100000003',
      messageThreadId: null,
      assignedCategoryIds: [cat._id],
      isActive: true,
    });
    await categoryModel.updateOne({ _id: cat._id }, { defaultFulfillmentGroupId: group._id });
    const product = await productModel.create({
      categoryId: cat._id,
      name: 'MLBB Test',
      slug: 'mlbb-retire-test',
      fallbackEmoji: '⚔️',
      productType: ProductType.API_TOPUP,
      fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
      fulfillmentGroupId: group._id,
      isActive: true,
    });
    const actor = { staffId: 'seed', staffEmail: 'seed@dsdukan.local' };

    // Kept while an active manual product exists
    let result = await groupsService.seedDefaultGroups(actor);
    expect(result.removed).toEqual([]);
    expect(result.kept).toEqual([{ name: 'MLBB Desk', reason: '1 active manual product(s)' }]);

    // Kept while an order is open
    await productModel.updateOne({ _id: product._id }, { fulfillmentMode: FulfillmentMode.AUTO_API });
    const orders = productModel.db.collection('orders');
    const { insertedId } = await orders.insertOne({
      orderCode: 'ORD-RETIRE',
      idempotencyKey: 'ORD-RETIRE',
      assignedGroupId: group._id,
      status: OrderStatus.QUEUED_MANUAL,
    });
    result = await groupsService.seedDefaultGroups(actor);
    expect(result.removed).toEqual([]);
    expect(result.kept).toEqual([{ name: 'MLBB Desk', reason: '1 open order(s)' }]);

    // Archived once the order is closed: unlisted and unlinked, but still named in order history
    await orders.updateOne({ _id: insertedId }, { $set: { status: OrderStatus.COMPLETED } });
    result = await groupsService.seedDefaultGroups(actor);
    expect(result.removed).toEqual(['MLBB Desk']);
    expect(result.kept).toEqual([]);
    expect((await groupsService.listGroups()).some((g) => g.id === group.id)).toBe(false);
    expect((await groupsService.getGroupById(group.id)).name).toBe('MLBB Desk');
    expect((await groupModel.findById(group._id).lean())?.orderBotId).toBeNull();
    expect((await categoryModel.findById(cat._id).lean())?.defaultFulfillmentGroupId).toBeNull();
    expect((await productModel.findById(product._id).lean())?.fulfillmentGroupId).toBeNull();

    // Loading defaults again neither recreates nor re-archives it
    result = await groupsService.seedDefaultGroups(actor);
    expect(result.removed).toEqual([]);
    expect(await groupModel.countDocuments({ presetKey: 'mobile-legends' })).toBe(0);
  });
});
