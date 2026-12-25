import { ReferralCommissionStatus, StockItemStatus } from '@dsdukan/shared';
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ReferralsService } from '../src/modules/referrals/referrals.service';
import { StockService } from '../src/modules/stock/stock.service';

describe('Stock Voucher Deletion & Referral Commission Restriction', () => {
  const actor = {
    staffId: 'staff-1',
    staffEmail: 'admin@dsdukan.local',
    ipAddress: '127.0.0.1',
    userAgent: 'vitest',
  };

  it('deletes an AVAILABLE stock item, refreshes stockCountCached, and records audit log', async () => {
    const itemId = '65f000000000000000000111';
    const pkgId = '65f000000000000000000222';
    const prodId = '65f000000000000000000333';
    const doc = {
      _id: { toString: () => itemId },
      productId: { toString: () => prodId },
      packageId: { toString: () => pkgId },
      maskedPreview: 'KEY***999',
      status: StockItemStatus.AVAILABLE,
    };

    const stockItemModel = {
      findById: vi.fn(() => ({ exec: vi.fn(async () => doc) })),
      findOneAndDelete: vi.fn(() => ({ exec: vi.fn(async () => doc) })),
      countDocuments: vi.fn(() => ({ exec: vi.fn(async () => 4) })),
    };
    const packagesService = { setStockCountCached: vi.fn(async () => undefined) };
    const auditService = { record: vi.fn(async () => undefined) };

    const service = new StockService(
      stockItemModel as never,
      {} as never,
      packagesService as never,
      {} as never,
      auditService as never,
    );

    const res = await service.deleteItem(itemId, actor);
    expect(res).toEqual({ deleted: true, id: itemId, stockCountCached: 4 });
    expect(packagesService.setStockCountCached).toHaveBeenCalledWith(pkgId, 4, undefined);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'STOCK_ITEM_DELETED',
        module: 'stock',
        targetId: itemId,
      }),
    );
  });

  it('blocks deleting SOLD stock items to preserve order history', async () => {
    const itemId = '65f000000000000000000112';
    const soldDoc = {
      _id: { toString: () => itemId },
      status: StockItemStatus.SOLD,
    };

    const stockItemModel = {
      findById: vi.fn(() => ({ exec: vi.fn(async () => soldDoc) })),
      findOneAndDelete: vi.fn(),
    };
    const service = new StockService(
      stockItemModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(service.deleteItem(itemId, actor)).rejects.toThrow(BadRequestException);
    expect(stockItemModel.findOneAndDelete).not.toHaveBeenCalled();
  });

  it('skips referral commission credit when the referrer has referralCommissionRestricted=true', async () => {
    const buyerId = '65f000000000000000000401';
    const referrerId = '65f000000000000000000402';

    const userModel = {
      findById: vi.fn((id: string) => {
        if (id === buyerId) {
          return {
            session: () => ({
              exec: async () => ({
                _id: { toString: () => buyerId },
                referredBy: { toString: () => referrerId },
              }),
            }),
          };
        }
        return {
          session: () => ({
            select: () => ({
              lean: () => ({
                exec: async () => ({ referralCommissionRestricted: true }),
              }),
            }),
          }),
        };
      }),
      findOneAndUpdate: vi.fn(),
    };
    const walletService = { credit: vi.fn() };

    const service = new ReferralsService(userModel as never, walletService as never);
    const res = await service.creditCommissionForCompletedOrder(
      {
        orderId: 'ord-123',
        buyerUserId: buyerId,
        orderTotalAmount: '10.0000',
        orderCostAmount: '5.0000',
        referralCommissionEnabled: true,
      },
      {} as never,
    );

    expect(res).toEqual({
      commissionAmount: '0.0000',
      ratePct: 0,
      tierName: null,
      referrerId: null,
      status: ReferralCommissionStatus.NONE,
    });
    expect(walletService.credit).not.toHaveBeenCalled();
    expect(userModel.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
