import { FulfillmentMode, OrderStatus, StaffRole } from '@dsdukan/shared';
import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { toDecimal128 } from '../src/common/db/decimal128.util';
import { pubgCnWebGroup } from '../src/modules/bots/order-bots/groups/pubg-cn-web';
import { ManualFulfillmentService } from '../src/modules/fulfillment/manual-fulfillment.service';
import { CUSTOMER_COPY } from '../src/modules/notifications/customer-copy';
import { stripTgEmojiTags } from '../src/modules/notifications/telegram-html.util';

describe('PUBG CN Web / Razer Custom Copy & Reply-Only Group Flow', () => {
  it('renders custom 5-10 min & Done/Error copy only for pubg-cn-web', () => {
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

    const otherManualHtml = stripTgEmojiTags(
      CUSTOMER_COPY.productDetail({
        emoji: '',
        name: 'PUBG Via Card',
        productSlug: 'pubg-card',
        categorySlug: 'pubg-mobile-top-up',
        parentCategorySlug: 'game-top-up',
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
      }),
    );
    expect(otherManualHtml).toContain('Delivery Time:</b> 5–20 Minutes');
    expect(otherManualHtml).not.toContain('Only Done/Error');
  });

  it('dispatches pubg-cn-web orders with NO buttons and completes on "done" / refunds on "can\'t" reply', async () => {
    expect(pubgCnWebGroup.replyOnlyActions).toBe(true);

    const botId = new Types.ObjectId().toString();
    const groupId = new Types.ObjectId();
    const orderId = new Types.ObjectId();
    const productId = new Types.ObjectId();
    const packageId = new Types.ObjectId();
    const userId = new Types.ObjectId();
    const chatId = '-100555123456';

    const orderDoc = {
      _id: orderId,
      id: orderId.toString(),
      orderCode: 'ORD-CN001',
      userId,
      productId,
      packageId,
      quantity: 1,
      totalAmount: toDecimal128('4.3500'),
      customerInputsPlain: { player_id: '5123456789' },
      fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
      status: OrderStatus.QUEUED_MANUAL,
      assignedGroupId: groupId,
      assignedOrderBotId: new Types.ObjectId(botId),
      groupMessageId: 777,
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
      findOne: vi.fn(() => ({ exec: async () => orderDoc })),
      findOneAndUpdate: vi.fn(() => ({ exec: async () => orderDoc })),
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

    // 2. Casual unrelated reply is ignored
    const ignored = await service.handleGroupOrderReply(
      botId,
      chatId,
      777,
      '99999',
      '@cnworker',
      'checking uid now',
    );
    expect(ignored).toBeNull();

    // 3. Replying "done" completes the order
    const doneRes = await service.handleGroupOrderReply(
      botId,
      chatId,
      777,
      '99999',
      '@cnworker',
      'done',
    );
    expect(doneRes?.ok).toBe(true);
    expect(manualCompleteOrder).toHaveBeenCalledWith(
      orderId.toString(),
      undefined,
      expect.stringContaining('done'),
      expect.objectContaining({ staffId: 'staff-1' }),
    );

    // 4. Replying "can't" cancels and refunds the order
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
      expect.objectContaining({ mode: 'FULL', restockItems: false }),
      expect.objectContaining({ staffId: 'staff-1' }),
    );
  });
});
