import { Permission, StaffRole, UserStatus } from '@dsdukan/shared';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Model, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PermissionsGuard } from '../src/common/auth/permissions.guard';
import {
  ANY_PERMISSIONS_KEY,
  PERMISSIONS_KEY,
} from '../src/common/auth/require-permissions.decorator';
import { toDecimal128 } from '../src/common/db/decimal128.util';
import { AdminAuditLog } from '../src/modules/audit/schemas/admin-audit-log.schema';
import { StaffService } from '../src/modules/staff/staff.service';
import { User } from '../src/modules/users/schemas/user.schema';
import { UsersService } from '../src/modules/users/users.service';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

type InjectResponse = Awaited<ReturnType<NestFastifyApplication['inject']>>;

function getCookieHeader(res: InjectResponse): string {
  return res.cookies
    .filter((c) => Boolean(c.value))
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

describe('PermissionsGuard (@RequirePermissions & @RequireAnyPermission)', () => {
  const reflector = new Reflector();
  const guard = new PermissionsGuard(reflector);

  function mockContext(
    allPerms: Permission[] | undefined,
    anyPerms: Permission[] | undefined,
    staffPerms: Permission[],
  ) {
    const handler = () => {};
    class TestCtrl {}
    if (allPerms) {
      Reflect.defineMetadata(PERMISSIONS_KEY, allPerms, handler);
    }
    if (anyPerms) {
      Reflect.defineMetadata(ANY_PERMISSIONS_KEY, anyPerms, handler);
    }
    return {
      getHandler: () => handler,
      getClass: () => TestCtrl,
      switchToHttp: () => ({
        getRequest: () => ({
          staff: {
            staffId: 's1',
            email: 'staff@dsdukan.local',
            name: 'Staff',
            role: StaffRole.FINANCE,
            permissions: staffPerms,
          },
        }),
      }),
    } as never;
  }

  it('enforces OR semantics for @RequireAnyPermission and combined AND+OR constraints', () => {
    expect(
      guard.canActivate(
        mockContext(undefined, [Permission.USERS_VIEW, Permission.WALLET_ADJUST_BALANCE], [
          Permission.WALLET_ADJUST_BALANCE,
        ]),
      ),
    ).toBe(true);

    expect(() =>
      guard.canActivate(
        mockContext(undefined, [Permission.USERS_VIEW, Permission.WALLET_ADJUST_BALANCE], [
          Permission.ORDERS_VIEW,
        ]),
      ),
    ).toThrow(ForbiddenException);

    expect(() =>
      guard.canActivate(
        mockContext(
          [Permission.DASHBOARD_VIEW],
          [Permission.USERS_VIEW, Permission.WALLET_ADJUST_BALANCE],
          [Permission.WALLET_ADJUST_BALANCE],
        ),
      ),
    ).toThrow(ForbiddenException);

    expect(
      guard.canActivate(
        mockContext(
          [Permission.DASHBOARD_VIEW],
          [Permission.USERS_VIEW, Permission.WALLET_ADJUST_BALANCE],
          [Permission.DASHBOARD_VIEW, Permission.USERS_VIEW],
        ),
      ),
    ).toBe(true);
  });
});

describe('Users Module, Immutable Referrals & CRM RBAC (e2e)', () => {
  let ctx: TestApiContext;
  let usersService: UsersService;
  let userModel: Model<User>;
  let auditModel: Model<AdminAuditLog>;
  let financeCookie: string;
  let supportCookie: string;
  let operatorCookie: string;

  beforeAll(async () => {
    ctx = await createTestApiApp();
    usersService = ctx.app.get(UsersService);
    userModel = ctx.app.get<Model<User>>(getModelToken(User.name));
    auditModel = ctx.app.get<Model<AdminAuditLog>>(getModelToken(AdminAuditLog.name));
    await userModel.syncIndexes();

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

  it('registers user with 0.0000 walletBalance, unique referralCode, ACTIVE status, and expected Mongo indexes', async () => {
    const res = await usersService.registerOrLoad({
      telegramId: '1001',
      username: 'alice',
      firstName: 'Alice',
    });

    expect(res.isNew).toBe(true);
    expect(res.referralApplied).toBe(false);
    expect(res.user.telegramId).toBe('1001');
    expect(res.user.username).toBe('alice');
    expect(res.user.firstName).toBe('Alice');
    expect(res.user.walletBalance).toBe('0.0000');
    expect(res.user.referralCode).toMatch(/^[A-Z0-9]{6,}$/);
    expect(res.user.referredBy).toBeNull();
    expect(res.user.status).toBe(UserStatus.ACTIVE);
    expect(res.user.restrictionReason).toBeNull();
    expect(res.user.referralStats).toEqual({
      totalReferred: 0,
      qualifiedReferred: 0,
      totalEarned: '0.0000',
      pendingEarned: '0.0000',
    });

    const foundByTg = await usersService.findByTelegramId('1001');
    expect(foundByTg?.id).toBe(res.user.id);
    expect(await usersService.findByTelegramId('999999')).toBeNull();

    const indexes = await userModel.collection.indexes();
    const indexKeys = indexes.map((idx) => JSON.stringify(idx.key));
    expect(indexKeys).toContain(JSON.stringify({ telegramId: 1 }));
    expect(indexKeys).toContain(JSON.stringify({ referralCode: 1 }));
    expect(indexKeys).toContain(JSON.stringify({ referredBy: 1 }));
    expect(indexKeys).toContain(JSON.stringify({ status: 1, createdAt: -1 }));
  });

  it('attributes referral once on initial registration and keeps referrals immutable (Review Focus #2)', async () => {
    const alice = await usersService.findByTelegramId('1001');
    expect(alice).toBeTruthy();

    // Case-insensitive referral attribution on initial registration
    const bobReg = await usersService.registerOrLoad(
      { telegramId: '1002', username: 'bob' },
      alice!.referralCode.toLowerCase(),
    );
    expect(bobReg.isNew).toBe(true);
    expect(bobReg.referralApplied).toBe(true);
    expect(bobReg.user.referredBy).toBe(alice!.id);

    const aliceAfterBob = await usersService.findByTelegramId('1001');
    expect(aliceAfterBob?.referralStats.totalReferred).toBe(1);

    // Register Charlie with no referral
    const charlieReg = await usersService.registerOrLoad({
      telegramId: '1004',
      username: 'charlie',
    });
    expect(charlieReg.isNew).toBe(true);
    expect(charlieReg.user.referredBy).toBeNull();

    // Review Focus #2a: Repeat call for existing Bob with Charlie's code ignores overwrite
    const bobRepeat = await usersService.registerOrLoad(
      { telegramId: '1002' },
      charlieReg.user.referralCode,
    );
    expect(bobRepeat.isNew).toBe(false);
    expect(bobRepeat.referralApplied).toBe(false);
    expect(bobRepeat.user.referredBy).toBe(alice!.id);
    expect(bobRepeat.user.username).toBe('bob');

    const charlieAfterRepeat = await usersService.findByTelegramId('1004');
    expect(charlieAfterRepeat?.referralStats.totalReferred).toBe(0);

    // Review Focus #2b: Nonexistent code and self-referral keep referredBy === null
    const unknownCodeReg = await usersService.registerOrLoad(
      { telegramId: '1003' },
      'REF_DOES_NOT_EXIST',
    );
    expect(unknownCodeReg.isNew).toBe(true);
    expect(unknownCodeReg.referralApplied).toBe(false);
    expect(unknownCodeReg.user.referredBy).toBeNull();

    const selfRefAttempt = await usersService.registerOrLoad(
      { telegramId: '1004' },
      charlieReg.user.referralCode,
    );
    expect(selfRefAttempt.isNew).toBe(false);
    expect(selfRefAttempt.referralApplied).toBe(false);
    expect(selfRefAttempt.user.referredBy).toBeNull();

    const charlieAfterSelf = await usersService.findByTelegramId('1004');
    expect(charlieAfterSelf?.referralStats.totalReferred).toBe(0);

    // Concurrent /start race for same new telegramId handles E11000 and increments referrer only once
    const [r1, r2] = await Promise.all([
      usersService.registerOrLoad(
        { telegramId: '1005', username: 'dave' },
        charlieReg.user.referralCode,
      ),
      usersService.registerOrLoad(
        { telegramId: '1005', username: 'dave' },
        charlieReg.user.referralCode,
      ),
    ]);
    expect(r1.user.id).toBe(r2.user.id);
    expect(r1.user.referredBy).toBe(charlieReg.user.id);
    expect([r1.isNew, r2.isNew].filter(Boolean)).toHaveLength(1);
    expect([r1.referralApplied, r2.referralApplied].filter(Boolean)).toHaveLength(1);

    const charlieAfterRace = await usersService.findByTelegramId('1004');
    expect(charlieAfterRace?.referralStats.totalReferred).toBe(1);
  });

  it('enforces CRM RBAC (@RequireAnyPermission for FINANCE/SUPPORT, 403 for OPERATOR) and audits status updates', async () => {
    const bob = await usersService.findByTelegramId('1002');
    expect(bob).toBeTruthy();

    // OPERATOR has neither USERS_VIEW nor WALLET_ADJUST_BALANCE nor USERS_RESTRICT
    const opListRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/users',
      headers: { cookie: operatorCookie },
    });
    expect(opListRes.statusCode).toBe(403);

    // FINANCE has WALLET_ADJUST_BALANCE -> 200 on GET /users and GET /users/:id, 403 on PATCH /users/:id/status
    const finListRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/users?search=bob',
      headers: { cookie: financeCookie },
    });
    expect(finListRes.statusCode).toBe(200);
    const finListBody = finListRes.json() as {
      items: Array<{ id: string; telegramId: string }>;
      total: number;
    };
    expect(finListBody.total).toBe(1);
    expect(finListBody.items[0]?.id).toBe(bob!.id);

    const finDetailRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/users/${bob!.id}`,
      headers: { cookie: financeCookie },
    });
    expect(finDetailRes.statusCode).toBe(200);
    expect(finDetailRes.json().referrer?.telegramId).toBe('1001');
    expect(finDetailRes.json().orderStats).toEqual({
      completedOrders: 0,
      totalOrders: 0,
      netRevenueUsdt: '0.0000',
      netProfitUsdt: '0.0000',
    });

    // Seed completed + refunded orders for Bob and verify customer net profit aggregation
    const ordersCol = userModel.db.collection('orders');
    await ordersCol.insertMany([
      {
        orderCode: 'ORD-20261222-PROF01',
        idempotencyKey: 'user-prof-1',
        userId: new Types.ObjectId(bob!.id),
        productId: new Types.ObjectId(),
        packageId: new Types.ObjectId(),
        quantity: 2,
        refundedQuantity: 0,
        unitPrice: toDecimal128('10.0000'),
        unitCostPrice: toDecimal128('7.5000'),
        totalAmount: toDecimal128('20.0000'),
        refundedAmount: toDecimal128('0.0000'),
        fulfillmentMode: 'MANUAL_GROUP',
        status: 'COMPLETED',
        referralCommissionPaid: true,
        referralCommissionClawedBack: false,
        referralCommissionAmount: toDecimal128('0.2500'),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        orderCode: 'ORD-20261222-PROF02',
        idempotencyKey: 'user-prof-2',
        userId: new Types.ObjectId(bob!.id),
        productId: new Types.ObjectId(),
        packageId: new Types.ObjectId(),
        quantity: 1,
        refundedQuantity: 1,
        unitPrice: toDecimal128('5.0000'),
        unitCostPrice: toDecimal128('4.0000'),
        totalAmount: toDecimal128('5.0000'),
        refundedAmount: toDecimal128('5.0000'),
        fulfillmentMode: 'MANUAL_GROUP',
        status: 'REFUNDED',
        referralCommissionPaid: false,
        referralCommissionClawedBack: false,
        referralCommissionAmount: toDecimal128('0.0000'),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    const profDetailRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/users/${bob!.id}`,
      headers: { cookie: financeCookie },
    });
    expect(profDetailRes.statusCode).toBe(200);
    // Net Revenue = 20.0000, Cost = 15.0000, Referral = 0.2500 -> Net Profit = 4.7500
    expect(profDetailRes.json().orderStats).toEqual({
      completedOrders: 1,
      totalOrders: 2,
      netRevenueUsdt: '20.0000',
      netProfitUsdt: '4.7500',
    });

    const finRestrictRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/users/${bob!.id}/status`,
      headers: { cookie: financeCookie },
      payload: {
        status: UserStatus.RESTRICTED,
        restrictionReason: 'Finance should be forbidden',
      },
    });
    expect(finRestrictRes.statusCode).toBe(403);

    // SUPPORT has USERS_VIEW + USERS_RESTRICT -> 400 on missing reason, 200 on valid restriction + audit log
    const badReasonRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/users/${bob!.id}/status`,
      headers: { cookie: supportCookie },
      payload: { status: UserStatus.RESTRICTED },
    });
    expect(badReasonRes.statusCode).toBe(400);

    const restrictRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/users/${bob!.id}/status`,
      headers: { cookie: supportCookie },
      payload: {
        status: UserStatus.RESTRICTED,
        restrictionReason: 'Suspicious order velocity',
      },
    });
    expect(restrictRes.statusCode).toBe(200);
    expect(restrictRes.json().status).toBe(UserStatus.RESTRICTED);
    expect(restrictRes.json().restrictionReason).toBe('Suspicious order velocity');

    const auditEntry = await auditModel
      .findOne({ action: 'USER_STATUS_UPDATED', module: 'users', targetId: bob!.id })
      .lean();
    expect(auditEntry).toBeTruthy();
    expect((auditEntry?.beforeSnapshot as Record<string, unknown>)?.status).toBe(UserStatus.ACTIVE);
    expect((auditEntry?.afterSnapshot as Record<string, unknown>)?.status).toBe(
      UserStatus.RESTRICTED,
    );

    // Filter by status & negativeBalanceOnly
    await userModel.updateOne(
      { _id: bob!.id },
      { $set: { walletBalance: toDecimal128('-0.5000') } },
    );
    const negRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/users?status=${UserStatus.RESTRICTED}&negativeBalanceOnly=true`,
      headers: { cookie: supportCookie },
    });
    expect(negRes.statusCode).toBe(200);
    expect(negRes.json().total).toBe(1);
    expect(negRes.json().items[0]?.walletBalance).toBe('-0.5000');

    // Sort by wallet balance (numeric, not text order), applied before pagination
    const listSorted = async (query: string) =>
      ctx.app.inject({
        method: 'GET',
        url: `/api/v1/users?${query}`,
        headers: { cookie: supportCookie },
      });
    const balancesOf = (res: InjectResponse) =>
      (res.json().items as Array<{ walletBalance: string }>).map((u) => Number(u.walletBalance));
    const others = await userModel.find({ _id: { $ne: bob!.id } }).limit(2);
    expect(others.length).toBe(2);
    const originals = others.map((u) => u.walletBalance);
    await userModel.updateOne({ _id: others[0]!._id }, { walletBalance: toDecimal128('9.0000') });
    await userModel.updateOne({ _id: others[1]!._id }, { walletBalance: toDecimal128('100.0000') });

    const desc = balancesOf(await listSorted('sort=balance_desc&limit=100'));
    expect(desc.slice(0, 2)).toEqual([100, 9]);
    expect(desc).toEqual([...desc].sort((a, b) => b - a));
    const asc = balancesOf(await listSorted('sort=balance_asc&limit=100'));
    expect(asc).toEqual([...asc].sort((a, b) => a - b));
    expect(balancesOf(await listSorted('sort=balance_desc&limit=1&page=2'))).toEqual([9]);
    expect((await listSorted('sort=bogus')).statusCode).toBe(400);
    for (const [i, u] of others.entries()) {
      await userModel.updateOne({ _id: u._id }, { walletBalance: originals[i] });
    }

    // Reactivate clears restrictionReason
    const reactivateRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/users/${bob!.id}/status`,
      headers: { cookie: supportCookie },
      payload: { status: UserStatus.ACTIVE },
    });
    expect(reactivateRes.statusCode).toBe(200);
    expect(reactivateRes.json().status).toBe(UserStatus.ACTIVE);
    expect(reactivateRes.json().restrictionReason).toBeNull();

    // Monthly Leaderboard ranks customers by completed monthly spend, extracts UIDs, and supports VIP toggle
    const alice = await usersService.findByTelegramId('1001');
    const now = new Date();
    const currentMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    await ordersCol.insertOne({
      orderCode: 'ORD-20261222-ALICE01',
      idempotencyKey: 'user-lb-alice-1',
      userId: new Types.ObjectId(alice!.id),
      productId: new Types.ObjectId(),
      packageId: new Types.ObjectId(),
      quantity: 1,
      refundedQuantity: 0,
      unitPrice: toDecimal128('50.0000'),
      unitCostPrice: toDecimal128('40.0000'),
      totalAmount: toDecimal128('50.0000'),
      refundedAmount: toDecimal128('0.0000'),
      customerInputsPlain: { player_id: '5921590009' },
      fulfillmentMode: 'MANUAL_GROUP',
      status: 'COMPLETED',
      referralCommissionPaid: false,
      referralCommissionClawedBack: false,
      referralCommissionAmount: toDecimal128('0.0000'),
      createdAt: now,
      updatedAt: now,
    });

    const vipToggleRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/users/${alice!.id}/vip`,
      headers: { cookie: financeCookie },
      payload: { isVip: true },
    });
    expect(vipToggleRes.statusCode).toBe(200);
    expect(vipToggleRes.json().isVip).toBe(true);

    const lbRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/users/leaderboard?month=${currentMonth}`,
      headers: { cookie: financeCookie },
    });
    expect(lbRes.statusCode).toBe(200);
    const lb = lbRes.json();
    expect(lb.month).toBe(currentMonth);
    expect(lb.summary.totalCustomers).toBe(2);
    expect(lb.summary.vipCustomers).toBe(1);
    expect(lb.summary.totalRevenueUsdt).toBe('70.0000');
    expect(lb.summary.totalProfitUsdt).toBe('14.7500');
    expect(lb.summary.fulfilledOrders).toBe(2);
    expect(lb.items[0].rank).toBe(1);
    expect(lb.items[0].telegramId).toBe('1001');
    expect(lb.items[0].isVip).toBe(true);
    expect(lb.items[0].latestUid).toBe('5921590009');
    expect(lb.items[1].rank).toBe(2);
    expect(lb.items[1].telegramId).toBe('1002');

    // Verify GET /api/v1/users returns global wallet remaining & total customer spend summary
    await userModel.updateOne(
      { _id: alice!.id },
      { $set: { walletBalance: toDecimal128('125.7500') } },
    );
    const summaryListRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/users?search=alice',
      headers: { cookie: financeCookie },
    });
    expect(summaryListRes.statusCode).toBe(200);
    const summaryBody = summaryListRes.json() as {
      total: number;
      summary: {
        totalWalletBalanceUsdt: string;
        totalCustomerSpendUsdt: string;
        totalUsersCount: number;
        fundedUsersCount: number;
        negativeBalanceUsersCount: number;
        completedOrdersCount: number;
        spendingUsersCount: number;
      };
    };
    expect(summaryBody.total).toBe(1);
    // Alice: 125.7500, Bob: -0.5000, others: 0.0000 -> 125.2500
    expect(summaryBody.summary.totalWalletBalanceUsdt).toBe('125.2500');
    // Alice: 50.0000 completed + Bob: 20.0000 completed + 5.0000 refunded (net 0) -> 70.0000
    expect(summaryBody.summary.totalCustomerSpendUsdt).toBe('70.0000');
    expect(summaryBody.summary.totalUsersCount).toBe(5);
    expect(summaryBody.summary.fundedUsersCount).toBe(1);
    expect(summaryBody.summary.negativeBalanceUsersCount).toBe(1);
    expect(summaryBody.summary.completedOrdersCount).toBe(2);
    expect(summaryBody.summary.spendingUsersCount).toBe(2);
  });
});
