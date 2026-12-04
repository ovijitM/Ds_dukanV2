import { z } from 'zod';
import { FulfillmentMode, InputFieldType, ProductType } from '../enums';
import { positiveUsdtAmountSchema, usdtAmountSchema } from '../usdt';

const slugRegex = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const objectIdRegex = /^[a-fA-F0-9]{24}$/;

export const inputSchemaFieldSchema = z
  .object({
    key: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_]*$/, 'Key must be lowercase snake_case'),
    label: z.string().trim().min(1).max(80),
    type: z.nativeEnum(InputFieldType),
    required: z.boolean().default(true),
    validationRegex: z.string().trim().min(1).max(256).optional(),
    placeholder: z.string().trim().max(120).optional(),
    options: z.array(z.string().trim().min(1).max(80)).optional(),
    isSensitive: z.boolean().default(false),
    stepOrder: z.number().int().min(1).max(50),
  })
  .superRefine((field, ctx) => {
    if (field.validationRegex) {
      try {
        new RegExp(field.validationRegex);
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['validationRegex'],
          message: 'Invalid regular expression syntax',
        });
      }
    }
    if (field.type === InputFieldType.SELECT && (!field.options || field.options.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['options'],
        message: 'SELECT fields require at least one option',
      });
    }
  });

export const createCategorySchema = z.object({
  parentId: z.string().regex(objectIdRegex, 'Invalid parentId').nullable().optional(),
  name: z.string().trim().min(1).max(100),
  slug: z.string().trim().regex(slugRegex, 'Slug must be kebab-case'),
  customEmojiId: z.string().trim().min(1).max(64).nullable().optional(),
  fallbackEmoji: z.string().trim().min(1).max(16),
  sortOrder: z.number().int().min(0).default(0),
  defaultFulfillmentGroupId: z.string().regex(objectIdRegex).nullable().optional(),
  isActive: z.boolean().default(true),
});

export const updateCategorySchema = createCategorySchema.partial();

const apiProviderConfigSchema = z
  .object({
    providerKey: z.string().trim().min(1).max(64),
    externalProductId: z.string().trim().min(1).max(128),
    region: z.string().trim().max(64).optional(),
    supportsNicknameCheck: z.boolean().default(false),
  })
  .nullable()
  .optional();

function validateUniqueInputSchemaKeys(
  inputSchema: Array<{ key: string }> | undefined,
  ctx: z.RefinementCtx,
): void {
  if (!inputSchema) return;
  const seen = new Set<string>();
  for (let i = 0; i < inputSchema.length; i += 1) {
    const k = inputSchema[i].key;
    if (seen.has(k)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['inputSchema', i, 'key'],
        message: `Duplicate inputSchema key "${k}"`,
      });
    }
    seen.add(k);
  }
}

export const createProductSchema = z
  .object({
    categoryId: z.string().regex(objectIdRegex, 'Invalid categoryId'),
    name: z.string().trim().min(1).max(120),
    slug: z.string().trim().regex(slugRegex, 'Slug must be kebab-case'),
    customEmojiId: z.string().trim().min(1).max(64).nullable().optional(),
    fallbackEmoji: z.string().trim().min(1).max(16),
    description: z.string().trim().max(1000).default(''),
    productType: z.nativeEnum(ProductType),
    fulfillmentMode: z.nativeEnum(FulfillmentMode),
    fulfillmentGroupId: z.string().regex(objectIdRegex).nullable().optional(),
    apiProviderConfig: apiProviderConfigSchema,
    inputSchema: z.array(inputSchemaFieldSchema).default([]),
    referralCommissionEnabled: z.boolean().default(true),
    autoRefundOnApiReject: z.boolean().default(true),
    isActive: z.boolean().default(true),
    sortOrder: z.number().int().min(0).default(0),
  })
  .superRefine((data, ctx) => validateUniqueInputSchemaKeys(data.inputSchema, ctx));

export const updateProductSchema = z
  .object({
    categoryId: z.string().regex(objectIdRegex, 'Invalid categoryId').optional(),
    name: z.string().trim().min(1).max(120).optional(),
    slug: z.string().trim().regex(slugRegex, 'Slug must be kebab-case').optional(),
    customEmojiId: z.string().trim().min(1).max(64).nullable().optional(),
    fallbackEmoji: z.string().trim().min(1).max(16).optional(),
    description: z.string().trim().max(1000).optional(),
    productType: z.nativeEnum(ProductType).optional(),
    fulfillmentMode: z.nativeEnum(FulfillmentMode).optional(),
    fulfillmentGroupId: z.string().regex(objectIdRegex).nullable().optional(),
    apiProviderConfig: apiProviderConfigSchema,
    inputSchema: z.array(inputSchemaFieldSchema).optional(),
    referralCommissionEnabled: z.boolean().optional(),
    autoRefundOnApiReject: z.boolean().optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).optional(),
  })
  .superRefine((data, ctx) => validateUniqueInputSchemaKeys(data.inputSchema, ctx));

export const createPackageSchema = z
  .object({
    productId: z.string().regex(objectIdRegex, 'Invalid productId'),
    name: z.string().trim().min(1).max(120),
    customEmojiId: z.string().trim().min(1).max(64).nullable().optional(),
    fallbackEmoji: z.string().trim().min(1).max(16),
    price: positiveUsdtAmountSchema,
    costPrice: usdtAmountSchema,
    apiPackageCode: z.string().trim().max(128).nullable().optional(),
    regionLabel: z.string().trim().max(64).nullable().optional(),
    minQuantity: z.number().int().min(1).default(1),
    maxQuantity: z.number().int().min(1).max(100).default(1),
    isActive: z.boolean().default(true),
    sortOrder: z.number().int().min(0).default(0),
  })
  .superRefine((data, ctx) => {
    if (data.minQuantity > data.maxQuantity) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['minQuantity'],
        message: 'minQuantity cannot exceed maxQuantity',
      });
    }
  });

export const updatePackageSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    customEmojiId: z.string().trim().min(1).max(64).nullable().optional(),
    fallbackEmoji: z.string().trim().min(1).max(16).optional(),
    price: positiveUsdtAmountSchema.optional(),
    costPrice: usdtAmountSchema.optional(),
    apiPackageCode: z.string().trim().max(128).nullable().optional(),
    regionLabel: z.string().trim().max(64).nullable().optional(),
    minQuantity: z.number().int().min(1).optional(),
    maxQuantity: z.number().int().min(1).max(100).optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.minQuantity !== undefined &&
      data.maxQuantity !== undefined &&
      data.minQuantity > data.maxQuantity
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['minQuantity'],
        message: 'minQuantity cannot exceed maxQuantity',
      });
    }
  });

export type InputSchemaFieldDto = z.infer<typeof inputSchemaFieldSchema>;
export type CreateCategoryDto = z.infer<typeof createCategorySchema>;
export type UpdateCategoryDto = z.infer<typeof updateCategorySchema>;
export type CreateProductDto = z.infer<typeof createProductSchema>;
export type UpdateProductDto = z.infer<typeof updateProductSchema>;
export type CreatePackageDto = z.infer<typeof createPackageSchema>;
export type UpdatePackageDto = z.infer<typeof updatePackageSchema>;
