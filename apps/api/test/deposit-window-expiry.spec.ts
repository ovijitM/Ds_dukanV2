import { DepositMethod, DepositStatus, UserStatus } from '@dsdukan/shared';
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { DEPOSIT_WINDOW_MS, PaymentsService } from '../src/modules/payments/payments.service';

function createPaymentsHarness(storedDocs: Array<Record<string, unknown>> = []) {
  const userId = '65f000000000000000000010';
  const userDoc = {
    _id: { toString: () => userId },
    id: userId,
    telegramId: '998877',
    username: 'buyer1',
    status: UserStatus.ACTIVE,
  };

  const createdDocs: Array<Record<string, unknown>> = [];
  const updateManyCalls: Array<{ filter: unknown; update: unknown }> = [];
  const updateOneCalls: Array<{ filter: unknown; update: unknown }> = [];

  const depositModel = {
    create: vi.fn(async (rows: Array<Record<string, unknown>>) => {
      const row = {
        _id: { toString: () => `65f0000000000000000000${createdDocs.length + 20}` },
        ...rows[0],
      };
      createdDocs.push(row);
      return [row];
    }),
    findById: vi.fn((id: string) => ({
      exec: vi.fn(async () => storedDocs.find((d) => String(d._id) === id) ?? null),
    })),
    findOne: vi.fn(() => ({ exec: vi.fn(async () => null) })),
    updateMany: vi.fn((filter: unknown, update: unknown) => {
      updateManyCalls.push({ filter, update });
      return { exec: vi.fn(async () => ({ modifiedCount: 2 })) };
    }),
    updateOne: vi.fn((filter: unknown, update: unknown) => {
      updateOneCalls.push({ filter, update });
      return { exec: vi.fn(async () => ({ modifiedCount: 1 })) };
    }),
  };

  const userModel = {
    findById: vi.fn(() => ({ exec: vi.fn(async () => userDoc) })),
  };

  const settingsService = {
    getFreshSettings: vi.fn(async () => ({
      maintenanceMode: false,
      maintenanceMessage: '',
      binancePayId: '12345678',
      binanceNoteGraceMinutes: 120,
      bybitUid: '87654321',
      bep20ReceivingAddress: '0x47cb67f0e4bc779cdd6c7f809a83d720429838b9',
      minDepositUsdt: '1.0000',
      depositLookbackHours: 24,
    })),
  };

  const service = new PaymentsService(
    depositModel as never,
    userModel as never,
    {} as never,
    {} as never,
    settingsService as never,
    {} as never,
    {} as never,
  );

  return { service, userId, createdDocs, updateManyCalls, updateOneCalls };
}

describe('1-Hour Deposit Window & Auto-Close Expiry', () => {
  it('sets a 1-hour expiresAt window on Binance Pay, Bybit Pay, and BEP-20 deposits', async () => {
    const now = new Date('2026-12-24T12:00:00.000Z');
    const expectedExpiry = new Date(now.getTime() + DEPOSIT_WINDOW_MS);
    const { service, userId } = createPaymentsHarness();

    const binance = await service.createDepositIntent({
      userId,
      method: DepositMethod.BINANCE_PAY_RO,
      now,
    });
    const bybit = await service.createDepositIntent({
      userId,
      method: DepositMethod.BYBIT_PAY_RO,
      now,
    });
    const bep20 = await service.createDepositIntent({
      userId,
      method: DepositMethod.BEP20_USDT,
      now,
    });

    expect(binance.expiresAt?.toISOString()).toBe(expectedExpiry.toISOString());
    expect(bybit.expiresAt?.toISOString()).toBe(expectedExpiry.toISOString());
    expect(bep20.expiresAt?.toISOString()).toBe(expectedExpiry.toISOString());
  });

  it('expires all unpaid PENDING deposits (including legacy null-expiresAt older than 1h)', async () => {
    const now = new Date('2026-12-24T14:00:00.000Z');
    const { service, updateManyCalls } = createPaymentsHarness();

    const count = await service.expireStalePendingDeposits(now);

    expect(count).toBe(2);
    expect(updateManyCalls).toHaveLength(1);
    expect(updateManyCalls[0]!.filter).toEqual({
      status: DepositStatus.PENDING,
      $or: [
        { expiresAt: { $ne: null, $lte: now } },
        { expiresAt: null, createdAt: { $lte: new Date(now.getTime() - DEPOSIT_WINDOW_MS) } },
      ],
    });
    expect(updateManyCalls[0]!.update).toEqual({ $set: { status: DepositStatus.EXPIRED } });
  });

  it('rejects BEP-20 TxHash submission and closes the deposit once the 1-hour window passes', async () => {
    const depositId = '65f000000000000000000099';
    const userId = '65f000000000000000000010';
    const expiredDoc = {
      _id: depositId,
      depositCode: 'DEP-OLD123',
      userId: { toString: () => userId },
      method: DepositMethod.BEP20_USDT,
      status: DepositStatus.PENDING,
      expiresAt: new Date(Date.now() - 5 * 60_000),
      createdAt: new Date(Date.now() - 65 * 60_000),
      txHash: null,
    };
    const { service, updateOneCalls } = createPaymentsHarness([expiredDoc]);

    await expect(
      service.submitBep20TxHash({
        userId,
        depositId,
        txHash: '0x' + 'a'.repeat(64),
      }),
    ).rejects.toThrow(ConflictException);

    expect(updateOneCalls).toHaveLength(1);
    expect(updateOneCalls[0]!.update).toEqual({ $set: { status: DepositStatus.EXPIRED } });
  });
});
