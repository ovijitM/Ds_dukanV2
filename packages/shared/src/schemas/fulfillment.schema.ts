import { z } from 'zod';
import { OrderBotStatus, TicketStatus, TicketTopic } from '../enums';

export const objectIdRegex = /^[a-fA-F0-9]{24}$/;

const objectIdSchema = z.string().regex(objectIdRegex, 'Invalid object id');
const trimmedString = (min: number, max: number) => z.string().trim().min(min).max(max);

export const telegramBotTokenSchema = z
  .string()
  .trim()
  .regex(/^\d{6,15}:[A-Za-z0-9_-]{20,}$/, 'Invalid Telegram bot token');

export const telegramChatIdSchema = z
  .string()
  .trim()
  .regex(/^-?\d{5,20}$/, 'Invalid Telegram chat id');

export const createOrderBotSchema = z.object({
  name: z.string().trim().max(80).optional(),
  token: telegramBotTokenSchema,
});
export type CreateOrderBotDto = z.infer<typeof createOrderBotSchema>;

export const updateOrderBotSchema = z
  .object({
    name: trimmedString(1, 80).optional(),
    status: z.enum([OrderBotStatus.ACTIVE, OrderBotStatus.INACTIVE]).optional(),
    isWebhookEnabled: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'At least one field is required');
export type UpdateOrderBotDto = z.infer<typeof updateOrderBotSchema>;

export const rotateOrderBotTokenSchema = z.object({ token: telegramBotTokenSchema });
export type RotateOrderBotTokenDto = z.infer<typeof rotateOrderBotTokenSchema>;

export const createFulfillmentGroupSchema = z.object({
  name: trimmedString(1, 100),
  orderBotId: objectIdSchema,
  telegramChatId: telegramChatIdSchema,
  messageThreadId: z.number().int().min(1).nullable().optional(),
  assignedCategoryIds: z.array(objectIdSchema).default([]),
  assignedProductIds: z.array(objectIdSchema).default([]),
  isActive: z.boolean().default(true),
});
export type CreateFulfillmentGroupDto = z.infer<typeof createFulfillmentGroupSchema>;

export const updateFulfillmentGroupSchema = createFulfillmentGroupSchema.partial().extend({
  orderBotId: objectIdSchema.nullable().optional(),
});
export type UpdateFulfillmentGroupDto = z.infer<typeof updateFulfillmentGroupSchema>;

export const toggleManualFulfillmentSchema = z.object({
  enabled: z.boolean(),
  offlineMessage: z.string().trim().min(1).max(500).optional(),
});
export type ToggleManualFulfillmentDto = z.infer<typeof toggleManualFulfillmentSchema>;

export const bulkToggleFulfillmentGroupsSchema = z.object({
  groupIds: z.array(objectIdSchema).min(1).max(100),
  isActive: z.boolean(),
});
export type BulkToggleFulfillmentGroupsDto = z.infer<typeof bulkToggleFulfillmentGroupsSchema>;

export const forceReassignOrderSchema = z.object({
  targetStaffId: objectIdSchema,
  reason: trimmedString(3, 500),
});
export type ForceReassignOrderDto = z.infer<typeof forceReassignOrderSchema>;

export const manualCompleteOrderSchema = z.object({
  deliveredNote: z.string().trim().max(1000).optional(),
  note: trimmedString(3, 500),
});
export type ManualCompleteOrderDto = z.infer<typeof manualCompleteOrderSchema>;

export const ticketAttachmentSchema = z.object({
  telegramFileId: trimmedString(5, 256),
  mimeType: trimmedString(3, 120),
  fileName: trimmedString(1, 200),
  mediaType: z.enum(['PHOTO', 'DOCUMENT']),
});
export type TicketAttachmentMediaType = z.infer<typeof ticketAttachmentSchema>['mediaType'];
export type TicketAttachmentDto = z.infer<typeof ticketAttachmentSchema>;

export const createSupportTicketSchema = z.object({
  topic: z.nativeEnum(TicketTopic),
  relatedOrderId: objectIdSchema.nullable().optional(),
  relatedDepositId: objectIdSchema.nullable().optional(),
  message: trimmedString(1, 2000),
  attachments: z.array(ticketAttachmentSchema).max(5).default([]),
});
export type CreateSupportTicketDto = z.infer<typeof createSupportTicketSchema>;

export const replySupportTicketSchema = z
  .object({
    text: z.string().trim().max(2000).default(''),
    attachments: z.array(ticketAttachmentSchema).max(5).default([]),
  })
  .refine((value) => value.text.length > 0 || value.attachments.length > 0, {
    message: 'A reply must include text or an attachment',
  });
export type ReplySupportTicketDto = z.infer<typeof replySupportTicketSchema>;

export const updateSupportTicketSchema = z
  .object({
    status: z.nativeEnum(TicketStatus).optional(),
    assignedStaffId: objectIdSchema.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'At least one field is required');
export type UpdateSupportTicketDto = z.infer<typeof updateSupportTicketSchema>;
