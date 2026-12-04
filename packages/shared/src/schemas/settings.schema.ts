import { z } from 'zod';
import { positiveUsdtAmountSchema } from '../usdt';

export const updateSettingsSchema = z.object({
  maintenanceMode: z.boolean().optional(),
  maintenanceMessage: z.string().trim().min(1).max(500).optional(),
  minDepositUsdt: positiveUsdtAmountSchema.optional(),
  binanceNoteGraceMinutes: z.number().int().min(15).max(1440).optional(),
  depositLookbackHours: z.number().int().min(1).max(168).optional(),
  binancePayId: z.string().trim().max(120).optional(),
  bybitUid: z.string().trim().max(120).optional(),
  bep20ReceivingAddress: z
    .string()
    .trim()
    .regex(/^$|^0x[a-fA-F0-9]{40}$/, 'Must be a valid EVM 0x address')
    .optional(),
  manualSlaMinutes: z.number().int().min(5).max(240).optional(),
  customerOtpReminderMinutes: z.number().int().min(1).max(120).optional(),
  customerOtpTimeoutMinutes: z.number().int().min(5).max(240).optional(),
  maxOpenTicketsPerUser: z.number().int().min(1).max(10).optional(),
  staffSupportGroupChatId: z.string().trim().max(64).nullable().optional(),
  opsAlertChatId: z.string().trim().max(64).nullable().optional(),
});

export type UpdateSettingsDto = z.infer<typeof updateSettingsSchema>;
