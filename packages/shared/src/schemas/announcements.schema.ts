import { z } from 'zod';
import {
  AnnouncementAudience,
  AnnouncementButtonType,
  AnnouncementStatus,
} from '../enums';

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const TELEGRAM_ID_REGEX = /^\d{5,20}$/;

function isValidBannerImage(val: string): boolean {
  const trimmed = val.trim();
  if (!trimmed) return true;
  if (/^https:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }
  // Allow Telegram file_id (alphanumeric + _ + -, length 16..200)
  return /^[A-Za-z0-9_-]{16,200}$/.test(trimmed);
}

const announcementContentShape = {
  title: z.string().trim().min(2, 'Title is required').max(120),
  messageHtml: z.string().trim().min(1, 'Message is required').max(4096),
  bannerImageUrl: z
    .string()
    .trim()
    .max(2048)
    .refine(isValidBannerImage, 'Must be a valid HTTPS image URL or Telegram file_id')
    .nullable()
    .optional(),
  buttonType: z.nativeEnum(AnnouncementButtonType).default(AnnouncementButtonType.NONE),
  buttonText: z.string().trim().max(64).nullable().optional(),
  buttonProductId: z
    .string()
    .trim()
    .regex(OBJECT_ID_REGEX, 'Invalid product ID')
    .nullable()
    .optional(),
  buttonUrl: z
    .string()
    .trim()
    .url('Must be a valid URL')
    .refine((u) => /^https?:\/\//i.test(u), 'URL must start with http:// or https://')
    .nullable()
    .optional(),
};

function refineAnnouncementContent(
  data: {
    messageHtml: string;
    bannerImageUrl?: string | null;
    buttonType: AnnouncementButtonType;
    buttonText?: string | null;
    buttonProductId?: string | null;
    buttonUrl?: string | null;
  },
  ctx: z.RefinementCtx,
): void {
  const hasBanner = Boolean(data.bannerImageUrl?.trim());
  if (hasBanner && data.messageHtml.length > 1024) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['messageHtml'],
      message: 'Telegram photo captions cannot exceed 1,024 characters',
    });
  }

  if (data.buttonType !== AnnouncementButtonType.NONE && !data.buttonText?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['buttonText'],
      message: 'Button label is required when a button is enabled',
    });
  }

  if (data.buttonType === AnnouncementButtonType.PRODUCT && !data.buttonProductId?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['buttonProductId'],
      message: 'Select a product for the product button',
    });
  }

  if (data.buttonType === AnnouncementButtonType.URL && !data.buttonUrl?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['buttonUrl'],
      message: 'Button URL is required',
    });
  }
}

const customTelegramIdsField = z
  .array(z.string().trim().regex(TELEGRAM_ID_REGEX, 'Invalid Telegram user ID'))
  .max(500)
  .optional()
  .default([]);

export const estimateAudienceSchema = z
  .object({
    audience: z.nativeEnum(AnnouncementAudience),
    customTelegramIds: customTelegramIdsField,
  })
  .superRefine((data, ctx) => {
    if (
      data.audience === AnnouncementAudience.CUSTOM_TELEGRAM_IDS &&
      data.customTelegramIds.length === 0
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['customTelegramIds'],
        message: 'Provide at least one Telegram user ID',
      });
    }
  });

export const createAnnouncementSchema = z
  .object({
    ...announcementContentShape,
    audience: z.nativeEnum(AnnouncementAudience),
    customTelegramIds: customTelegramIdsField,
  })
  .superRefine((data, ctx) => {
    refineAnnouncementContent(data, ctx);
    if (
      data.audience === AnnouncementAudience.CUSTOM_TELEGRAM_IDS &&
      data.customTelegramIds.length === 0
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['customTelegramIds'],
        message: 'Provide at least one Telegram user ID',
      });
    }
  });

export const testAnnouncementSchema = z
  .object({
    ...announcementContentShape,
    targetTelegramId: z
      .string()
      .trim()
      .regex(TELEGRAM_ID_REGEX, 'Enter a valid numeric Telegram ID'),
  })
  .superRefine((data, ctx) => {
    refineAnnouncementContent(data, ctx);
  });

export const listAnnouncementsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.nativeEnum(AnnouncementStatus).optional(),
});

export type EstimateAudienceDto = z.infer<typeof estimateAudienceSchema>;
export type CreateAnnouncementDto = z.infer<typeof createAnnouncementSchema>;
export type TestAnnouncementDto = z.infer<typeof testAnnouncementSchema>;
export type ListAnnouncementsQueryDto = z.infer<typeof listAnnouncementsQuerySchema>;
