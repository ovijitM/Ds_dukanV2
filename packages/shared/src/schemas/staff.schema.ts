import { z } from 'zod';
import { Permission, StaffRole } from '../enums';
import { usdtAmountSchema } from '../usdt';

const telegramUserIdSchema = z
  .string()
  .trim()
  .regex(/^\d+$/, 'Telegram user ID must be numeric');

export const createStaffSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().min(2).max(100),
  password: z.string().min(10).max(128),
  role: z.nativeEnum(StaffRole),
  telegramUserId: telegramUserIdSchema.nullable().optional(),
  operatorAutoRefundCap: usdtAmountSchema.nullable().optional(),
  customPermissions: z.array(z.nativeEnum(Permission)).optional().default([]),
  isActive: z.boolean().optional().default(true),
});

export const updateStaffSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  password: z.string().min(10).max(128).optional(),
  role: z.nativeEnum(StaffRole).optional(),
  telegramUserId: telegramUserIdSchema.nullable().optional(),
  operatorAutoRefundCap: usdtAmountSchema.nullable().optional(),
  customPermissions: z.array(z.nativeEnum(Permission)).optional(),
  isActive: z.boolean().optional(),
});

export type CreateStaffDto = z.infer<typeof createStaffSchema>;
export type UpdateStaffDto = z.infer<typeof updateStaffSchema>;
