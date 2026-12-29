import { FulfillmentMode, OrderStatus, StaffRole } from '@dsdukan/shared';
import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { toDecimal128 } from '../src/common/db/decimal128.util';
import { PUBG_MOBILE_PRODUCTS } from '../src/modules/catalog/seeds/game-top-up/pubg-mobile.seed';
import { pubgCnWebGroup } from '../src/modules/bots/order-bots/groups/pubg-cn-web';
import { ManualFulfillmentService } from '../src/modules/fulfillment/manual-fulfillment.service';
import { CUSTOMER_COPY } from '../src/modules/notifications/customer-copy';
import { stripTgEmojiTags } from '../src/modules/notifications/telegram-html.util';

describe('PUBG CN Web / Razer Custom Copy & Reply-Only Group Flow', () => {
  it('asks only for UID (no QQ/WeChat), hides Order From on group card, and renders custom 5-10 min copy', () => {
    const cnSeed = PUBG_MOBILE_PRODUCTS.find((p) => p.slug === 'pubg-cn-web');
    expect(cnSeed?.inputSchema).toHaveLength(1);
    expect(cnSeed?.inputSchema?.[0]?.label).not.toMatch(/QQ|WeChat/i);

    const card = pubgCnWebGroup.renderCard(
      {
        orderCode: 'ORD-CN001',
        quantity: 1,
        status: OrderStatus.QUEUED_MANUAL,
        customerInputsPlain: { player_uid: '929939292' },
      } as never,
      {
        groupName: 'PUBG CN Web / Razer',
        productName: 'PUBG CN Web / Razer',
        productSlug: 'pubg-cn-web',
        packageName: '660 UC CN Web',
        gameLabel: 'PUBG MOBILE',
        customerLabel: '@Dsdukan',
        regionLabel: 'CN',
      },
    );
    expect(card).toContain('ORD-CN001');
    expect(card).toContain('929939292');
    expect(card).not.toContain('Order From');
    expect(card).not.toContain('@Dsdukan');

    const cnHtml = stripTgEmojiTags(
      CUSTOMER_COPY.productDetail({
        emoji: '',
        name: 'PUBG CN Web / Razer',
        productSlug: 'pubg-cn-web',
        categorySlug: 'pubg-mobile-top-up',
        parentCategorySlug: 'game-top-up',
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
      }),
    );
    expect(cnHtml).toContain('Delivery Time:</b> 5–10 Minutes');
    expect(cnHtml).toContain('Only Done/Error');
  });

  it('dispatches with NO buttons, claims on "1" (direct or reply), completes on "+10"/"done", and refunds on "can\'t"', async () => {
    expect(pubgCnWebGroup.replyOnlyActions).toBe(true);

    const botId = new Types.ObjectId().toString();
    const groupId = new Types.ObjectId();
    const orderId = new Types.ObjectId();
    const productId = new Types.ObjectId();
    const packageId = new Types.ObjectId();
    const userId = new Types.ObjectId();
    const chatId = '-100555123456';

    const orderDoc: Record<string, unknown> = {
      _id: orderId,
      id: orderId.toString(),
      orderCode: 'ORD-CN001',
      userId,
      productId,
      packageId,
      quantity: 1,
      totalAmount: toDecimal128('4.3500'),
      customerInputsPlain: { player_uid: '5123456789' },
      fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
      status: OrderStatus.QUEUED_MANUAL,
      assignedGroupId: groupId,
      assignedOrderBotId: new Types.ObjectId(botId),
      groupMessageId: 777,
      claimedByOperatorTelegramId: null,
      claimedByStaffId: null,
      claimedByActorLabel: null,
      claimedAt: null,
      statusTimeline: [],
      save: vi.fn(async () => undefined),
    };

    const sendMessage = vi.fn(async () => ({ message_id: 777 }));
    const manualCompleteOrder = vi.fn(async () => ({}));
    const refundOrder = vi.fn(async () => ({}));

    const orderModel = {
      db: {
        model: (name: string) => ({
          findById: () => ({
            select: () => ({
              lean: () => ({
                exec: async () => {
                  if (name === 'Product') {
                    return { name: 'PUBG CN Web / Razer', slug: 'pubg-cn-web', categoryId: null };
                  }
                  if (name === 'Package') {
                    return { name: '325 UC CN Web' };
                  }
                  return null;
                },
              }),
            }),
          }),
        }),
      },
      findById: vi.fn(() => ({ exec: async () => orderDoc })),
      findOne: vi.fn(() => ({
        sort: () => ({ exec: async () => orderDoc }),
        exec: async () => orderDoc,
      })),
      findOneAndUpdate: vi.fn((_filter: unknown, update: { $set?: Record<string, unknown> }) => {
        if (update?.$set) Object.assign(orderDoc, update.$set);
        return { exec: async () => orderDoc };
      }),
      updateOne: vi.fn(() => ({ exec: async () => ({ modifiedCount: 1 }) })),
    };

    const userModel = {
      findById: vi.fn(() => ({
        select: () => ({
          lean: () => ({
            exec: async () => ({ username: 'buyer1', firstName: 'Buyer', telegramId: '1001' }),
          }),
        }),
      })),
    };

    const service = new ManualFulfillmentService(
      orderModel as never,
      userModel as never,
      { getRuntimeBot: () => ({ bot: { api: { sendMessage } } }) } as never,
      {
        getGroupById: async () => ({
          id: groupId.toString(),
          name: 'PUBG CN Web / Razer',
          telegramChatId: chatId,
          messageThreadId: null,
        }),
        findActiveGroupByBotAndChatId: async () => ({
          id: groupId.toString(),
          name: 'PUBG CN Web / Razer',
          telegramChatId: chatId,
        }),
      } as never,
      { manualCompleteOrder, refundOrder } as never,
      {
        findActiveByTelegramUserId: async () => ({
          id: 'staff-1',
          email: 'op@dsdukan.local',
          name: 'CN Staff',
          role: StaffRole.SUPER_ADMIN,
        }),
        findById: async () => ({
          id: 'staff-1',
          operatorAutoRefundCap: null,
        }),
      } as never,
      {} as never,
      { enqueueBotMessage: vi.fn(async () => undefined) } as never,
      {} as never,
      { record: vi.fn(async () => undefined) } as never,
      {} as never,
      {} as never,
    );

    // 1. Dispatch sends text ONLY with no reply_markup
    await service.dispatchManualOrder(orderId.toString());
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const sendOpts = (sendMessage.mock.calls as unknown[][])[0]?.[2] as Record<string, unknown>;
    expect(sendOpts.reply_markup).toBeUndefined();

    // 2. Direct message "1" claims the latest unclaimed order
    const claimRes = await service.handleGroupOrderReply(
      botId,
      chatId,
      null,
      '99999',
      '@cnworker',
      '1',
    );
    expect(claimRes?.ok).toBe(true);
    expect(orderDoc.status).toBe(OrderStatus.IN_PROGRESS_MANUAL);
    expect(orderDoc.claimedByOperatorTelegramId).toBe('99999');

    // 3. Casual message is ignored
    const ignored = await service.handleGroupOrderReply(
      botId,
      chatId,
      null,
      '99999',
      '@cnworker',
      'checking uid now',
    );
    expect(ignored).toBeNull();

    // 4. Direct/reply "+10" completes the order
    const plusRes = await service.handleGroupOrderReply(
      botId,
      chatId,
      null,
      '99999',
      '@cnworker',
      '+10',
    );
    expect(plusRes?.ok).toBe(true);
    expect(manualCompleteOrder).toHaveBeenCalledWith(
      orderId.toString(),
      undefined,
      expect.stringContaining('+10'),
      expect.objectContaining({ staffId: 'staff-1' }),
    );

    // 5. Replying "can't" cancels and refunds the order
    const cantRes = await service.handleGroupOrderReply(
      botId,
      chatId,
      777,
      '99999',
      '@cnworker',
      "can't",
    );
    expect(cantRes?.ok).toBe(true);
    expect(refundOrder).toHaveBeenCalledWith(
      orderId.toString(),
      expect.objectContaining({
        mode: 'FULL',
        restockItems: false,
        reason: 'Order cancelled (account error)',
      }),
      expect.objectContaining({ staffId: 'staff-1' }),
    );
  });
});
