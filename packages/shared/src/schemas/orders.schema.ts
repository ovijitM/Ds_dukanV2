import { z } from 'zod';

const objectIdRegex = /^[a-fA-F0-9]{24}$/;

export const createOrderCheckoutSchema = z.object({
  packageId: z.string().regex(objectIdRegex, 'Invalid packageId'),
  quantity: z.number().int().min(1).max(100),
  idempotencyKey: z.string().trim().min(8).max(128),
  customerInputs: z.record(z.string(), z.string()).default({}),
});

export const refundOrderSchema = z
  .object({
    mode: z.enum(['FULL', 'PARTIAL_ITEMS']),
    stockItemIds: z.array(z.string().regex(objectIdRegex, 'Invalid stockItemId')).optional(),
    restockItems: z.boolean().default(false),
    reason: z.string().trim().min(3).max(500),
  })
  .superRefine((data, ctx) => {
    if (data.mode === 'PARTIAL_ITEMS' && (!data.stockItemIds || data.stockItemIds.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['stockItemIds'],
        message: 'stockItemIds must contain at least one item when mode is PARTIAL_ITEMS',
      });
    }
  });

export const rejectOrderNoRefundSchema = z.object({
  reason: z.string().trim().min(5).max(500),
});

export type CreateOrderCheckoutDto = z.infer<typeof createOrderCheckoutSchema>;
export type RefundOrderDto = z.infer<typeof refundOrderSchema>;
export type RejectOrderNoRefundDto = z.infer<typeof rejectOrderNoRefundSchema>;
