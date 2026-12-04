import { z } from 'zod';
import { UserStatus } from '../enums';

export const updateUserStatusSchema = z
  .object({
    status: z.nativeEnum(UserStatus),
    restrictionReason: z.string().trim().max(500).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (
      (data.status === UserStatus.RESTRICTED || data.status === UserStatus.BLOCKED) &&
      (!data.restrictionReason || data.restrictionReason.trim().length < 3)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['restrictionReason'],
        message: 'restrictionReason must be at least 3 characters when status is RESTRICTED or BLOCKED',
      });
    }
  });

export type UpdateUserStatusDto = z.infer<typeof updateUserStatusSchema>;
