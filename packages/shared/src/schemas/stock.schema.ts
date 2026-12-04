import { z } from 'zod';
import { StockItemStatus } from '../enums';

const objectIdRegex = /^[a-fA-F0-9]{24}$/;

export const bulkUploadStockSchema = z
  .object({
    packageId: z.string().regex(objectIdRegex, 'Invalid packageId'),
    rawText: z.string().max(200_000).optional(),
    items: z.array(z.string()).max(2000).optional(),
  })
  .superRefine((data, ctx) => {
    const hasRawLines =
      typeof data.rawText === 'string' &&
      data.rawText.split(/\r?\n/).some((line) => line.trim().length > 0);
    const hasItems =
      Array.isArray(data.items) && data.items.some((item) => item.trim().length > 0);

    if (!hasRawLines && !hasItems) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rawText'],
        message: 'At least one non-empty stock line or item is required',
      });
    }
  });

export const updateStockStatusSchema = z.object({
  status: z.enum([StockItemStatus.AVAILABLE, StockItemStatus.INVALID]),
  reason: z.string().trim().min(1).max(300).optional(),
});

export type BulkUploadStockDto = z.infer<typeof bulkUploadStockSchema>;
export type UpdateStockStatusDto = z.infer<typeof updateStockStatusSchema>;
