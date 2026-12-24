import {
  DepositExceptionCode,
  DepositMethod,
  DepositStatus,
  StaffRole,
  UserStatus,
  WalletReferenceType,
  WalletTxType,
} from '@dsdukan/shared';
import {
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Model, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdminAuditLog } from '../src/modules/audit/schemas/admin-audit-log.schema';
import { CUSTOMER_COPY } from '../src/modules/notifications/customer-copy';
import { InMemoryNotificationTransport } from '../src/modules/notifications/notifications.service';
import { NOTIFICATION_TRANSPORT } from '../src/modules/notifications/notifications.types';
import { PaymentsService } from '../src/modules/payments/payments.service';
import { Deposit } from '../src/modules/payments/schemas/deposit.schema';
import { SettingsService } from '../src/modules/settings/settings.service';
import { StaffService } from '../src/modules/staff/staff.service';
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

describe('Payments Core: Deposits Schema, Replay Locks, ACID Credit Engine & RBAC Admin API (e2e)', () => {
  let ctx: TestApiContext;
  let paymentsService: PaymentsService;
  let usersService: UsersService;
  let walletService: WalletService;
  let settingsService: SettingsService;
  let notificationTransport: InMemoryNotificationTransport;
  let depositModel: Model<Deposit>;
  let walletTxModel: Model<WalletTransaction>;
  let auditModel: Model<AdminAuditLog>;

  let superAdminCookie: string;
  let financeCookie: string;
  let managerCookie: string;
  let operatorCookie: string;
  let supportCookie: string;

  const seedActor = { staffId: 'seed', staffEmail: 'seed@dsdukan.local' };

  beforeAll(async () => {
    ctx = await createTestApiApp();
    paymentsService = ctx.app.get(PaymentsService);
    usersService = ctx.app.get(UsersService);
    walletService = ctx.app.get(WalletService);
    settingsService = ctx.app.get(SettingsService);
    notificationTransport = ctx.app.get<InMemoryNotificationTransport>(NOTIFICATION_TRANSPORT);
    depositModel = ctx.app.get<Model<Deposit>>(getModelToken(Deposit.name));
    walletTxModel = ctx.app.get<Model<WalletTransaction>>(getModelToken(WalletTransaction.name));
    auditModel = ctx.app.get<Model<AdminAuditLog>>(getModelToken(AdminAuditLog.name));

    await Promise.all([depositModel.syncIndexes(), walletTxModel.syncIndexes()]);

    const staffService = ctx.app.get(StaffService);
    const staffConfigs = [
      {
        email: 'pay-super@dsdukan.local',
        name: 'Pay Super',
        password: 'SuperPassword123!',
        role: StaffRole.SUPER_ADMIN,
      },
      {
        email: 'pay-fin@dsdukan.local',
        name: 'Pay Finance',
        password: 'FinancePassword123!',
        role: StaffRole.FINANCE,
      },
      {
        email: 'pay-mgr@dsdukan.local',
        name: 'Pay Manager',
        password: 'ManagerPassword123!',
        role: StaffRole.MANAGER,
      },
      {
        email: 'pay-op@dsdukan.local',
        name: 'Pay Operator',
        password: 'OperatorPassword123!',
        role: StaffRole.OPERATOR,
      },
      {
        email: 'pay-sup@dsdukan.local',
        name: 'Pay Support',
        password: 'SupportPassword123!',
        role: StaffRole.SUPPORT,
      },
    ];

    for (const cfg of staffConfigs) {
      await staffService.create(
        {
          ...cfg,
          customPermissions: [],
          isActive: true,
        },
        seedActor,
      );
    }

    const login = async (email: string, password: string): Promise<string> => {
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email, password },
      });
      expect(res.statusCode).toBe(200);
      return getCookieHeader(res);
    };

    superAdminCookie = await login('pay-super@dsdukan.local', 'SuperPassword123!');
    financeCookie = await login('pay-fin@dsdukan.local', 'FinancePassword123!');
    managerCookie = await login('pay-mgr@dsdukan.local', 'ManagerPassword123!');
    operatorCookie = await login('pay-op@dsdukan.local', 'OperatorPassword123!');
    supportCookie = await login('pay-sup@dsdukan.local', 'SupportPassword123!');
  });

  afterAll(async () => {
    await ctx?.close();
  });

  it('creates multiple PENDING deposits without sparse-unique collisions and generates unique DEP-<6 HEX> codes', async () => {
    const indexes = await depositModel.collection.indexes();
    const indexKeys = indexes.map((idx) => idx.key);
    expect(indexKeys).toEqual(
      expect.arrayContaining([
        { depositCode: 1 },
        { providerTxId: 1 },
        { providerOrderId: 1 },
        { txHash: 1 },
        { userId: 1, createdAt: -1 },
        { status: 1, method: 1, expiresAt: 1 },
      ]),
    );

    const { user } = await usersService.registerOrLoad({
      telegramId: '300101',
      username: 'pay_user_1',
    });

    const d1 = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BINANCE_PAY_RO,
    });
    const d2 = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BYBIT_PAY_RO,
      requestedAmount: '25.50',
    });
    const d3 = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BEP20_USDT,
    });

    expect(d1.depositCode).toMatch(/^DEP-[0-9A-F]{6}$/);
    expect(d2.depositCode).toMatch(/^DEP-[0-9A-F]{6}$/);
    expect(d3.depositCode).toMatch(/^DEP-[0-9A-F]{6}$/);
    expect(new Set([d1.depositCode, d2.depositCode, d3.depositCode]).size).toBe(3);

    expect(d1.status).toBe(DepositStatus.PENDING);
    expect(d1.creditedAmount).toBe('0.0000');
    expect(d1.requestedAmount).toBeNull();
    expect(d1.expiresAt).not.toBeNull();
    expect(d2.requestedAmount).toBe('25.5000');
    expect(d2.expiresAt).not.toBeNull();
    expect(d3.expiresAt).not.toBeNull();
    expect(d3.network).toBe('BSC');

    // Sparse-unique fields MUST be completely omitted on raw MongoDB documents when unset.
    const rawDoc = await depositModel.collection.findOne({ _id: new Types.ObjectId(d1.id) });
    expect(rawDoc).not.toBeNull();
    expect('providerTxId' in rawDoc!).toBe(false);
    expect('providerOrderId' in rawDoc!).toBe(false);
    expect('txHash' in rawDoc!).toBe(false);
  });

  it('rejects createDepositIntent cleanly for RESTRICTED, BLOCKED, or maintenanceMode === true with zero persisted deposit', async () => {
    const { user } = await usersService.registerOrLoad({
      telegramId: '300102',
      username: 'pay_guarded_user',
    });

    await usersService.updateStatus(
      user.id,
      { status: UserStatus.RESTRICTED, restrictionReason: 'Chargeback review' },
      seedActor,
    );
    await expect(
      paymentsService.createDepositIntent({
        userId: user.id,
        method: DepositMethod.BINANCE_PAY_RO,
      }),
    ).rejects.toThrow(ForbiddenException);

    await usersService.updateStatus(
      user.id,
      { status: UserStatus.BLOCKED, restrictionReason: 'Banned account' },
      seedActor,
    );
    await expect(
      paymentsService.createDepositIntent({
        userId: user.id,
        method: DepositMethod.BYBIT_PAY_RO,
      }),
    ).rejects.toThrow(ForbiddenException);

    await usersService.updateStatus(user.id, { status: UserStatus.ACTIVE }, seedActor);
    await settingsService.updateSettings(
      { maintenanceMode: true, maintenanceMessage: 'Scheduled wallet upgrade' },
      seedActor,
    );
    await expect(
      paymentsService.createDepositIntent({
        userId: user.id,
        method: DepositMethod.BEP20_USDT,
      }),
    ).rejects.toThrow(ServiceUnavailableException);

    await settingsService.updateSettings({ maintenanceMode: false }, seedActor);
    expect(await depositModel.countDocuments({ userId: new Types.ObjectId(user.id) })).toBe(0);
  });

  it('credits deposit atomically, settles negative balance with 4-decimal truncation, writes wallet_transactions, and escapes customer copy', async () => {
    notificationTransport.clear();

    const { user } = await usersService.registerOrLoad({
      telegramId: '300103',
      username: 'neg_balance_user',
    });

    await walletService.adminAdjust(
      {
        userId: user.id,
        direction: 'DEBIT',
        amount: '0.2500',
        idempotencyKey: 'pay-core-neg-seed-1',
        note: 'Referral clawback simulation',
      },
      seedActor,
    );
    expect((await usersService.findById(user.id)).walletBalance).toBe('-0.2500');
    notificationTransport.clear();

    const pending = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BINANCE_PAY_RO,
    });

    const creditRes = await paymentsService.creditDepositAtomically({
      depositId: pending.id,
      creditedAmount: '5.12349',
      providerTxId: 'BINANCE-TX-300103',
      providerOrderId: 'BINANCE-ORD-300103',
      senderAccountId: '99887766',
      providerTimestamp: new Date('2026-12-05T08:00:00Z'),
    });

    expect(creditRes.newlyCredited).toBe(true);
    expect(creditRes.deposit.status).toBe(DepositStatus.VERIFIED_CREDITED);
    expect(creditRes.deposit.creditedAmount).toBe('5.1234');
    expect(creditRes.deposit.verifiedAt).not.toBeNull();
    expect(creditRes.balanceAfter).toBe('4.8734');
    expect((await usersService.findById(user.id)).walletBalance).toBe('4.8734');

    const ledgerTx = await walletTxModel
      .findOne({ idempotencyKey: `dep_credit:${pending.id}` })
      .exec();
    expect(ledgerTx).not.toBeNull();
    expect(ledgerTx!.type).toBe(WalletTxType.DEPOSIT);
    expect(ledgerTx!.referenceType).toBe(WalletReferenceType.DEPOSIT);
    expect(ledgerTx!.referenceId).toBe(pending.id);

    const jobs = notificationTransport.getJobs();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.chatId).toBe('300103');
    expect(jobs[0]!.html).toContain(pending.depositCode);
    expect(jobs[0]!.html).toContain('5.1234 USDT');
    expect(jobs[0]!.html).toContain('4.8734 USDT');

    // Verify customer copy updates & HTML escaping
    expect(CUSTOMER_COPY.restricted('<script>alert(1)</script>')).toContain(
      'Your account is currently unable to place orders or deposits.',
    );
    expect(CUSTOMER_COPY.restricted('<script>alert(1)</script>')).toContain(
      '&lt;script&gt;alert(1)&lt;/script&gt;',
    );
    expect(
      CUSTOMER_COPY.depositException({
        depositCode: 'DEP-112233',
        method: DepositMethod.BEP20_USDT,
        exceptionCode: DepositExceptionCode.NON_USDT_ASSET,
        observedAmount: '10.0000',
        reason: 'Wrong <token> & contract',
      }),
    ).toContain('Wrong &lt;token&gt; &amp; contract');
    expect(
      CUSTOMER_COPY.depositRejected({
        depositCode: 'DEP-112233',
        method: DepositMethod.BYBIT_PAY_RO,
        reason: 'Expired & invalid <tx>',
      }),
    ).toContain('Expired &amp; invalid &lt;tx&gt;');
  });

  it('prevents double-credit under parallel concurrent calls to creditDepositAtomically and reconcileDeposit', async () => {
    notificationTransport.clear();
    const { user } = await usersService.registerOrLoad({
      telegramId: '300104',
      username: 'race_user',
    });

    const d1 = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BYBIT_PAY_RO,
    });

    const creditResults = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        paymentsService.creditDepositAtomically({
          depositId: d1.id,
          creditedAmount: '10.0000',
          providerTxId: 'BYBIT-RACE-TX-1',
          senderAccountId: `sender-${idx}`,
        }),
      ),
    );

    const newlyCreditedCount = creditResults.filter((r) => r.newlyCredited).length;
    expect(newlyCreditedCount).toBe(1);
    expect((await usersService.findById(user.id)).walletBalance).toBe('10.0000');
    expect(
      await walletTxModel.countDocuments({ idempotencyKey: `dep_credit:${d1.id}` }),
    ).toBe(1);
    expect(notificationTransport.getJobs()).toHaveLength(1);

    // Parallel reconcileDeposit race on another deposit
    const d2 = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BINANCE_PAY_RO,
    });
    await paymentsService.recordDepositException({
      depositId: d2.id,
      exceptionCode: DepositExceptionCode.EXPIRED_LOOKBACK,
      exceptionReason: '25h old transfer',
      observedAmount: '7.5000',
    });

    const settled = await Promise.allSettled(
      Array.from({ length: 4 }, () =>
        paymentsService.reconcileDeposit(
          d2.id,
          { action: 'CREDIT', amount: '7.5000', note: 'Parallel finance credit check' },
          seedActor,
        ),
      ),
    );

    const fulfilled = settled.filter((r) => r.status === 'fulfilled');
    const rejected = settled.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(3);
    for (const r of rejected) {
      if (r.status === 'rejected') {
        expect(r.reason).toBeInstanceOf(ConflictException);
      }
    }
    expect((await usersService.findById(user.id)).walletBalance).toBe('17.5000');
    expect(
      await auditModel.countDocuments({
        module: 'payments',
        action: 'DEPOSIT_RECONCILED_CREDIT',
        targetId: d2.id,
      }),
    ).toBe(1);
  });

  it('enforces global unique sparse replay locks on providerTxId, providerOrderId, and lowercased txHash', async () => {
    const { user: userA } = await usersService.registerOrLoad({
      telegramId: '300105',
      username: 'replay_a',
    });
    const { user: userB } = await usersService.registerOrLoad({
      telegramId: '300106',
      username: 'replay_b',
    });

    const aBinance = await paymentsService.createDepositIntent({
      userId: userA.id,
      method: DepositMethod.BINANCE_PAY_RO,
    });
    const hashMixed = '0x' + 'AbCdEf01'.repeat(8);
    const aBep20 = await paymentsService.createDepositIntent({
      userId: userA.id,
      method: DepositMethod.BEP20_USDT,
    });

    await paymentsService.creditDepositAtomically({
      depositId: aBinance.id,
      creditedAmount: '12.0000',
      providerTxId: 'LOCK-TX-900',
      providerOrderId: 'LOCK-ORD-900',
    });
    await paymentsService.creditDepositAtomically({
      depositId: aBep20.id,
      creditedAmount: '20.0000',
      txHash: hashMixed,
    });

    // User B tries to claim duplicate providerTxId
    const b1 = await paymentsService.createDepositIntent({
      userId: userB.id,
      method: DepositMethod.BYBIT_PAY_RO,
    });
    await expect(
      paymentsService.creditDepositAtomically({
        depositId: b1.id,
        creditedAmount: '12.0000',
        providerTxId: 'LOCK-TX-900',
      }),
    ).rejects.toThrow(ConflictException);

    // User B tries to claim duplicate providerOrderId
    const b2 = await paymentsService.createDepositIntent({
      userId: userB.id,
      method: DepositMethod.BINANCE_PAY_RO,
    });
    await expect(
      paymentsService.creditDepositAtomically({
        depositId: b2.id,
        creditedAmount: '12.0000',
        providerOrderId: 'LOCK-ORD-900',
      }),
    ).rejects.toThrow(ConflictException);

    // User B tries to claim duplicate txHash in different casing
    const b3 = await paymentsService.createDepositIntent({
      userId: userB.id,
      method: DepositMethod.BEP20_USDT,
    });
    await expect(
      paymentsService.creditDepositAtomically({
        depositId: b3.id,
        creditedAmount: '20.0000',
        txHash: hashMixed.toUpperCase().replace('0X', '0x'),
      }),
    ).rejects.toThrow(ConflictException);

    expect((await usersService.findById(userB.id)).walletBalance).toBe('0.0000');
    expect((await paymentsService.findById(b1.id)).status).toBe(DepositStatus.PENDING);
    expect((await paymentsService.findById(b2.id)).status).toBe(DepositStatus.PENDING);
    expect((await paymentsService.findById(b3.id)).status).toBe(DepositStatus.PENDING);
  });

  it('expires stale PENDING Binance deposits without expiring Bybit/BEP20 or fresh Binance deposits', async () => {
    const { user } = await usersService.registerOrLoad({
      telegramId: '300107',
      username: 'expiry_user',
    });
    const oldTime = new Date(Date.now() - 3 * 3_600_000);
    const now = new Date();

    const staleBinance = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BINANCE_PAY_RO,
      now: oldTime,
    });
    const freshBinance = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BINANCE_PAY_RO,
      now,
    });
    const oldBybit = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BYBIT_PAY_RO,
      now: oldTime,
    });

    const modified = await paymentsService.expireStaleBinanceDeposits(now);
    expect(modified).toBeGreaterThanOrEqual(1);

    expect((await paymentsService.findById(staleBinance.id)).status).toBe(DepositStatus.EXPIRED);
    expect((await paymentsService.findById(freshBinance.id)).status).toBe(DepositStatus.PENDING);
    expect((await paymentsService.findById(oldBybit.id)).status).toBe(DepositStatus.PENDING);
  });

  it('enforces RBAC on /api/v1/payments/deposits*, supports filters/summary, and audit-logs reconcile and recheck', async () => {
    const { user } = await usersService.registerOrLoad({
      telegramId: '300108',
      username: 'rbac_payments_customer',
    });

    const excCreditDeposit = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BINANCE_PAY_RO,
    });
    await paymentsService.recordDepositException({
      depositId: excCreditDeposit.id,
      exceptionCode: DepositExceptionCode.BELOW_MIN_DEPOSIT,
      exceptionReason: 'Arrived 0.8500 below min 1.0000',
      observedAmount: '0.8500',
      senderAccountId: '44556677',
      providerMeta: { source: 'binance_poll' },
    });

    const excRejectDeposit = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BEP20_USDT,
    });
    const rejectHash = '0x' + 'deadbeef'.repeat(8);
    await paymentsService.recordDepositException({
      depositId: excRejectDeposit.id,
      exceptionCode: DepositExceptionCode.NON_USDT_ASSET,
      exceptionReason: 'Sent BUSD instead of BSC-USD',
      observedAmount: '50.0000',
      txHash: rejectHash,
      tokenContract: '0xe9e7cea3dedca5984780bafc599bd69add087d56',
    });

    // Unauthenticated -> 401
    const unauthRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/payments/deposits',
    });
    expect(unauthRes.statusCode).toBe(401);

    // MANAGER, OPERATOR, SUPPORT -> 403 on all payment endpoints
    for (const cookie of [managerCookie, operatorCookie, supportCookie]) {
      expect(
        (
          await ctx.app.inject({
            method: 'GET',
            url: '/api/v1/payments/deposits',
            headers: { cookie },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await ctx.app.inject({
            method: 'GET',
            url: `/api/v1/payments/deposits/${excCreditDeposit.id}`,
            headers: { cookie },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await ctx.app.inject({
            method: 'POST',
            url: `/api/v1/payments/deposits/${excCreditDeposit.id}/reconcile`,
            headers: { cookie },
            payload: { action: 'CREDIT', amount: '0.8500', note: 'Unauthorized try' },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await ctx.app.inject({
            method: 'POST',
            url: `/api/v1/payments/deposits/${excCreditDeposit.id}/recheck`,
            headers: { cookie },
          })
        ).statusCode,
      ).toBe(403);
    }

    // SUPER_ADMIN and FINANCE can list and inspect
    const listRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/payments/deposits?status=EXCEPTION&search=${encodeURIComponent(rejectHash.toUpperCase())}`,
      headers: { cookie: superAdminCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listJson = listRes.json() as {
      items: Array<{ id: string; txHash: string | null }>;
      total: number;
      summary: {
        pending: number;
        confirming: number;
        exception: number;
        verifiedCredited: number;
        expired: number;
        totalVerifiedUsdt: string;
      };
    };
    expect(listJson.total).toBe(1);
    expect(listJson.items[0]!.id).toBe(excRejectDeposit.id);
    expect(listJson.items[0]!.txHash).toBe(rejectHash);
    expect(listJson.summary.exception).toBeGreaterThanOrEqual(2);
    expect(listJson.summary.verifiedCredited).toBeGreaterThanOrEqual(4);

    // Search by username & senderAccountId
    const byUsername = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/payments/deposits?search=rbac_payments_customer',
      headers: { cookie: financeCookie },
    });
    expect(byUsername.statusCode).toBe(200);
    expect((byUsername.json() as { total: number }).total).toBe(2);

    // Detail endpoint
    const detailRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/payments/deposits/${excCreditDeposit.id}`,
      headers: { cookie: financeCookie },
    });
    expect(detailRes.statusCode).toBe(200);
    expect((detailRes.json() as { providerMeta: unknown }).providerMeta).toMatchObject({
      source: 'binance_poll',
    });

    // FINANCE reconciles CREDIT
    notificationTransport.clear();
    const creditHttpRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/payments/deposits/${excCreditDeposit.id}/reconcile`,
      headers: { cookie: financeCookie },
      payload: {
        action: 'CREDIT',
        amount: '0.8500',
        note: 'Manual approval of sub-min Binance transfer',
      },
    });
    expect(creditHttpRes.statusCode).toBe(200);
    const creditedDetail = creditHttpRes.json() as {
      status: DepositStatus;
      creditedAmount: string;
      reconciledByStaffId: string | null;
    };
    expect(creditedDetail.status).toBe(DepositStatus.VERIFIED_CREDITED);
    expect(creditedDetail.creditedAmount).toBe('0.8500');
    expect(creditedDetail.reconciledByStaffId).not.toBeNull();
    expect((await usersService.findById(user.id)).walletBalance).toBe('0.8500');

    const creditAudit = await auditModel
      .findOne({
        module: 'payments',
        action: 'DEPOSIT_RECONCILED_CREDIT',
        targetId: excCreditDeposit.id,
      })
      .exec();
    expect(creditAudit).not.toBeNull();

    // Re-reconciling already VERIFIED_CREDITED deposit returns 409
    const doubleCreditRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/payments/deposits/${excCreditDeposit.id}/reconcile`,
      headers: { cookie: superAdminCookie },
      payload: {
        action: 'CREDIT',
        amount: '0.8500',
        note: 'Second reconcile attempt',
      },
    });
    expect(doubleCreditRes.statusCode).toBe(409);

    // FINANCE reconciles MARK_EXPIRED (ignoring extraneous amount)
    const rejectHttpRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/payments/deposits/${excRejectDeposit.id}/reconcile`,
      headers: { cookie: financeCookie },
      payload: {
        action: 'MARK_EXPIRED',
        amount: '99.0000',
        note: 'Dismissed wrong asset BUSD transfer',
      },
    });
    expect(rejectHttpRes.statusCode).toBe(200);
    const rejectedDetail = rejectHttpRes.json() as {
      status: DepositStatus;
      creditedAmount: string;
    };
    expect(rejectedDetail.status).toBe(DepositStatus.EXPIRED);
    expect(rejectedDetail.creditedAmount).toBe('0.0000');

    const rejectAudit = await auditModel
      .findOne({
        module: 'payments',
        action: 'DEPOSIT_RECONCILED_REJECTED',
        targetId: excRejectDeposit.id,
      })
      .exec();
    expect(rejectAudit).not.toBeNull();

    const postReconcileJobs = notificationTransport.getJobs();
    expect(postReconcileJobs.some((j) => j.html.includes('0.8500 USDT'))).toBe(true);
    expect(
      postReconcileJobs.some((j) => j.html.includes('Dismissed wrong asset BUSD transfer')),
    ).toBe(true);

    // FINANCE invokes recheck -> 200 and records DEPOSIT_RECHECKED audit log
    const recheckRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/payments/deposits/${excRejectDeposit.id}/recheck`,
      headers: { cookie: financeCookie },
    });
    expect(recheckRes.statusCode).toBe(200);
    const recheckAudit = await auditModel
      .findOne({
        module: 'payments',
        action: 'DEPOSIT_RECHECKED',
        targetId: excRejectDeposit.id,
      })
      .exec();
    expect(recheckAudit).not.toBeNull();

    // Additional filters, listUserDeposits, validation errors, and immutability guards
    const userPage = await paymentsService.listUserDeposits(user.id, 1, 1);
    expect(userPage.total).toBe(2);
    expect(userPage.items).toHaveLength(1);
    expect(userPage.summary.verifiedCredited).toBe(1);
    expect(userPage.summary.expired).toBe(1);
    expect(userPage.summary.totalVerifiedUsdt).toBe('0.8500');

    const byTgAndMethod = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/payments/deposits?search=300108&method=${DepositMethod.BEP20_USDT}&exceptionCode=${DepositExceptionCode.NON_USDT_ASSET}`,
      headers: { cookie: financeCookie },
    });
    expect(byTgAndMethod.statusCode).toBe(200);
    expect((byTgAndMethod.json() as { total: number }).total).toBe(1);

    expect(
      (
        await ctx.app.inject({
          method: 'GET',
          url: '/api/v1/payments/deposits?status=BOGUS',
          headers: { cookie: financeCookie },
        })
      ).statusCode,
    ).toBe(400);

    expect(
      (
        await ctx.app.inject({
          method: 'GET',
          url: `/api/v1/payments/deposits/${new Types.ObjectId().toString()}`,
          headers: { cookie: financeCookie },
        })
      ).statusCode,
    ).toBe(404);

    // Re-marking an already EXPIRED deposit as MARK_EXPIRED returns 409
    expect(
      (
        await ctx.app.inject({
          method: 'POST',
          url: `/api/v1/payments/deposits/${excRejectDeposit.id}/reconcile`,
          headers: { cookie: financeCookie },
          payload: { action: 'MARK_EXPIRED', note: 'Duplicate mark expired attempt' },
        })
      ).statusCode,
    ).toBe(409);

    // Recording exception on an already VERIFIED_CREDITED deposit rejects with 409
    await expect(
      paymentsService.recordDepositException({
        depositId: excCreditDeposit.id,
        exceptionCode: DepositExceptionCode.OTHER,
        exceptionReason: 'Cannot downgrade credited deposit',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('clears reconciledByStaffId, exceptionCode, exceptionReason, and stale providerMeta.reconciliationAction on automated creditDepositAtomically while keeping manual Finance reconcile unchanged', async () => {
    const { user } = await usersService.registerOrLoad({
      telegramId: '300109',
      username: 'clear_stale_reconcile',
    });

    const automatedTarget = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BINANCE_PAY_RO,
    });
    await paymentsService.recordDepositException({
      depositId: automatedTarget.id,
      exceptionCode: DepositExceptionCode.BELOW_MIN_DEPOSIT,
      exceptionReason: 'Stale exception reason',
      observedAmount: '0.5000',
    });
    await paymentsService.reconcileDeposit(
      automatedTarget.id,
      { action: 'MARK_EXPIRED', note: 'Finance dismissed first' },
      seedActor,
    );

    const autoCredited = await paymentsService.creditDepositAtomically({
      depositId: automatedTarget.id,
      creditedAmount: '5.0000',
      providerTxId: 'AUTO-CLEAR-TX-1',
      providerOrderId: 'AUTO-CLEAR-ORD-1',
    });
    expect(autoCredited.newlyCredited).toBe(true);

    const autoDetail = await paymentsService.findById(automatedTarget.id);
    expect(autoDetail.status).toBe(DepositStatus.VERIFIED_CREDITED);
    expect(autoDetail.reconciledByStaffId).toBeNull();
    expect(autoDetail.exceptionCode).toBeNull();
    expect(autoDetail.exceptionReason).toBeNull();
    expect(autoDetail.providerMeta?.reconciliationAction).toBeUndefined();
    expect('reconciliationAction' in (autoDetail.providerMeta ?? {})).toBe(false);

    // Manual Finance reconcile preserves reconciledByStaffId, reconciliationAction, and historical exceptionCode
    const manualTarget = await paymentsService.createDepositIntent({
      userId: user.id,
      method: DepositMethod.BYBIT_PAY_RO,
    });
    await paymentsService.recordDepositException({
      depositId: manualTarget.id,
      exceptionCode: DepositExceptionCode.EXPIRED_LOOKBACK,
      exceptionReason: 'Manual reconcile keeps historical exception',
      observedAmount: '7.0000',
    });
    const manualCredited = await paymentsService.reconcileDeposit(
      manualTarget.id,
      { action: 'CREDIT', amount: '7.0000', note: 'Approved by Finance' },
      seedActor,
    );
    expect(manualCredited.reconciledByStaffId).toBe(seedActor.staffId);
    expect(manualCredited.exceptionCode).toBe(DepositExceptionCode.EXPIRED_LOOKBACK);
    expect(manualCredited.providerMeta?.reconciliationAction).toBe('CREDIT');
  });
});
