import { z } from 'zod';
import { DepositMethod, DepositStatus, FulfillmentMode, OrderStatus, WalletTxType } from '../enums';
import { objectIdRegex } from './fulfillment.schema';

export const REPORT_TYPES = [
  'orders',
  'sales_margin',
  'deposits',
  'wallet_transactions',
  'product_performance',
  'fulfillment_sla',
  'audit_logs',
] as const;

export type ReportType = (typeof REPORT_TYPES)[number];
export const reportTypeSchema = z.enum(REPORT_TYPES);

const isoDateTimeSchema = z.string().datetime({ offset: true });

export const reportQuerySchema = z
  .object({
    from: isoDateTimeSchema.optional(),
    to: isoDateTimeSchema.optional(),
    status: z.nativeEnum(OrderStatus).optional(),
    fulfillmentMode: z.nativeEnum(FulfillmentMode).optional(),
    method: z.nativeEnum(DepositMethod).optional(),
    depositStatus: z.nativeEnum(DepositStatus).optional(),
    txType: z.nativeEnum(WalletTxType).optional(),
    assignedOrderBotId: z.string().regex(objectIdRegex, 'Invalid order bot id').optional(),
    module: z.string().trim().min(1).max(80).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .refine((query) => !query.from || !query.to || Date.parse(query.from) <= Date.parse(query.to), {
    message: '`from` must be at or before `to`',
    path: ['to'],
  });

export type ReportQueryDto = z.infer<typeof reportQuerySchema>;

export const OVERVIEW_RANGES = ['today', '7d', '14d', '30d', 'all'] as const;
export type OverviewRange = (typeof OVERVIEW_RANGES)[number];
export const overviewRangeSchema = z.enum(OVERVIEW_RANGES);

export const overviewMetricsQuerySchema = z.object({
  days: z.coerce
    .number()
    .int()
    .refine((value) => value === 7 || value === 14 || value === 30)
    .optional(),
  range: overviewRangeSchema.optional(),
  lowStockThreshold: z.coerce.number().int().min(1).max(100).default(5),
});

export type OverviewMetricsQueryDto = z.infer<typeof overviewMetricsQuerySchema>;
