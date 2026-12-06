import { describe, expect, it } from 'vitest';
import {
  createFulfillmentGroupSchema,
  createOrderBotSchema,
  createSupportTicketSchema,
  forceReassignOrderSchema,
  manualCompleteOrderSchema,
  OrderBotStatus,
  replySupportTicketSchema,
  rotateOrderBotTokenSchema,
  TicketStatus,
  TicketTopic,
  updateOrderBotSchema,
  updateSupportTicketSchema,
} from '../src';

const VALID_OID = '507f1f77bcf86cd799439011';
const VALID_TOKEN = '123456789:AAH_valid_bot_token_1234567890';

describe('Phase 4 fulfillment, order bots, and support Zod schemas', () => {
  it('validates Order Bot create, update, and token rotation DTOs', () => {
    expect(createOrderBotSchema.parse({ name: 'PUBG Bot', token: VALID_TOKEN })).toEqual({
      name: 'PUBG Bot',
      token: VALID_TOKEN,
    });
    expect(() => createOrderBotSchema.parse({ name: 'Bad', token: 'not-a-token' })).toThrow();
    expect(() => updateOrderBotSchema.parse({})).toThrow();
    expect(
      updateOrderBotSchema.parse({ status: OrderBotStatus.INACTIVE, isWebhookEnabled: false }),
    ).toEqual({ status: OrderBotStatus.INACTIVE, isWebhookEnabled: false });
    expect(rotateOrderBotTokenSchema.parse({ token: VALID_TOKEN }).token).toBe(VALID_TOKEN);
  });

  it('validates Fulfillment Group creation and manual order action DTOs', () => {
    const group = createFulfillmentGroupSchema.parse({
      name: 'PUBG Manual Desk',
      orderBotId: VALID_OID,
      telegramChatId: '-1001234567890',
      messageThreadId: 42,
      assignedCategoryIds: [VALID_OID],
    });
    expect(group.isActive).toBe(true);
    expect(group.messageThreadId).toBe(42);
    expect(() =>
      createFulfillmentGroupSchema.parse({
        name: 'Invalid Chat',
        orderBotId: VALID_OID,
        telegramChatId: 'abc',
      }),
    ).toThrow();

    expect(
      forceReassignOrderSchema.parse({ targetStaffId: VALID_OID, reason: 'Operator offline' }),
    ).toEqual({ targetStaffId: VALID_OID, reason: 'Operator offline' });
    expect(() =>
      forceReassignOrderSchema.parse({ targetStaffId: VALID_OID, reason: 'no' }),
    ).toThrow();

    expect(
      manualCompleteOrderSchema.parse({ deliveredNote: 'UC sent', note: 'Verified topup' }),
    ).toEqual({ deliveredNote: 'UC sent', note: 'Verified topup' });
  });

  it('validates Support Ticket create, reply, and update DTOs', () => {
    const created = createSupportTicketSchema.parse({
      topic: TicketTopic.ORDER,
      relatedOrderId: VALID_OID,
      message: 'Need help with order',
      attachments: [
        {
          telegramFileId: 'AgACAgIAAxkBAAIB',
          mimeType: 'image/jpeg',
          fileName: 'receipt.jpg',
          mediaType: 'PHOTO',
        },
      ],
    });
    expect(created.attachments).toHaveLength(1);

    expect(() => replySupportTicketSchema.parse({ text: '   ', attachments: [] })).toThrow();
    expect(
      replySupportTicketSchema.parse({
        text: '',
        attachments: [
          {
            telegramFileId: 'BQACAgIAAxkBAAIC',
            mimeType: 'application/pdf',
            fileName: 'proof.pdf',
            mediaType: 'DOCUMENT',
          },
        ],
      }).attachments,
    ).toHaveLength(1);

    expect(() => updateSupportTicketSchema.parse({})).toThrow();
    expect(
      updateSupportTicketSchema.parse({ status: TicketStatus.RESOLVED, assignedStaffId: null }),
    ).toEqual({ status: TicketStatus.RESOLVED, assignedStaffId: null });
  });
});
