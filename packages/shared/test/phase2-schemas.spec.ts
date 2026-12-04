import { describe, expect, it } from 'vitest';
import {
  StockItemStatus,
  UserStatus,
  adminWalletAdjustmentSchema,
  bulkUploadStockSchema,
  createOrderCheckoutSchema,
  refundOrderSchema,
  rejectOrderNoRefundSchema,
  updateStockStatusSchema,
  updateUserStatusSchema,
} from '../src';

const VALID_ID = '507f1f77bcf86cd799439011';

describe('Phase 2 shared schemas', () => {
  it('requires non-empty restrictionReason when status is RESTRICTED or BLOCKED', () => {
    expect(updateUserStatusSchema.safeParse({ status: UserStatus.ACTIVE }).success).toBe(true);
    expect(updateUserStatusSchema.safeParse({ status: UserStatus.RESTRICTED }).success).toBe(false);
    expect(
      updateUserStatusSchema.safeParse({
        status: UserStatus.RESTRICTED,
        restrictionReason: '  ab  ',
      }).success,
    ).toBe(false);
    expect(
      updateUserStatusSchema.safeParse({
        status: UserStatus.BLOCKED,
        restrictionReason: 'Chargeback abuse',
      }).success,
    ).toBe(true);
  });

  it('validates admin wallet adjustments, stock bulk upload/status, checkout, refund, and reject schemas', () => {
    expect(
      adminWalletAdjustmentSchema.safeParse({
        userId: VALID_ID,
        direction: 'CREDIT',
        amount: '15.5000',
        note: 'Test balance deposit',
        idempotencyKey: 'adm-adj-000001',
      }).success,
    ).toBe(true);
    expect(
      adminWalletAdjustmentSchema.safeParse({
        userId: VALID_ID,
        direction: 'DEBIT',
        amount: '0.0000',
        note: 'Zero disallowed',
        idempotencyKey: 'adm-adj-000002',
      }).success,
    ).toBe(false);
    expect(bulkUploadStockSchema.safeParse({ packageId: VALID_ID }).success).toBe(false);
    expect(
      bulkUploadStockSchema.safeParse({ packageId: VALID_ID, rawText: '  \n  ', items: ['  '] })
        .success,
    ).toBe(false);
    expect(
      bulkUploadStockSchema.safeParse({ packageId: VALID_ID, rawText: 'CODE-1\nCODE-2' }).success,
    ).toBe(true);
    expect(
      bulkUploadStockSchema.safeParse({ packageId: VALID_ID, items: ['CODE-1'] }).success,
    ).toBe(true);
    expect(
      updateStockStatusSchema.safeParse({ status: StockItemStatus.SOLD }).success,
    ).toBe(false);
    expect(
      updateStockStatusSchema.safeParse({
        status: StockItemStatus.INVALID,
        reason: 'Expired voucher',
      }).success,
    ).toBe(true);
    expect(
      createOrderCheckoutSchema.safeParse({
        packageId: VALID_ID,
        quantity: 2,
        idempotencyKey: 'ord-key-123456',
      }).success,
    ).toBe(true);
    expect(
      refundOrderSchema.safeParse({ mode: 'PARTIAL_ITEMS', reason: 'Missing stock' }).success,
    ).toBe(false);
    const partial = refundOrderSchema.parse({
      mode: 'PARTIAL_ITEMS',
      stockItemIds: [VALID_ID],
      reason: 'Used code reported invalid',
    });
    expect(partial.restockItems).toBe(false);
    expect(rejectOrderNoRefundSchema.safeParse({ reason: 'ok' }).success).toBe(false);
    expect(
      rejectOrderNoRefundSchema.safeParse({ reason: 'Invalid player ID provided' }).success,
    ).toBe(true);
  });
});
