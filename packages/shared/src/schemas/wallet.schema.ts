import { z } from 'zod';
import { positiveUsdtAmountSchema } from '../usdt';

const objectIdRegex = /^[a-fA-F0-9]{24}$/;

export const adminWalletAdjustmentSchema = z.object({
  userId: z.string().regex(objectIdRegex, 'Invalid userId'),
  direction: z.enum(['CREDIT', 'DEBIT']),
  amount: positiveUsdtAmountSchema,
  note: z.string().trim().min(3).max(500),
  idempotencyKey: z.string().trim().min(8).max(128),
});

export type AdminWalletAdjustmentDto = z.infer<typeof adminWalletAdjustmentSchema>;
