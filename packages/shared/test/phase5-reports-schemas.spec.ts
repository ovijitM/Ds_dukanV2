import { describe, expect, it } from 'vitest';
import {
  REPORT_TYPES,
  overviewMetricsQuerySchema,
  reportQuerySchema,
  reportTypeSchema,
} from '../src';

describe('Phase 5 reports Zod schemas', () => {
  it('validates all 7 canonical report types and date-range query filters', () => {
    expect(REPORT_TYPES).toEqual([
      'orders',
      'sales_margin',
      'deposits',
      'wallet_transactions',
      'product_performance',
      'fulfillment_sla',
      'audit_logs',
    ]);
    for (const type of REPORT_TYPES) {
      expect(reportTypeSchema.parse(type)).toBe(type);
    }
    expect(() => reportTypeSchema.parse('unknown_report')).toThrow();

    const parsed = reportQuerySchema.parse({
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-05T23:59:59.999Z',
      page: '2',
      limit: '50',
    });
    expect(parsed.page).toBe(2);
    expect(parsed.limit).toBe(50);
    expect(() =>
      reportQuerySchema.parse({
        from: '2026-12-06T00:00:00.000Z',
        to: '2026-12-01T00:00:00.000Z',
      }),
    ).toThrow();
  });

  it('validates overview chart window days (7, 14, 30)', () => {
    // No default here: the API falls back to `range`, then to 14 days
    expect(overviewMetricsQuerySchema.parse({}).days).toBeUndefined();
    expect(overviewMetricsQuerySchema.parse({ days: '14' }).days).toBe(14);
    expect(overviewMetricsQuerySchema.parse({ days: '30' }).days).toBe(30);
    expect(() => overviewMetricsQuerySchema.parse({ days: '90' })).toThrow();
  });
});
