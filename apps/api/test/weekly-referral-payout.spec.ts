import { ReferralCommissionStatus, UserStatus, WalletReferenceType, WalletTxType } from '@dsdukan/shared';
import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { toDecimal128 } from '../src/common/db/decimal128.util';
import { ReferralsService } from '../src/modules/referrals/referrals.service';

describe('Weekly Pending Referral Distribution', () => {
  it('accrues order commission as PENDING without crediting wallet immediately', async () => {
    const buyerId = new Types.ObjectId().toString();
    const referrerId = new Types.ObjectId().toString();

    const updateOneExec = vi.fn(async () => ({ modifiedCount: 1 }));
    const updateOne = vi.fn(() => ({ exec: updateOneExec }));

    const userModel = {
      findById: vi.fn((id: string) => {
        if (id === buyerId) {
          return {
            session: () => ({
              exec: async () => ({
                _id: new Types.ObjectId(buyerId),
                referredBy: new Types.ObjectId(referrerId),
              }),
            }),
          };
        }
        return {
          session: () => ({
            select: () => ({
              lean: () => ({
                exec: async () => ({
                  referralCommissionRestricted: false,
                  referralStats: { pendingEarned: toDecimal128('0.1000') },
                }),
              }),
              exec: async () => ({
                referralStats: { qualifiedReferred: 1 },
              }),
            }),
          }),
        };
      }),
      findOneAndUpdate: vi.fn(() => ({ exec: async () => ({ _id: buyerId }) })),
      findByIdAndUpdate: vi.fn(() => ({
        select: () => ({ exec: async () => ({ referralStats: { qualifiedReferred: 1 } }) }),
      })),
      updateOne,
    };

    const walletService = { credit: vi.fn() };
    const service = new ReferralsService(userModel as never, walletService as never);

    const res = await service.creditCommissionForCompletedOrder(
      {
        orderId: 'ord-weekly-1',
        buyerUserId: buyerId,
        orderTotalAmount: '20.0000',
        orderCostAmount: '10.0000',
        referralCommissionEnabled: true,
      },
      {} as never,
    );

    // Profit = 10.0000, Tier 1 (1%) = 0.1000 -> accrued into pendingEarned (0.1000 + 0.1000 = 0.2000)
    expect(res).toEqual({
      commissionAmount: '0.1000',
      ratePct: 1,
      tierName: 'Starter',
      referrerId,
      status: ReferralCommissionStatus.PENDING,
      pendingTotalAfter: '0.2000',
    });
    expect(walletService.credit).not.toHaveBeenCalled();
    expect(updateOne).toHaveBeenCalledWith(
      { _id: new Types.ObjectId(referrerId) },
      { $set: { 'referralStats.pendingEarned': toDecimal128('0.2000') } },
      expect.any(Object),
    );
  });

  it('cancels pending commission on refund without touching referrer wallet', async () => {
    const buyerId = new Types.ObjectId().toString();
    const referrerId = new Types.ObjectId().toString();
    const updateOne = vi.fn(() => ({ exec: async () => ({ modifiedCount: 1 }) }));

    const userModel = {
      findById: vi.fn(() => ({
        session: () => ({
          select: () => ({
            lean: () => ({
              exec: async () => ({
                referralStats: { pendingEarned: toDecimal128('0.2500') },
              }),
            }),
          }),
        }),
      })),
      updateOne,
    };
    const walletService = { debitAllowNegative: vi.fn() };
    const service = new ReferralsService(userModel as never, walletService as never);

    const res = await service.clawbackForRefundedOrder(
      {
        orderId: 'ord-pending-refund-1',
        buyerUserId: buyerId,
        refundAmount: '20.0000',
        refundCostAmount: '10.0000',
        ratePct: 1,
        refundSeq: '1',
        alreadyPaid: false,
        commissionStatus: ReferralCommissionStatus.PENDING,
        pendingCommissionAmount: '0.1000',
        isFullRefund: true,
        referrerId,
      },
      {} as never,
    );

    expect(res).toEqual({
      clawbackAmount: '0.0000',
      pendingReducedAmount: '0.1000',
      referrerId,
    });
    expect(walletService.debitAllowNegative).not.toHaveBeenCalled();
    expect(updateOne).toHaveBeenCalledWith(
      { _id: new Types.ObjectId(referrerId) },
      { $set: { 'referralStats.pendingEarned': toDecimal128('0.1500') } },
      expect.any(Object),
    );
  });

  it('distributes pending commissions in weekly batch, marks orders PAID, skips restricted referrers, and notifies Telegram', async () => {
    const eligibleReferrerId = new Types.ObjectId();
    const restrictedReferrerId = new Types.ObjectId();
    const order1Id = new Types.ObjectId();
    const order2Id = new Types.ObjectId();

    const userUpdateOne = vi.fn(() => ({ exec: async () => ({ modifiedCount: 1 }) }));
    const orderUpdateMany = vi.fn(() => ({ exec: async () => ({ modifiedCount: 2 }) }));

    const userModel = {
      findById: vi.fn((id: string) => ({
        session: () => ({
          select: () => ({
            exec: async () => {
              if (id === eligibleReferrerId.toString()) {
                return {
                  _id: eligibleReferrerId,
                  telegramId: '999001',
                  status: UserStatus.ACTIVE,
                  referralCommissionRestricted: false,
                  referralStats: { pendingEarned: toDecimal128('0.3500') },
                };
              }
              return {
                _id: restrictedReferrerId,
                telegramId: '999002',
                status: UserStatus.ACTIVE,
                referralCommissionRestricted: true,
                referralStats: { pendingEarned: toDecimal128('0.5000') },
              };
            },
          }),
        }),
      })),
      updateOne: userUpdateOne,
    };

    const orderModel = {
      distinct: vi.fn(() => ({
        exec: async () => [eligibleReferrerId, restrictedReferrerId],
      })),
      find: vi.fn(() => ({
        session: () => ({
          select: () => ({
            exec: async () => [
              { _id: order1Id, orderCode: 'ORD-A1', referralCommissionAmount: toDecimal128('0.1500') },
              { _id: order2Id, orderCode: 'ORD-A2', referralCommissionAmount: toDecimal128('0.2000') },
            ],
          }),
        }),
      })),
      updateMany: orderUpdateMany,
    };

    const walletService = {
      credit: vi.fn(async () => ({
        tx: { amount: '0.3500' },
        balanceAfter: '12.3500',
      })),
    };

    const sessionMock = {
      withTransaction: async (fn: () => Promise<void>) => fn(),
      endSession: vi.fn(async () => undefined),
    };
    const connection = {
      startSession: vi.fn(async () => sessionMock),
    };
    const auditService = { record: vi.fn(async () => undefined) };
    const notificationsService = { enqueueCustomerMessage: vi.fn(async () => undefined) };

    const service = new ReferralsService(
      userModel as never,
      walletService as never,
      connection as never,
      orderModel as never,
      undefined,
      auditService as never,
      notificationsService as never,
    );

    const res = await service.distributePendingWeeklyCommissions({
      staffId: 'staff-1',
      staffEmail: 'admin@dsdukan.local',
    });

    expect(res.paidReferrers).toBe(1);
    expect(res.paidOrders).toBe(2);
    expect(res.totalDistributedUsdt).toBe('0.3500');
    expect(res.skippedRestrictedReferrers).toBe(1);
    expect(res.batchCode).toMatch(/^WREF-\d{8}-[0-9A-F]{4}$/);

    expect(walletService.credit).toHaveBeenCalledTimes(1);
    expect(walletService.credit).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: eligibleReferrerId.toString(),
        type: WalletTxType.REFERRAL_COMMISSION,
        amount: '0.3500',
        referenceType: WalletReferenceType.REFERRAL,
        referenceId: res.batchCode,
        incrementReferralEarned: true,
      }),
      sessionMock,
    );

    expect(orderUpdateMany).toHaveBeenCalledWith(
      {
        _id: { $in: [order1Id, order2Id] },
        referralCommissionStatus: ReferralCommissionStatus.PENDING,
        referralCommissionPaid: false,
      },
      expect.objectContaining({
        $set: expect.objectContaining({
          referralCommissionPaid: true,
          referralCommissionStatus: ReferralCommissionStatus.PAID,
        }),
      }),
      { session: sessionMock },
    );

    expect(userUpdateOne).toHaveBeenCalledWith(
      { _id: eligibleReferrerId },
      { $set: { 'referralStats.pendingEarned': toDecimal128('0.0000') } },
      { session: sessionMock },
    );

    expect(notificationsService.enqueueCustomerMessage).toHaveBeenCalledTimes(1);
    expect(notificationsService.enqueueCustomerMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        chatId: '999001',
        metadata: expect.objectContaining({
          kind: 'REFERRAL_WEEKLY_PAYOUT',
          userId: eligibleReferrerId.toString(),
        }),
      }),
    );

    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'REFERRAL_WEEKLY_PAYOUT_DISTRIBUTED',
        module: 'referrals',
        targetId: res.batchCode,
      }),
    );
  });
});
