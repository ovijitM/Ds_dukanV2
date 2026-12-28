import {
  addUsdt,
  FulfillmentMode,
  formatUsdt4,
  OrderStatus,
  Permission,
  ReferralCommissionStatus,
  StaffRole,
  UserStatus,
  WalletReferenceType,
  WalletTxType,
} from '@dsdukan/shared';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Connection, Model, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toDecimal128 } from '../src/common/db/decimal128.util';
import { AdminAuditLog } from '../src/modules/audit/schemas/admin-audit-log.schema';
import { Order } from '../src/modules/orders/schemas/order.schema';
import { ReferralsService } from '../src/modules/referrals/referrals.service';
import { StaffService } from '../src/modules/staff/staff.service';
import { User } from '../src/modules/users/schemas/user.schema';
import { UsersService } from '../src/modules/users/users.service';
import { WalletTransaction } from '../src/modules/wallet/schemas/wallet-transaction.schema';
import { WalletService } from '../src/modules/wallet/wallet.service';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

type InjectResponse = Awaited<ReturnType<NestFastifyApplication['inject']>>;

function getCookieHeader(res: InjectResponse): string {
  return res.cookies
    .filter((c) => Boolean(c.value))
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

describe('Wallet Ledger, ACID Balance Ops & 1% Referral Engine (e2e)', () => {
  let ctx: TestApiContext;
  let connection: Connection;
  let usersService: UsersService;
  let walletService: WalletService;
  let referralsService: ReferralsService;
  let userModel: Model<User>;
  let walletTxModel: Model<WalletTransaction>;
  let auditModel: Model<AdminAuditLog>;

  let financeCookie: string;
  let managerCookie: string;
  let supportCookie: string;
  let operatorCookie: string;

  async function runInTx<T>(fn: (session: Parameters<WalletService['debitForPurchase']>[1]) => Promise<T>): Promise<T> {
    const session = await connection.startSession();
    try {
      let result!: T;
      await session.withTransaction(async () => {
        result = await fn(session);
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  beforeAll(async () => {
    ctx = await createTestApiApp();
    connection = ctx.app.get<Connection>(getConnectionToken());
    usersService = ctx.app.get(UsersService);
    walletService = ctx.app.get(WalletService);
    referralsService = ctx.app.get(ReferralsService);
    userModel = ctx.app.get<Model<User>>(getModelToken(User.name));
    walletTxModel = ctx.app.get<Model<WalletTransaction>>(getModelToken(WalletTransaction.name));
    auditModel = ctx.app.get<Model<AdminAuditLog>>(getModelToken(AdminAuditLog.name));

    await Promise.all([userModel.syncIndexes(), walletTxModel.syncIndexes()]);

    const staffService = ctx.app.get(StaffService);
    const actor = { staffId: 'seed', staffEmail: 'seed@dsdukan.local' };

    await staffService.create(
      {
        email: 'finance@dsdukan.local',
        name: 'Finance Staff',
        password: 'FinancePassword123!',
        role: StaffRole.FINANCE,
        customPermissions: [],
        isActive: true,
      },
      actor,
    );
    await staffService.create(
      {
        email: 'manager@dsdukan.local',
        name: 'Manager Staff',
        password: 'ManagerPassword123!',
        role: StaffRole.MANAGER,
        customPermissions: [],
        isActive: true,
      },
      actor,
    );
    await staffService.create(
      {
        email: 'support@dsdukan.local',
        name: 'Support Staff',
        password: 'SupportPassword123!',
        role: StaffRole.SUPPORT,
        customPermissions: [],
        isActive: true,
      },
      actor,
    );
    await staffService.create(
      {
        email: 'operator@dsdukan.local',
        name: 'Operator Staff',
        password: 'OperatorPassword123!',
        role: StaffRole.OPERATOR,
        customPermissions: [],
        isActive: true,
      },
      actor,
    );

    financeCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'finance@dsdukan.local', password: 'FinancePassword123!' },
      }),
    );
    managerCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'manager@dsdukan.local', password: 'ManagerPassword123!' },
      }),
    );
    supportCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'support@dsdukan.local', password: 'SupportPassword123!' },
      }),
    );
    operatorCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'operator@dsdukan.local', password: 'OperatorPassword123!' },
      }),
    );
  });

  afterAll(async () => {
    if (ctx) {
      await ctx.close();
    }
  });

  it('creates all required wallet_transactions indexes and handles ADMIN_CREDIT + RBAC + audit + idempotency (Review Focus #4)', async () => {
    const indexes = await walletTxModel.collection.indexes();
    const indexKeys = indexes.map((idx) => JSON.stringify(idx.key));
    expect(indexKeys).toContain(JSON.stringify({ txCode: 1 }));
    expect(indexKeys).toContain(JSON.stringify({ idempotencyKey: 1 }));
    expect(indexKeys).toContain(JSON.stringify({ userId: 1, createdAt: -1 }));
    expect(indexKeys).toContain(JSON.stringify({ type: 1, createdAt: -1 }));

    const { user: customer } = await usersService.registerOrLoad({
      telegramId: '2001',
      username: 'wallet_user_1',
      firstName: 'Wallet',
    });

    // MANAGER does not have WALLET_ADJUST_BALANCE -> 403
    const managerRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/wallet/adjustments',
      headers: { cookie: managerCookie },
      payload: {
        userId: customer.id,
        direction: 'CREDIT',
        amount: '25.0000',
        note: 'Manager cannot adjust balance',
        idempotencyKey: 'adj-manager-forbidden-001',
      },
    });
    expect(managerRes.statusCode).toBe(403);

    // FINANCE posts ADMIN_CREDIT 25.0000
    const idempotencyKey = 'adj-finance-credit-001';
    const creditRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/wallet/adjustments',
      headers: { cookie: financeCookie },
      payload: {
        userId: customer.id,
        direction: 'CREDIT',
        amount: '25.0000',
        note: 'Manual compensation credit',
        idempotencyKey,
      },
    });
    expect([200, 201]).toContain(creditRes.statusCode);
    const creditBody = creditRes.json() as {
      userBalance: string;
      transaction: {
        id: string;
        txCode: string;
        userId: string;
        type: WalletTxType;
        amount: string;
        balanceBefore: string;
        balanceAfter: string;
        referenceType: WalletReferenceType;
        idempotencyKey: string;
        note: string;
      };
    };
    expect(creditBody.userBalance).toBe('25.0000');
    expect(creditBody.transaction.userId).toBe(customer.id);
    expect(creditBody.transaction.type).toBe(WalletTxType.ADMIN_CREDIT);
    expect(creditBody.transaction.referenceType).toBe(WalletReferenceType.ADMIN_ADJUSTMENT);
    expect(creditBody.transaction.balanceBefore).toBe('0.0000');
    expect(creditBody.transaction.amount).toBe('25.0000');
    expect(creditBody.transaction.balanceAfter).toBe('25.0000');
    expect(creditBody.transaction.idempotencyKey).toBe(idempotencyKey);

    const updatedCustomer = await usersService.findByTelegramId('2001');
    expect(updatedCustomer?.walletBalance).toBe('25.0000');

    const auditLogs = await auditModel
      .find({ action: 'WALLET_ADJUSTED', module: 'wallet', targetId: customer.id })
      .lean();
    expect(auditLogs).toHaveLength(1);
    expect((auditLogs[0]?.afterSnapshot as Record<string, unknown>)?.walletBalance).toBe('25.0000');

    // Review Focus #4: Re-posting exact same idempotencyKey returns existing transaction cleanly with zero double credit
    const replayRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/wallet/adjustments',
      headers: { cookie: financeCookie },
      payload: {
        userId: customer.id,
        direction: 'CREDIT',
        amount: '25.0000',
        note: 'Manual compensation credit',
        idempotencyKey,
      },
    });
    expect([200, 201]).toContain(replayRes.statusCode);
    const replayBody = replayRes.json();
    expect(replayBody.userBalance).toBe('25.0000');
    expect(replayBody.transaction.id).toBe(creditBody.transaction.id);
    expect(replayBody.transaction.txCode).toBe(creditBody.transaction.txCode);

    const txCount = await walletTxModel.countDocuments({ idempotencyKey });
    expect(txCount).toBe(1);
    const afterReplayUser = await usersService.findByTelegramId('2001');
    expect(afterReplayUser?.walletBalance).toBe('25.0000');
    const auditLogsAfterReplay = await auditModel
      .find({ action: 'WALLET_ADJUSTED', module: 'wallet', targetId: customer.id })
      .lean();
    expect(auditLogsAfterReplay).toHaveLength(1);

    // GET /api/v1/wallet/users/:userId/transactions RBAC (FINANCE & SUPPORT allowed, OPERATOR forbidden)
    const opTxRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/wallet/users/${customer.id}/transactions`,
      headers: { cookie: operatorCookie },
    });
    expect(opTxRes.statusCode).toBe(403);

    const supportTxRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/wallet/users/${customer.id}/transactions?type=${WalletTxType.ADMIN_CREDIT}`,
      headers: { cookie: supportCookie },
    });
    expect(supportTxRes.statusCode).toBe(200);
    expect(supportTxRes.json().total).toBe(1);
    expect(supportTxRes.json().items[0].id).toBe(creditBody.transaction.id);

    const financeTxRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/wallet/users/${customer.id}/transactions`,
      headers: { cookie: financeCookie },
    });
    expect(financeTxRes.statusCode).toBe(200);
    expect(financeTxRes.json().total).toBe(1);
    expect(Permission.WALLET_ADJUST_BALANCE).toBe('wallet:adjust_balance');
  });

  it('rejects debitForPurchase when walletBalance < amount or user is RESTRICTED / BLOCKED', async () => {
    const { user: customer } = await usersService.registerOrLoad({
      telegramId: '2002',
      username: 'purchase_guard_user',
    });

    await walletService.adminAdjust(
      {
        userId: customer.id,
        direction: 'CREDIT',
        amount: '10.0000',
        note: 'Initial balance for purchase tests',
        idempotencyKey: 'adj-purchase-seed-001',
      },
      { staffId: 'seed', staffEmail: 'seed@dsdukan.local' },
    );

    // Insufficient funds
    await expect(
      runInTx((session) =>
        walletService.debitForPurchase(
          {
            userId: customer.id,
            amount: '10.0001',
            referenceId: 'order-insufficient-1',
            idempotencyKey: 'purchase-debit-insufficient-1',
            note: 'Too expensive',
          },
          session,
        ),
      ),
    ).rejects.toThrow(BadRequestException);

    // Balance remains untouched
    expect((await usersService.findByTelegramId('2002'))?.walletBalance).toBe('10.0000');

    // Valid purchase debit succeeds and preserves signed ledger invariant
    const validDebit = await runInTx((session) =>
      walletService.debitForPurchase(
        {
          userId: customer.id,
          amount: '4.2500',
          referenceId: 'order-valid-1',
          idempotencyKey: 'purchase-debit-valid-1',
          note: 'Valid order purchase',
        },
        session,
      ),
    );
    expect(validDebit.balanceAfter).toBe('5.7500');
    expect(validDebit.tx.type).toBe(WalletTxType.PURCHASE_DEBIT);
    expect(validDebit.tx.balanceBefore).toBe('10.0000');
    expect(validDebit.tx.amount).toBe('-4.2500');
    expect(validDebit.tx.balanceAfter).toBe('5.7500');

    // Duplicate purchase debit idempotencyKey returns existing tx without second debit
    const replayDebit = await runInTx((session) =>
      walletService.debitForPurchase(
        {
          userId: customer.id,
          amount: '4.2500',
          referenceId: 'order-valid-1',
          idempotencyKey: 'purchase-debit-valid-1',
          note: 'Valid order purchase',
        },
        session,
      ),
    );
    expect(replayDebit.tx.id).toBe(validDebit.tx.id);
    expect((await usersService.findByTelegramId('2002'))?.walletBalance).toBe('5.7500');

    // RESTRICTED user cannot make purchase even with sufficient funds
    await usersService.updateStatus(
      customer.id,
      { status: UserStatus.RESTRICTED, restrictionReason: 'Fraud review' },
      { staffId: 'seed', staffEmail: 'seed@dsdukan.local' },
    );
    await expect(
      runInTx((session) =>
        walletService.debitForPurchase(
          {
            userId: customer.id,
            amount: '1.0000',
            referenceId: 'order-restricted-1',
            idempotencyKey: 'purchase-debit-restricted-1',
            note: 'Blocked while restricted',
          },
          session,
        ),
      ),
    ).rejects.toThrow(BadRequestException);

    // BLOCKED user cannot make purchase even with sufficient funds
    await usersService.updateStatus(
      customer.id,
      { status: UserStatus.BLOCKED, restrictionReason: 'Account banned' },
      { staffId: 'seed', staffEmail: 'seed@dsdukan.local' },
    );
    await expect(
      runInTx((session) =>
        walletService.debitForPurchase(
          {
            userId: customer.id,
            amount: '1.0000',
            referenceId: 'order-blocked-1',
            idempotencyKey: 'purchase-debit-blocked-1',
            note: 'Blocked while banned',
          },
          session,
        ),
      ),
    ).rejects.toThrow(BadRequestException);

    expect((await usersService.findByTelegramId('2002'))?.walletBalance).toBe('5.7500');
  });

  it('credits 1% referral commission, skips disabled/tiny orders, handles negative-balance clawback, and settles negative balance (Review Focus #3)', async () => {
    const { user: referrer } = await usersService.registerOrLoad({
      telegramId: '2010',
      username: 'referrer_alice',
    });
    const { user: buyer } = await usersService.registerOrLoad(
      { telegramId: '2011', username: 'buyer_bob' },
      referrer.referralCode,
    );
    expect(buyer.referredBy).toBe(referrer.id);
    const commOrderId = new Types.ObjectId().toString();

    // referralCommissionEnabled: false skips ledger write
    const disabledRes = await runInTx((session) =>
      referralsService.creditCommissionForCompletedOrder(
        {
          orderId: 'ord-disabled-1',
          buyerUserId: buyer.id,
          orderTotalAmount: '20.0000',
          referralCommissionEnabled: false,
        },
        session,
      ),
    );
    expect(disabledRes.commissionAmount).toBe('0.0000');
    expect(
      await walletTxModel.countDocuments({ userId: referrer.id }),
    ).toBe(0);

    // Tiny order 0.0050 -> 0.0000 commission, writes zero ledger documents
    const tinyRes = await runInTx((session) =>
      referralsService.creditCommissionForCompletedOrder(
        {
          orderId: 'ord-tiny-1',
          buyerUserId: buyer.id,
          orderTotalAmount: '0.0050',
          referralCommissionEnabled: true,
        },
        session,
      ),
    );
    expect(tinyRes.commissionAmount).toBe('0.0000');
    expect(
      await walletTxModel.countDocuments({ userId: referrer.id }),
    ).toBe(0);

    // Valid order 20.0000 -> 0.2000 commission accrues as pending, without touching the wallet
    const commRes = await runInTx((session) =>
      referralsService.creditCommissionForCompletedOrder(
        {
          orderId: commOrderId,
          buyerUserId: buyer.id,
          orderTotalAmount: '20.0000',
          referralCommissionEnabled: true,
        },
        session,
      ),
    );
    expect(commRes).toEqual({
      commissionAmount: '0.2000',
      ratePct: 1,
      tierName: 'Starter',
      referrerId: referrer.id,
      status: ReferralCommissionStatus.PENDING,
      pendingTotalAfter: '0.2000',
    });

    const referrerAfterComm = await usersService.findByTelegramId('2010');
    expect(referrerAfterComm?.walletBalance).toBe('0.0000');
    expect(referrerAfterComm?.referralStats.totalEarned).toBe('0.0000');
    expect(referrerAfterComm?.referralStats.pendingEarned).toBe('0.2000');
    expect(referrerAfterComm?.referralStats.totalReferred).toBe(1);
    expect(referrerAfterComm?.referralStats.qualifiedReferred).toBe(1);

    const orderModel = ctx.app.get<Model<Order>>(getModelToken(Order.name));
    await orderModel.create([
      {
        _id: new Types.ObjectId(commOrderId),
        orderCode: 'ORD-REFCOMM1',
        idempotencyKey: 'ref-comm-order-1',
        userId: new Types.ObjectId(buyer.id),
        productId: new Types.ObjectId(),
        packageId: new Types.ObjectId(),
        quantity: 1,
        unitPrice: toDecimal128('20.0000'),
        totalAmount: toDecimal128('20.0000'),
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        status: OrderStatus.COMPLETED,
        referralCommissionStatus: ReferralCommissionStatus.PENDING,
        referralCommissionAmount: toDecimal128('0.2000'),
        referralCommissionRatePct: 1,
        referralReferrerId: new Types.ObjectId(referrer.id),
      },
    ]);

    // Idempotent replay of creditCommissionForCompletedOrder for same orderId -> no double credit
    await runInTx((session) =>
      referralsService.creditCommissionForCompletedOrder(
        {
          orderId: commOrderId,
          buyerUserId: buyer.id,
          orderTotalAmount: '20.0000',
          referralCommissionEnabled: true,
        },
        session,
      ),
    );
    const referrerAfterReplay = await usersService.findByTelegramId('2010');
    expect(referrerAfterReplay?.walletBalance).toBe('0.0000');
    expect(referrerAfterReplay?.referralStats.pendingEarned).toBe('0.2000');

    // Weekly payout credits the wallet exactly once, even when it runs twice
    const firstPayout = await referralsService.distributePendingWeeklyCommissions();
    expect(firstPayout).toMatchObject({ paidOrders: 1, totalDistributedUsdt: '0.2000' });
    const secondPayout = await referralsService.distributePendingWeeklyCommissions();
    expect(secondPayout).toMatchObject({ paidOrders: 0, totalDistributedUsdt: '0.0000' });
    const referrerAfterPayout = await usersService.findByTelegramId('2010');
    expect(referrerAfterPayout?.walletBalance).toBe('0.2000');
    expect(referrerAfterPayout?.referralStats.totalEarned).toBe('0.2000');
    expect(referrerAfterPayout?.referralStats.pendingEarned).toBe('0.0000');

    // Review Focus #3: Referrer spends 0.2000 (balance === '0.0000')
    await runInTx((session) =>
      walletService.debitForPurchase(
        {
          userId: referrer.id,
          amount: '0.2000',
          referenceId: 'ord-ref-spend-1',
          idempotencyKey: 'ref-spend-001',
          note: 'Referrer spends commission',
        },
        session,
      ),
    );
    expect((await usersService.findByTelegramId('2010'))?.walletBalance).toBe('0.0000');

    // Clawback on refunded order drives referrer walletBalance negative (-0.2000)
    const clawbackRes = await runInTx((session) =>
      referralsService.clawbackForRefundedOrder(
        {
          orderId: commOrderId,
          buyerUserId: buyer.id,
          refundAmount: '20.0000',
          refundSeq: '1',
          alreadyPaid: true,
        },
        session,
      ),
    );
    expect(clawbackRes).toEqual({
      clawbackAmount: '0.2000',
      pendingReducedAmount: '0.0000',
      referrerId: referrer.id,
    });

    const referrerAfterClawback = await usersService.findByTelegramId('2010');
    expect(referrerAfterClawback?.walletBalance).toBe('-0.2000');
    // Spec §4.3: clawback leaves lifetime gross referralStats untouched
    expect(referrerAfterClawback?.referralStats.totalEarned).toBe('0.2000');
    expect(referrerAfterClawback?.referralStats.totalReferred).toBe(1);

    // Idempotent replay of an older ledger mutation returns the existing tx with the CURRENT balance
    const replaySpend = await runInTx((session) =>
      walletService.debitForPurchase(
        {
          userId: referrer.id,
          amount: '0.2000',
          referenceId: 'ord-ref-spend-1',
          idempotencyKey: 'ref-spend-001',
          note: 'Referrer spends commission',
        },
        session,
      ),
    );
    expect(replaySpend.tx.balanceAfter).toBe('0.0000');
    expect(replaySpend.balanceAfter).toBe('-0.2000');
    expect(await walletTxModel.countDocuments({ idempotencyKey: 'ref-spend-001' })).toBe(1);

    const clawbackTx = await walletTxModel
      .findOne({
        userId: referrer.id,
        type: WalletTxType.REFERRAL_CLAWBACK,
      })
      .lean();
    expect(clawbackTx).toBeTruthy();
    expect(clawbackTx?.amount.toString()).toBe('-0.2000');
    expect(clawbackTx?.balanceBefore.toString()).toBe('0.0000');
    expect(clawbackTx?.balanceAfter.toString()).toBe('-0.2000');
    expect(clawbackTx?.idempotencyKey).toBe(`ref_clawback:${commOrderId}:1`);

    // Ledger invariant: balanceBefore + amount === balanceAfter for every referrer transaction
    const referrerTxs = await walletTxModel.find({ userId: referrer.id }).lean();
    for (const tx of referrerTxs) {
      expect(addUsdt(tx.balanceBefore.toString(), tx.amount.toString())).toBe(
        formatUsdt4(tx.balanceAfter.toString()),
      );
    }
    expect(
      await walletTxModel.countDocuments({
        userId: referrer.id,
        type: WalletTxType.REFERRAL_COMMISSION,
      }),
    ).toBe(1);

    // Idempotent replay of clawback -> no double clawback
    await runInTx((session) =>
      referralsService.clawbackForRefundedOrder(
        {
          orderId: commOrderId,
          buyerUserId: buyer.id,
          refundAmount: '20.0000',
          refundSeq: '1',
          alreadyPaid: true,
        },
        session,
      ),
    );
    expect((await usersService.findByTelegramId('2010'))?.walletBalance).toBe('-0.2000');

    // alreadyPaid: false skips clawback
    const notPaidClawback = await runInTx((session) =>
      referralsService.clawbackForRefundedOrder(
        {
          orderId: 'ord-disabled-1',
          buyerUserId: buyer.id,
          refundAmount: '20.0000',
          refundSeq: '1',
          alreadyPaid: false,
        },
        session,
      ),
    );
    expect(notPaidClawback.clawbackAmount).toBe('0.0000');
    expect((await usersService.findByTelegramId('2010'))?.walletBalance).toBe('-0.2000');

    // Tiny refund 0.0050 -> 0.0000 clawback writes zero ledger documents
    const tinyClawback = await runInTx((session) =>
      referralsService.clawbackForRefundedOrder(
        {
          orderId: commOrderId,
          buyerUserId: buyer.id,
          refundAmount: '0.0050',
          refundSeq: '2',
          alreadyPaid: true,
        },
        session,
      ),
    );
    expect(tinyClawback.clawbackAmount).toBe('0.0000');
    expect(
      await walletTxModel.countDocuments({ idempotencyKey: `ref_clawback:${commOrderId}:2` }),
    ).toBe(0);

    // Next ADMIN_CREDIT of 1.0000 settles negative balance cleanly to 0.8000
    const settleRes = await walletService.adminAdjust(
      {
        userId: referrer.id,
        direction: 'CREDIT',
        amount: '1.0000',
        note: 'Top up settling negative balance',
        idempotencyKey: 'adj-settle-neg-001',
      },
      { staffId: 'seed', staffEmail: 'seed@dsdukan.local' },
    );
    expect(settleRes.userBalance).toBe('0.8000');
    expect(settleRes.transaction.balanceBefore).toBe('-0.2000');
    expect(settleRes.transaction.amount).toBe('1.0000');
    expect(settleRes.transaction.balanceAfter).toBe('0.8000');
    expect((await usersService.findByTelegramId('2010'))?.walletBalance).toBe('0.8000');
  });

  it('tracks qualified referrals once per unique buyer, applies 5-tier rates (1%/2%/3%/5%/8%) on net profit, and claws back at original rate', async () => {
    const { user: tierReferrer } = await usersService.registerOrLoad({
      telegramId: '2090',
      username: 'tier_leader',
    });
    const { user: buyer1 } = await usersService.registerOrLoad(
      { telegramId: '2091', username: 'tier_buyer_1' },
      tierReferrer.referralCode,
    );
    const { user: buyer2 } = await usersService.registerOrLoad(
      { telegramId: '2092', username: 'tier_buyer_2' },
      tierReferrer.referralCode,
    );

    // Registering alone does NOT qualify a referral
    expect((await usersService.findByTelegramId('2090'))?.referralStats.totalReferred).toBe(2);
    expect((await usersService.findByTelegramId('2090'))?.referralStats.qualifiedReferred).toBe(0);

    // Order 1 by buyer1: $10 sell - $9 cost = $1.0000 profit; Tier 1 (1%) = 0.0100
    const r1 = await runInTx((session) =>
      referralsService.creditCommissionForCompletedOrder(
        {
          orderId: 'ord-tier-1',
          buyerUserId: buyer1.id,
          orderTotalAmount: '10.0000',
          orderCostAmount: '9.0000',
          referralCommissionEnabled: true,
        },
        session,
      ),
    );
    expect(r1).toMatchObject({ commissionAmount: '0.0100', ratePct: 1, tierName: 'Starter' });
    expect((await usersService.findByTelegramId('2090'))?.referralStats.qualifiedReferred).toBe(1);

    // Order 2 by SAME buyer1 does NOT double-increment qualifiedReferred
    const r1b = await runInTx((session) =>
      referralsService.creditCommissionForCompletedOrder(
        {
          orderId: 'ord-tier-1b',
          buyerUserId: buyer1.id,
          orderTotalAmount: '10.0000',
          orderCostAmount: '9.0000',
          referralCommissionEnabled: true,
        },
        session,
      ),
    );
    expect(r1b).toMatchObject({ commissionAmount: '0.0100', ratePct: 1, tierName: 'Starter' });
    expect((await usersService.findByTelegramId('2090'))?.referralStats.qualifiedReferred).toBe(1);

    // Advance qualifiedReferred to 9 so buyer2's first order unlocks Tier 2 (10 -> Bronze 2%)
    await userModel.updateOne(
      { _id: tierReferrer.id },
      { $set: { 'referralStats.qualifiedReferred': 9 } },
    );
    const r2 = await runInTx((session) =>
      referralsService.creditCommissionForCompletedOrder(
        {
          orderId: 'ord-tier-2',
          buyerUserId: buyer2.id,
          orderTotalAmount: '20.0000',
          orderCostAmount: '15.0000',
          referralCommissionEnabled: true,
        },
        session,
      ),
    );
    // Profit = 5.0000, Tier 2 (2%) = 0.1000
    expect(r2).toMatchObject({ commissionAmount: '0.1000', ratePct: 2, tierName: 'Bronze' });
    expect((await usersService.findByTelegramId('2090'))?.referralStats.qualifiedReferred).toBe(10);

    // Simulate reaching Tier 5 (Platinum 50+ -> 8%): $10 sell - $9 cost = $1 profit -> 0.0800
    await userModel.updateOne(
      { _id: tierReferrer.id },
      { $set: { 'referralStats.qualifiedReferred': 50 } },
    );
    const r5 = await runInTx((session) =>
      referralsService.creditCommissionForCompletedOrder(
        {
          orderId: 'ord-tier-5',
          buyerUserId: buyer2.id,
          orderTotalAmount: '10.0000',
          orderCostAmount: '9.0000',
          referralCommissionEnabled: true,
        },
        session,
      ),
    );
    expect(r5).toMatchObject({ commissionAmount: '0.0800', ratePct: 8, tierName: 'Platinum' });

    // Refunding ord-tier-2 (originally paid at 2%) claws back at 2% (0.1000), NOT current 8% (0.4000)!
    const clawbackTier2 = await runInTx((session) =>
      referralsService.clawbackForRefundedOrder(
        {
          orderId: 'ord-tier-2',
          buyerUserId: buyer2.id,
          refundAmount: '20.0000',
          refundCostAmount: '15.0000',
          ratePct: 2,
          refundSeq: '1',
          alreadyPaid: true,
        },
        session,
      ),
    );
    expect(clawbackTier2).toEqual({
      clawbackAmount: '0.1000',
      pendingReducedAmount: '0.0000',
      referrerId: tierReferrer.id,
    });
  });

  it('supports negative-capable ADMIN_DEBIT, concurrent idempotent adjustments, and validation guards', async () => {
    const { user } = await usersService.registerOrLoad({
      telegramId: '2020',
      username: 'concurrent_wallet_user',
    });

    // Unauthenticated request -> 401
    const unauthRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/wallet/adjustments',
      payload: {
        userId: user.id,
        direction: 'CREDIT',
        amount: '5.0000',
        note: 'Unauthenticated attempt',
        idempotencyKey: 'adj-unauth-001',
      },
    });
    expect(unauthRes.statusCode).toBe(401);

    // Invalid amount -> 400
    const invalidAmtRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/wallet/adjustments',
      headers: { cookie: financeCookie },
      payload: {
        userId: user.id,
        direction: 'CREDIT',
        amount: '0.0000',
        note: 'Zero amount invalid',
        idempotencyKey: 'adj-zero-001',
      },
    });
    expect(invalidAmtRes.statusCode).toBe(400);

    // Concurrent identical idempotencyKey requests -> credited once
    const [r1, r2] = await Promise.all([
      ctx.app.inject({
        method: 'POST',
        url: '/api/v1/wallet/adjustments',
        headers: { cookie: financeCookie },
        payload: {
          userId: user.id,
          direction: 'CREDIT',
          amount: '5.0000',
          note: 'Concurrent idempotent credit',
          idempotencyKey: 'adj-concurrent-same-001',
        },
      }),
      ctx.app.inject({
        method: 'POST',
        url: '/api/v1/wallet/adjustments',
        headers: { cookie: financeCookie },
        payload: {
          userId: user.id,
          direction: 'CREDIT',
          amount: '5.0000',
          note: 'Concurrent idempotent credit',
          idempotencyKey: 'adj-concurrent-same-001',
        },
      }),
    ]);
    expect([200, 201]).toContain(r1.statusCode);
    expect([200, 201]).toContain(r2.statusCode);
    expect(r1.json().transaction.id).toBe(r2.json().transaction.id);
    expect((await usersService.findByTelegramId('2020'))?.walletBalance).toBe('5.0000');

    // Reusing same idempotencyKey with different direction -> 409 Conflict
    const mismatchRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/wallet/adjustments',
      headers: { cookie: financeCookie },
      payload: {
        userId: user.id,
        direction: 'DEBIT',
        amount: '5.0000',
        note: 'Mismatched direction reuse',
        idempotencyKey: 'adj-concurrent-same-001',
      },
    });
    expect(mismatchRes.statusCode).toBe(409);

    // ADMIN_DEBIT exceeding balance takes walletBalance negative cleanly
    const debitRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/wallet/adjustments',
      headers: { cookie: financeCookie },
      payload: {
        userId: user.id,
        direction: 'DEBIT',
        amount: '7.5000',
        note: 'Chargeback recovery debit',
        idempotencyKey: 'adj-admin-debit-neg-001',
      },
    });
    expect([200, 201]).toContain(debitRes.statusCode);
    expect(debitRes.json().userBalance).toBe('-2.5000');
    expect(debitRes.json().transaction.type).toBe(WalletTxType.ADMIN_DEBIT);
    expect(debitRes.json().transaction.balanceBefore).toBe('5.0000');
    expect(debitRes.json().transaction.amount).toBe('-7.5000');
    expect(debitRes.json().transaction.balanceAfter).toBe('-2.5000');
  });

  it('rejects wallet idempotency replay with mismatched amount or referenceId (409 Conflict) and returns persisted ledger amount on referral replay', async () => {
    const { user: refUser } = await usersService.registerOrLoad({
      telegramId: '2030',
      username: 'idem_referrer',
    });
    const { user: buyerUser } = await usersService.registerOrLoad(
      {
        telegramId: '2031',
        username: 'idem_buyer',
      },
      refUser.referralCode,
    );

    const adjKey = 'adj-idem-amount-check-1';
    const initialAdj = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/wallet/adjustments',
      headers: { cookie: financeCookie },
      payload: {
        userId: refUser.id,
        direction: 'CREDIT',
        amount: '5.0000',
        note: 'Initial credit',
        idempotencyKey: adjKey,
      },
    });
    expect([200, 201]).toContain(initialAdj.statusCode);

    // Exact retry succeeds cleanly
    const sameRetryAdj = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/wallet/adjustments',
      headers: { cookie: financeCookie },
      payload: {
        userId: refUser.id,
        direction: 'CREDIT',
        amount: '5.0000',
        note: 'Initial credit',
        idempotencyKey: adjKey,
      },
    });
    expect([200, 201]).toContain(sameRetryAdj.statusCode);

    // Different amount via POST /wallet/adjustments -> 409 Conflict
    const mismatchAmountRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/wallet/adjustments',
      headers: { cookie: financeCookie },
      payload: {
        userId: refUser.id,
        direction: 'CREDIT',
        amount: '6.0000',
        note: 'Mismatched amount reuse',
        idempotencyKey: adjKey,
      },
    });
    expect(mismatchAmountRes.statusCode).toBe(409);

    // Different amount & referenceId via credit() and debitForPurchase() -> 409 ConflictException
    await expect(
      runInTx((session) =>
        walletService.credit(
          {
            userId: refUser.id,
            type: WalletTxType.ADMIN_CREDIT,
            amount: '9.0000',
            referenceType: WalletReferenceType.ADMIN_ADJUSTMENT,
            referenceId: adjKey,
            idempotencyKey: adjKey,
            note: 'Mismatched credit amount',
          },
          session,
        ),
      ),
    ).rejects.toThrow(ConflictException);

    await runInTx((session) =>
      walletService.debitForPurchase(
        {
          userId: refUser.id,
          amount: '1.0000',
          referenceId: 'ord-idem-check-1',
          idempotencyKey: 'purchase-idem-mismatch-1',
          note: 'Initial debit',
        },
        session,
      ),
    );
    await expect(
      runInTx((session) =>
        walletService.debitForPurchase(
          {
            userId: refUser.id,
            amount: '2.0000',
            referenceId: 'ord-idem-check-1',
            idempotencyKey: 'purchase-idem-mismatch-1',
            note: 'Mismatched debit amount',
          },
          session,
        ),
      ),
    ).rejects.toThrow(ConflictException);
    await expect(
      runInTx((session) =>
        walletService.debitForPurchase(
          {
            userId: refUser.id,
            amount: '1.0000',
            referenceId: 'ord-idem-check-OTHER',
            idempotencyKey: 'purchase-idem-mismatch-1',
            note: 'Mismatched debit referenceId',
          },
          session,
        ),
      ),
    ).rejects.toThrow(ConflictException);

    // Referral commission & clawback replay return actual persisted ledger amount
    const firstComm = await runInTx((session) =>
      referralsService.creditCommissionForCompletedOrder(
        {
          orderId: 'ord-ref-persisted-1',
          buyerUserId: buyerUser.id,
          orderTotalAmount: '50.0000',
          referralCommissionEnabled: true,
        },
        session,
      ),
    );
    expect(firstComm.commissionAmount).toBe('0.5000');

    const replayComm = await runInTx((session) =>
      referralsService.creditCommissionForCompletedOrder(
        {
          orderId: 'ord-ref-persisted-1',
          buyerUserId: buyerUser.id,
          orderTotalAmount: '50.0000',
          referralCommissionEnabled: true,
        },
        session,
      ),
    );
    expect(replayComm.commissionAmount).toBe('0.5000');
  });
});
