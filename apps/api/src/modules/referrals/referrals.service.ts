import { createHash, randomBytes } from 'node:crypto';
import {
  addUsdt,
  compareUsdt,
  computeOrderNetProfit,
  computeReferralCommission,
  formatUsdt4,
  getReferralTier,
  OrderStatus,
  REFERRAL_TIERS,
  ReferralCommissionStatus,
  subUsdt,
  UserStatus,
  WalletReferenceType,
  WalletTxType,
} from '@dsdukan/shared';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, FilterQuery, Model, Types } from 'mongoose';
import { fromDecimal128, toDecimal128 } from '../../common/db/decimal128.util';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import { CUSTOMER_COPY } from '../notifications/customer-copy';
import { NotificationsService } from '../notifications/notifications.service';
import { Order, OrderDocument } from '../orders/schemas/order.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { WalletTransaction, WalletTransactionDocument } from '../wallet/schemas/wallet-transaction.schema';
import { WalletService } from '../wallet/wallet.service';

export const WEEKLY_REFERRAL_PAYOUT_LABEL = 'Weekly · Mondays 00:00 UTC';

export interface AdminReferralsQuery {
  search?: string;
  tier?: number;
  hasReferralsOnly?: boolean;
  sortBy?: 'earned' | 'pending' | 'qualified' | 'total' | 'recent';
  page?: number;
  limit?: number;
}

export interface AdminReferralUplineView {
  id: string;
  telegramId: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  referralCode: string;
  status: UserStatus;
}

export interface AdminReferrerRowView {
  id: string;
  telegramId: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  referralCode: string;
  status: UserStatus;
  referralCommissionRestricted: boolean;
  referralCommissionRestrictedReason: string | null;
  totalReferred: number;
  qualifiedReferred: number;
  totalEarned: string;
  pendingEarned: string;
  tier: {
    tier: number;
    name: string;
    emoji: string;
    ratePct: number;
  };
  upline: AdminReferralUplineView | null;
  createdAt: Date;
  lastActiveAt: Date;
}

export interface AdminReferralsSummary {
  totalReferrers: number;
  totalReferredUsers: number;
  totalQualifiedReferrals: number;
  totalCommissionPaidUsdt: string;
  totalCommissionPendingUsdt: string;
  pendingOrderCount: number;
  totalClawbacksUsdt: string;
  payoutSchedule: string;
}

export interface WeeklyReferralDistributionResult {
  batchCode: string;
  distributedAt: Date;
  paidReferrers: number;
  paidOrders: number;
  totalDistributedUsdt: string;
  skippedRestrictedReferrers: number;
}

export interface AdminReferralsPageResult {
  summary: AdminReferralsSummary;
  items: AdminReferrerRowView[];
  total: number;
  page: number;
  limit: number;
}

export interface AdminReferredMemberView {
  id: string;
  telegramId: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  referralCode: string;
  status: UserStatus;
  isQualified: boolean;
  qualifiedAt: Date | null;
  completedOrders: number;
  commissionEarned: string;
  commissionPending: string;
  joinedAt: Date;
}

export interface AdminReferralLedgerEntryView {
  id: string;
  txCode: string;
  type: WalletTxType;
  amount: string;
  balanceAfter: string;
  referenceId: string;
  note: string;
  createdAt: Date;
}

export interface AdminReferralTreeResult {
  referrer: AdminReferrerRowView;
  referredUsers: {
    items: AdminReferredMemberView[];
    total: number;
    page: number;
    limit: number;
  };
  recentLedger: AdminReferralLedgerEntryView[];
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface CreditCommissionInput {
  orderId: string;
  buyerUserId: string;
  orderTotalAmount: string;
  orderCostAmount?: string;
  referralCommissionEnabled: boolean;
}

export interface CreditCommissionResult {
  commissionAmount: string;
  ratePct: number;
  tierName: string | null;
  referrerId: string | null;
  status: ReferralCommissionStatus;
  pendingTotalAfter?: string;
}

export interface ClawbackOrderInput {
  orderId: string;
  buyerUserId: string;
  refundAmount: string;
  refundCostAmount?: string;
  ratePct?: number;
  refundSeq: string;
  alreadyPaid: boolean;
  commissionStatus?: ReferralCommissionStatus;
  pendingCommissionAmount?: string;
  isFullRefund?: boolean;
  referrerId?: string | null;
}

export interface ClawbackOrderResult {
  clawbackAmount: string;
  pendingReducedAmount: string;
  referrerId: string | null;
}

function generateWeeklyBatchCode(now: Date): string {
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const suffix = randomBytes(2).toString('hex').toUpperCase();
  return `WREF-${yyyy}${mm}${dd}-${suffix}`;
}

@Injectable()
export class ReferralsService {
  private readonly logger = new Logger(ReferralsService.name);

  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly walletService: WalletService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
    @Optional() @InjectModel(Order.name) private readonly orderModel?: Model<OrderDocument>,
    @Optional()
    @InjectModel(WalletTransaction.name)
    private readonly walletTxModel?: Model<WalletTransactionDocument>,
    @Optional() private readonly auditService?: AuditService,
    @Optional() private readonly notificationsService?: NotificationsService,
  ) {}

  private computePositiveProfit(sellAmount: string, costAmount: string, label: string): string {
    try {
      if (compareUsdt(sellAmount, '0.0000') < 0 || compareUsdt(costAmount, '0.0000') < 0) {
        throw new Error('Negative amount');
      }
      return computeOrderNetProfit(sellAmount, costAmount);
    } catch {
      throw new BadRequestException(`Invalid ${label} USDT amount`);
    }
  }

  private computePositiveCommission(
    profitAmount: string,
    ratePct: number,
    label: string,
  ): string | null {
    let computed: string;
    try {
      computed = computeReferralCommission(profitAmount, ratePct);
    } catch {
      throw new BadRequestException(`Invalid ${label} USDT amount`);
    }
    return compareUsdt(computed, '0.0000') > 0 ? computed : null;
  }

  private async resolveReferrerId(
    buyerUserId: string,
    session: ClientSession,
  ): Promise<string | null> {
    if (!Types.ObjectId.isValid(buyerUserId)) {
      throw new BadRequestException('Invalid buyerUserId');
    }
    const buyer = await this.userModel.findById(buyerUserId).session(session).exec();
    if (!buyer) {
      throw new NotFoundException('Buyer user not found');
    }
    if (!buyer.referredBy || buyer.referredBy.toString() === buyer._id.toString()) {
      return null;
    }
    return buyer.referredBy.toString();
  }

  /**
   * Marks the buyer as a qualified (successful) referral on their first eligible completed order
   * and returns the referrer's updated qualified referral count inside the active transaction.
   */
  private async markBuyerQualifiedAndCount(
    buyerUserId: string,
    referrerId: string,
    session: ClientSession,
  ): Promise<number> {
    const qualifiedNow = await this.userModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(buyerUserId), referralQualifiedAt: null },
        { $set: { referralQualifiedAt: new Date() } },
        { session, new: true },
      )
      .exec();

    if (qualifiedNow) {
      const updatedReferrer = await this.userModel
        .findByIdAndUpdate(
          referrerId,
          { $inc: { 'referralStats.qualifiedReferred': 1 } },
          { session, new: true },
        )
        .select('referralStats')
        .exec();
      return updatedReferrer?.referralStats?.qualifiedReferred ?? 1;
    }

    const existingReferrer = await this.userModel
      .findById(referrerId)
      .session(session)
      .select('referralStats')
      .exec();
    return existingReferrer?.referralStats?.qualifiedReferred ?? 0;
  }

  /**
   * Accrues tiered referral commission (1%/2%/3%/5%/8% of order net profit, rounded down to 4 decimals)
   * as PENDING inside an order completion session when commission is enabled, the buyer has a referrer,
   * and the rounded amount is > 0.0000. Funds are credited to the referrer's wallet during weekly distribution.
   */
  async creditCommissionForCompletedOrder(
    input: CreditCommissionInput,
    session: ClientSession,
  ): Promise<CreditCommissionResult> {
    const orderId = input.orderId.trim();
    if (!orderId) {
      throw new BadRequestException('orderId is required');
    }

    if (!input.referralCommissionEnabled) {
      return {
        commissionAmount: '0.0000',
        ratePct: 0,
        tierName: null,
        referrerId: null,
        status: ReferralCommissionStatus.NONE,
      };
    }

    const netProfit = this.computePositiveProfit(
      input.orderTotalAmount,
      input.orderCostAmount ?? '0.0000',
      'orderTotalAmount',
    );

    const referrerId = await this.resolveReferrerId(input.buyerUserId, session);
    if (!referrerId) {
      return {
        commissionAmount: '0.0000',
        ratePct: 0,
        tierName: null,
        referrerId: null,
        status: ReferralCommissionStatus.NONE,
      };
    }

    // Block referral commission accrual & tier qualification if Admin manually restricted this referrer (anti-abuse)
    const referrerDoc = await this.userModel
      .findById(referrerId)
      .session(session)
      .select('referralCommissionRestricted referralStats')
      .lean()
      .exec();
    if (referrerDoc?.referralCommissionRestricted) {
      return {
        commissionAmount: '0.0000',
        ratePct: 0,
        tierName: null,
        referrerId: null,
        status: ReferralCommissionStatus.NONE,
      };
    }

    // Idempotency guard when re-invoked for an already-processed order document
    if (this.orderModel && Types.ObjectId.isValid(orderId)) {
      const existingOrder = await this.orderModel
        .findById(orderId)
        .session(session)
        .select('referralCommissionStatus referralCommissionPaid referralCommissionAmount referralCommissionRatePct referralReferrerId')
        .lean()
        .exec();
      if (
        existingOrder &&
        (existingOrder.referralCommissionPaid ||
          existingOrder.referralCommissionStatus === ReferralCommissionStatus.PENDING ||
          existingOrder.referralCommissionStatus === ReferralCommissionStatus.PAID)
      ) {
        const existingAmt = fromDecimal128(existingOrder.referralCommissionAmount);
        return {
          commissionAmount: existingAmt,
          ratePct: existingOrder.referralCommissionRatePct || 0,
          tierName: null,
          referrerId: existingOrder.referralReferrerId?.toString() ?? referrerId,
          status: existingOrder.referralCommissionPaid
            ? ReferralCommissionStatus.PAID
            : ReferralCommissionStatus.PENDING,
          pendingTotalAfter: fromDecimal128(referrerDoc?.referralStats?.pendingEarned),
        };
      }
    }

    const qualifiedReferred = await this.markBuyerQualifiedAndCount(
      input.buyerUserId,
      referrerId,
      session,
    );
    const tier = getReferralTier(qualifiedReferred);

    const commissionAmount = this.computePositiveCommission(
      netProfit,
      tier.ratePct,
      'orderProfit',
    );
    if (!commissionAmount) {
      return {
        commissionAmount: '0.0000',
        ratePct: tier.ratePct,
        tierName: tier.name,
        referrerId,
        status: ReferralCommissionStatus.NONE,
      };
    }

    // Accrue into referrer's pendingEarned (held until weekly payout distribution)
    const prevPending = fromDecimal128(referrerDoc?.referralStats?.pendingEarned);
    const nextPending = addUsdt(prevPending, commissionAmount);
    await this.userModel
      .updateOne(
        { _id: new Types.ObjectId(referrerId) },
        { $set: { 'referralStats.pendingEarned': toDecimal128(nextPending) } },
        { session },
      )
      .exec();

    return {
      commissionAmount: formatUsdt4(commissionAmount),
      ratePct: tier.ratePct,
      tierName: tier.name,
      referrerId,
      status: ReferralCommissionStatus.PENDING,
      pendingTotalAfter: nextPending,
    };
  }

  /**
   * Reverses referral commission on refunded order net profit:
   * - If still PENDING (not yet distributed in weekly payout): cancels/reduces pendingEarned without touching wallet.
   * - If already PAID: claws back proportionally from referrer's walletBalance (allowing negative balance).
   */
  async clawbackForRefundedOrder(
    input: ClawbackOrderInput,
    session: ClientSession,
  ): Promise<ClawbackOrderResult> {
    const orderId = input.orderId.trim();
    if (!orderId) {
      throw new BadRequestException('orderId is required');
    }
    const seq = input.refundSeq.trim();
    if (!seq) {
      throw new BadRequestException('refundSeq is required');
    }

    const refundedProfit = this.computePositiveProfit(
      input.refundAmount,
      input.refundCostAmount ?? '0.0000',
      'refundAmount',
    );
    const ratePct = input.ratePct && input.ratePct > 0 ? input.ratePct : 1;

    // Case 1: Commission is still PENDING weekly payout -> cancel/reduce pendingEarned (no wallet debit)
    if (!input.alreadyPaid) {
      if (input.commissionStatus !== ReferralCommissionStatus.PENDING) {
        return { clawbackAmount: '0.0000', pendingReducedAmount: '0.0000', referrerId: null };
      }

      const currentPendingOnOrder = input.pendingCommissionAmount
        ? formatUsdt4(input.pendingCommissionAmount)
        : '0.0000';
      if (compareUsdt(currentPendingOnOrder, '0.0000') <= 0) {
        return { clawbackAmount: '0.0000', pendingReducedAmount: '0.0000', referrerId: null };
      }

      let reduceAmount = input.isFullRefund
        ? currentPendingOnOrder
        : (this.computePositiveCommission(refundedProfit, ratePct, 'refundProfit') ?? '0.0000');

      if (compareUsdt(reduceAmount, currentPendingOnOrder) > 0) {
        reduceAmount = currentPendingOnOrder;
      }
      if (compareUsdt(reduceAmount, '0.0000') <= 0) {
        return { clawbackAmount: '0.0000', pendingReducedAmount: '0.0000', referrerId: null };
      }

      const referrerId =
        input.referrerId && Types.ObjectId.isValid(input.referrerId)
          ? input.referrerId
          : await this.resolveReferrerId(input.buyerUserId, session);
      if (!referrerId) {
        return { clawbackAmount: '0.0000', pendingReducedAmount: '0.0000', referrerId: null };
      }

      const referrerDoc = await this.userModel
        .findById(referrerId)
        .session(session)
        .select('referralStats')
        .lean()
        .exec();
      const prevPending = fromDecimal128(referrerDoc?.referralStats?.pendingEarned);
      const rawNext = subUsdt(prevPending, reduceAmount);
      const clampedNext = compareUsdt(rawNext, '0.0000') > 0 ? rawNext : '0.0000';

      await this.userModel
        .updateOne(
          { _id: new Types.ObjectId(referrerId) },
          { $set: { 'referralStats.pendingEarned': toDecimal128(clampedNext) } },
          { session },
        )
        .exec();

      return {
        clawbackAmount: '0.0000',
        pendingReducedAmount: formatUsdt4(reduceAmount),
        referrerId,
      };
    }

    // Case 2: Commission was already PAID to wallet -> apply proportional REFERRAL_CLAWBACK
    const clawbackAmount = this.computePositiveCommission(refundedProfit, ratePct, 'refundProfit');
    if (!clawbackAmount) {
      return { clawbackAmount: '0.0000', pendingReducedAmount: '0.0000', referrerId: null };
    }

    const referrerId =
      input.referrerId && Types.ObjectId.isValid(input.referrerId)
        ? input.referrerId
        : await this.resolveReferrerId(input.buyerUserId, session);
    if (!referrerId) {
      return { clawbackAmount: '0.0000', pendingReducedAmount: '0.0000', referrerId: null };
    }

    const idempotencyKey = `ref_clawback:${orderId}:${seq}`;
    const note = `${ratePct}% referral clawback for refunded order ${orderId} (#${seq})`;

    const res = await this.walletService.debitAllowNegative(
      {
        userId: referrerId,
        type: WalletTxType.REFERRAL_CLAWBACK,
        amount: clawbackAmount,
        referenceType: WalletReferenceType.REFERRAL,
        referenceId: orderId,
        idempotencyKey,
        note,
      },
      session,
    );

    return {
      clawbackAmount: formatUsdt4(res.tx.amount.replace(/^-/, '')),
      pendingReducedAmount: '0.0000',
      referrerId,
    };
  }

  /**
   * Distributes all eligible PENDING referral commissions to referrers' USDT wallets in atomic
   * per-referrer transactions (run weekly via BullMQ scheduler or manually from Admin).
   * Restricted or blocked referrers are skipped (their pending balance stays held).
   */
  async distributePendingWeeklyCommissions(
    actor?: AuditActorMeta,
  ): Promise<WeeklyReferralDistributionResult> {
    const now = new Date();
    const batchCode = generateWeeklyBatchCode(now);

    if (!this.orderModel || !this.connection) {
      return {
        batchCode,
        distributedAt: now,
        paidReferrers: 0,
        paidOrders: 0,
        totalDistributedUsdt: '0.0000',
        skippedRestrictedReferrers: 0,
      };
    }

    const pendingOrderGroups = await this.orderModel
      .distinct('referralReferrerId', {
        referralCommissionStatus: ReferralCommissionStatus.PENDING,
        referralCommissionPaid: false,
        referralReferrerId: { $ne: null },
      })
      .exec();

    let paidReferrers = 0;
    let paidOrders = 0;
    let totalDistributedUsdt = '0.0000';
    let skippedRestrictedReferrers = 0;

    for (const rawReferrerId of pendingOrderGroups) {
      if (!rawReferrerId) continue;
      const referrerId = rawReferrerId.toString();
      if (!Types.ObjectId.isValid(referrerId)) continue;

      const session = await this.connection.startSession();
      let postCommitNotice: {
        telegramId: string;
        totalAmount: string;
        orderCount: number;
        newBalance: string;
      } | null = null;
      let skippedRestricted = false;

      try {
        await session.withTransaction(async () => {
          const referrer = await this.userModel
            .findById(referrerId)
            .session(session)
            .select('telegramId status referralCommissionRestricted referralStats')
            .exec();

          if (
            !referrer ||
            referrer.referralCommissionRestricted ||
            referrer.status === UserStatus.BLOCKED
          ) {
            skippedRestricted = true;
            return;
          }

          const orders = await this.orderModel!
            .find({
              referralReferrerId: referrer._id,
              referralCommissionStatus: ReferralCommissionStatus.PENDING,
              referralCommissionPaid: false,
            })
            .session(session)
            .select('_id orderCode referralCommissionAmount')
            .exec();

          const eligibleOrderIds: Types.ObjectId[] = [];
          let payoutAmount = '0.0000';
          for (const ord of orders) {
            const amt = fromDecimal128(ord.referralCommissionAmount);
            if (compareUsdt(amt, '0.0000') > 0) {
              eligibleOrderIds.push(ord._id);
              payoutAmount = addUsdt(payoutAmount, amt);
            }
          }

          if (eligibleOrderIds.length === 0 || compareUsdt(payoutAmount, '0.0000') <= 0) {
            await this.userModel
              .updateOne(
                { _id: referrer._id },
                { $set: { 'referralStats.pendingEarned': toDecimal128('0.0000') } },
                { session },
              )
              .exec();
            return;
          }

          const sortedIds = eligibleOrderIds.map((id) => id.toString()).sort();
          const digest = createHash('sha256')
            .update(sortedIds.join(','))
            .digest('hex')
            .slice(0, 16);
          const idempotencyKey = `ref_weekly:${referrerId}:${digest}`;

          const creditRes = await this.walletService.credit(
            {
              userId: referrerId,
              type: WalletTxType.REFERRAL_COMMISSION,
              amount: payoutAmount,
              referenceType: WalletReferenceType.REFERRAL,
              referenceId: batchCode,
              idempotencyKey,
              note: `Weekly referral payout (${eligibleOrderIds.length} order${eligibleOrderIds.length === 1 ? '' : 's'}) · ${batchCode}`,
              performedByStaffId: actor?.staffId,
              incrementReferralEarned: true,
            },
            session,
          );

          await this.orderModel!
            .updateMany(
              {
                _id: { $in: eligibleOrderIds },
                referralCommissionStatus: ReferralCommissionStatus.PENDING,
                referralCommissionPaid: false,
              },
              {
                $set: {
                  referralCommissionPaid: true,
                  referralCommissionStatus: ReferralCommissionStatus.PAID,
                  referralCommissionPaidAt: now,
                },
              },
              { session },
            )
            .exec();

          const prevPending = fromDecimal128(referrer.referralStats?.pendingEarned);
          const remainingPending = subUsdt(prevPending, payoutAmount);
          const clampedPending =
            compareUsdt(remainingPending, '0.0000') > 0 ? remainingPending : '0.0000';

          await this.userModel
            .updateOne(
              { _id: referrer._id },
              { $set: { 'referralStats.pendingEarned': toDecimal128(clampedPending) } },
              { session },
            )
            .exec();

          paidReferrers += 1;
          paidOrders += eligibleOrderIds.length;
          totalDistributedUsdt = addUsdt(totalDistributedUsdt, payoutAmount);

          if (referrer.telegramId) {
            postCommitNotice = {
              telegramId: referrer.telegramId,
              totalAmount: payoutAmount,
              orderCount: eligibleOrderIds.length,
              newBalance: creditRes.balanceAfter,
            };
          }
        });
      } catch (err) {
        this.logger.error(
          `Failed weekly referral payout for referrer=${referrerId}: ${err instanceof Error ? err.message : String(err)}`,
        );
      } finally {
        await session.endSession();
      }

      if (skippedRestricted) {
        skippedRestrictedReferrers += 1;
        continue;
      }

      if (postCommitNotice && this.notificationsService) {
        const notice = postCommitNotice as {
          telegramId: string;
          totalAmount: string;
          orderCount: number;
          newBalance: string;
        };
        try {
          await this.notificationsService.enqueueCustomerMessage({
            chatId: notice.telegramId,
            html: CUSTOMER_COPY.referralWeeklyPayoutCredited({
              totalAmount: notice.totalAmount,
              orderCount: notice.orderCount,
              newBalance: notice.newBalance,
              batchCode,
            }),
            jobId: `ref_weekly_${batchCode}_${referrerId}`,
            metadata: {
              kind: 'REFERRAL_WEEKLY_PAYOUT',
              userId: referrerId,
            },
          });
        } catch (err) {
          this.logger.warn(
            `Failed to notify referrer=${referrerId} of weekly payout ${batchCode}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }

    if (this.auditService && (actor || paidReferrers > 0)) {
      await this.auditService.record({
        staffId: actor?.staffId ?? 'system:weekly_referral_payout',
        staffEmail: actor?.staffEmail ?? 'system@dsdukan.local',
        ipAddress: actor?.ipAddress,
        userAgent: actor?.userAgent,
        action: 'REFERRAL_WEEKLY_PAYOUT_DISTRIBUTED',
        module: 'referrals',
        targetId: batchCode,
        afterSnapshot: {
          batchCode,
          paidReferrers,
          paidOrders,
          totalDistributedUsdt,
          skippedRestrictedReferrers,
        },
      });
    }

    return {
      batchCode,
      distributedAt: now,
      paidReferrers,
      paidOrders,
      totalDistributedUsdt,
      skippedRestrictedReferrers,
    };
  }

  /** Lists referrers, global referral KPIs, tier distribution, and commission totals for Admin Referrals Management. */
  async listAdminReferrals(query: AdminReferralsQuery = {}): Promise<AdminReferralsPageResult> {
    const page = Math.max(1, Math.trunc(Number.isFinite(query.page) ? (query.page as number) : 1));
    const limit = Math.min(
      50,
      Math.max(1, Math.trunc(Number.isFinite(query.limit) ? (query.limit as number) : 20)),
    );

    const filter: FilterQuery<UserDocument> = {};
    if (query.hasReferralsOnly !== false) {
      filter.$or = [
        { 'referralStats.totalReferred': { $gt: 0 } },
        { 'referralStats.qualifiedReferred': { $gt: 0 } },
      ];
    }

    if (query.search?.trim()) {
      const rx = new RegExp(escapeRegex(query.search.trim()), 'i');
      const searchCond: FilterQuery<UserDocument> = {
        $or: [
          { telegramId: rx },
          { username: rx },
          { firstName: rx },
          { lastName: rx },
          { referralCode: rx },
        ],
      };
      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, searchCond];
        delete filter.$or;
      } else {
        Object.assign(filter, searchCond);
      }
    }

    if (query.tier && Number.isInteger(query.tier)) {
      const tierDef = REFERRAL_TIERS.find((t) => t.tier === query.tier);
      if (tierDef) {
        const rangeCond: Record<string, number> = { $gte: tierDef.minQualifiedReferrals };
        if (tierDef.maxQualifiedReferrals !== null) {
          rangeCond.$lte = tierDef.maxQualifiedReferrals;
        }
        // Tier 1 also covers 0 qualified referrals
        if (tierDef.tier === 1) {
          filter['referralStats.qualifiedReferred'] = {
            $lte: tierDef.maxQualifiedReferrals ?? 9,
          };
        } else {
          filter['referralStats.qualifiedReferred'] = rangeCond;
        }
      }
    }

    const sortSpec: Record<string, 1 | -1> =
      query.sortBy === 'pending'
        ? { 'referralStats.pendingEarned': -1, 'referralStats.totalEarned': -1, _id: -1 }
        : query.sortBy === 'qualified'
          ? { 'referralStats.qualifiedReferred': -1, 'referralStats.totalEarned': -1, _id: -1 }
          : query.sortBy === 'total'
            ? { 'referralStats.totalReferred': -1, 'referralStats.totalEarned': -1, _id: -1 }
            : query.sortBy === 'recent'
              ? { createdAt: -1, _id: -1 }
              : { 'referralStats.totalEarned': -1, 'referralStats.pendingEarned': -1, 'referralStats.qualifiedReferred': -1, _id: -1 };

    const [docs, total, summary] = await Promise.all([
      this.userModel
        .find(filter)
        .sort(sortSpec)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean()
        .exec(),
      this.userModel.countDocuments(filter),
      this.computeGlobalSummary(),
    ]);

    const uplineIds = [
      ...new Set(
        docs
          .map((d) => d.referredBy?.toString())
          .filter((id): id is string => Boolean(id && Types.ObjectId.isValid(id))),
      ),
    ];
    const uplineDocs = uplineIds.length
      ? await this.userModel
          .find({ _id: { $in: uplineIds.map((id) => new Types.ObjectId(id)) } })
          .select('telegramId username firstName lastName referralCode status')
          .lean()
          .exec()
      : [];
    const uplineMap = new Map<string, AdminReferralUplineView>(
      uplineDocs.map((u) => [
        u._id.toString(),
        {
          id: u._id.toString(),
          telegramId: u.telegramId,
          username: u.username ?? null,
          firstName: u.firstName ?? null,
          lastName: u.lastName ?? null,
          referralCode: u.referralCode,
          status: u.status,
        },
      ]),
    );

    const items: AdminReferrerRowView[] = docs.map((doc) => {
      const qualified = doc.referralStats?.qualifiedReferred ?? 0;
      const tierInfo = getReferralTier(qualified);
      return {
        id: doc._id.toString(),
        telegramId: doc.telegramId,
        username: doc.username ?? null,
        firstName: doc.firstName ?? null,
        lastName: doc.lastName ?? null,
        referralCode: doc.referralCode,
        status: doc.status,
        referralCommissionRestricted: Boolean(doc.referralCommissionRestricted),
        referralCommissionRestrictedReason: doc.referralCommissionRestrictedReason ?? null,
        totalReferred: doc.referralStats?.totalReferred ?? 0,
        qualifiedReferred: qualified,
        totalEarned: doc.referralStats?.totalEarned
          ? fromDecimal128(doc.referralStats.totalEarned)
          : '0.0000',
        pendingEarned: doc.referralStats?.pendingEarned
          ? fromDecimal128(doc.referralStats.pendingEarned)
          : '0.0000',
        tier: {
          tier: tierInfo.tier,
          name: tierInfo.name,
          emoji: tierInfo.emoji,
          ratePct: tierInfo.ratePct,
        },
        upline: doc.referredBy ? (uplineMap.get(doc.referredBy.toString()) ?? null) : null,
        createdAt: doc.createdAt,
        lastActiveAt: doc.lastActiveAt,
      };
    });

    return { summary, items, total, page, limit };
  }

  /** Returns a referrer's full referral tree with per-referred-user orders, commissions, and commission ledger. */
  async getAdminReferralTree(
    userId: string,
    page = 1,
    limit = 15,
  ): Promise<AdminReferralTreeResult> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid userId');
    }
    const normalizedPage = Math.max(1, Math.trunc(Number.isFinite(page) ? page : 1));
    const normalizedLimit = Math.min(
      50,
      Math.max(1, Math.trunc(Number.isFinite(limit) ? limit : 15)),
    );

    const referrerObjectId = new Types.ObjectId(userId);
    const referrerDoc = await this.userModel.findById(referrerObjectId).lean().exec();
    if (!referrerDoc) {
      throw new NotFoundException('User not found');
    }

    const [uplineDoc, referredDocs, referredTotal, ledgerDocs] = await Promise.all([
      referrerDoc.referredBy
        ? this.userModel
            .findById(referrerDoc.referredBy)
            .select('telegramId username firstName lastName referralCode status')
            .lean()
            .exec()
        : Promise.resolve(null),
      this.userModel
        .find({ referredBy: referrerObjectId })
        .select('telegramId username firstName lastName referralCode status referralQualifiedAt createdAt')
        .sort({ createdAt: -1, _id: -1 })
        .skip((normalizedPage - 1) * normalizedLimit)
        .limit(normalizedLimit)
        .lean()
        .exec(),
      this.userModel.countDocuments({ referredBy: referrerObjectId }),
      this.walletTxModel
        ? this.walletTxModel
            .find({
              userId: referrerObjectId,
              type: { $in: [WalletTxType.REFERRAL_COMMISSION, WalletTxType.REFERRAL_CLAWBACK] },
            })
            .sort({ createdAt: -1, _id: -1 })
            .limit(25)
            .lean()
            .exec()
        : Promise.resolve([]),
    ]);

    const referredIds = referredDocs.map((u) => u._id);
    const orderStatsByUser = new Map<
      string,
      { completedOrders: number; commissionEarned: string; commissionPending: string }
    >();

    if (this.orderModel && referredIds.length > 0) {
      const orders = await this.orderModel
        .find({
          userId: { $in: referredIds },
          status: { $in: [OrderStatus.COMPLETED, OrderStatus.PARTIALLY_REFUNDED] },
        })
        .select(
          'userId referralCommissionPaid referralCommissionStatus referralCommissionAmount referralCommissionClawedBack',
        )
        .lean()
        .exec();

      for (const ord of orders) {
        const uid = ord.userId.toString();
        const stats = orderStatsByUser.get(uid) ?? {
          completedOrders: 0,
          commissionEarned: '0.0000',
          commissionPending: '0.0000',
        };
        stats.completedOrders += 1;
        const amt = fromDecimal128(ord.referralCommissionAmount);
        if (compareUsdt(amt, '0.0000') > 0) {
          if (
            ord.referralCommissionStatus === ReferralCommissionStatus.PENDING &&
            !ord.referralCommissionPaid
          ) {
            stats.commissionPending = addUsdt(stats.commissionPending, amt);
          } else if (ord.referralCommissionPaid && !ord.referralCommissionClawedBack) {
            stats.commissionEarned = addUsdt(stats.commissionEarned, amt);
          }
        }
        orderStatsByUser.set(uid, stats);
      }
    }

    const qualified = referrerDoc.referralStats?.qualifiedReferred ?? 0;
    const tierInfo = getReferralTier(qualified);
    const referrer: AdminReferrerRowView = {
      id: referrerDoc._id.toString(),
      telegramId: referrerDoc.telegramId,
      username: referrerDoc.username ?? null,
      firstName: referrerDoc.firstName ?? null,
      lastName: referrerDoc.lastName ?? null,
      referralCode: referrerDoc.referralCode,
      status: referrerDoc.status,
      referralCommissionRestricted: Boolean(referrerDoc.referralCommissionRestricted),
      referralCommissionRestrictedReason: referrerDoc.referralCommissionRestrictedReason ?? null,
      totalReferred: referrerDoc.referralStats?.totalReferred ?? 0,
      qualifiedReferred: qualified,
      totalEarned: referrerDoc.referralStats?.totalEarned
        ? fromDecimal128(referrerDoc.referralStats.totalEarned)
        : '0.0000',
      pendingEarned: referrerDoc.referralStats?.pendingEarned
        ? fromDecimal128(referrerDoc.referralStats.pendingEarned)
        : '0.0000',
      tier: {
        tier: tierInfo.tier,
        name: tierInfo.name,
        emoji: tierInfo.emoji,
        ratePct: tierInfo.ratePct,
      },
      upline: uplineDoc
        ? {
            id: uplineDoc._id.toString(),
            telegramId: uplineDoc.telegramId,
            username: uplineDoc.username ?? null,
            firstName: uplineDoc.firstName ?? null,
            lastName: uplineDoc.lastName ?? null,
            referralCode: uplineDoc.referralCode,
            status: uplineDoc.status,
          }
        : null,
      createdAt: referrerDoc.createdAt,
      lastActiveAt: referrerDoc.lastActiveAt,
    };

    const referredItems: AdminReferredMemberView[] = referredDocs.map((u) => {
      const uid = u._id.toString();
      const stats = orderStatsByUser.get(uid) ?? {
        completedOrders: 0,
        commissionEarned: '0.0000',
        commissionPending: '0.0000',
      };
      return {
        id: uid,
        telegramId: u.telegramId,
        username: u.username ?? null,
        firstName: u.firstName ?? null,
        lastName: u.lastName ?? null,
        referralCode: u.referralCode,
        status: u.status,
        isQualified: Boolean(u.referralQualifiedAt),
        qualifiedAt: u.referralQualifiedAt ?? null,
        completedOrders: stats.completedOrders,
        commissionEarned: stats.commissionEarned,
        commissionPending: stats.commissionPending,
        joinedAt: u.createdAt,
      };
    });

    const recentLedger: AdminReferralLedgerEntryView[] = ledgerDocs.map((tx) => ({
      id: tx._id.toString(),
      txCode: tx.txCode,
      type: tx.type,
      amount: fromDecimal128(tx.amount),
      balanceAfter: fromDecimal128(tx.balanceAfter),
      referenceId: tx.referenceId,
      note: tx.note,
      createdAt: tx.createdAt,
    }));

    return {
      referrer,
      referredUsers: {
        items: referredItems,
        total: referredTotal,
        page: normalizedPage,
        limit: normalizedLimit,
      },
      recentLedger,
    };
  }

  private async computeGlobalSummary(): Promise<AdminReferralsSummary> {
    const [
      totalReferrers,
      totalReferredUsers,
      totalQualifiedReferrals,
      earnerDocs,
      pendingOrderDocs,
      clawbackDocs,
    ] = await Promise.all([
      this.userModel.countDocuments({ 'referralStats.totalReferred': { $gt: 0 } }),
      this.userModel.countDocuments({ referredBy: { $ne: null } }),
      this.userModel.countDocuments({ referralQualifiedAt: { $ne: null } }),
      this.userModel
        .find({ 'referralStats.totalEarned': { $gt: 0 } })
        .select('referralStats.totalEarned')
        .lean()
        .exec(),
      this.orderModel
        ? this.orderModel
            .find({
              referralCommissionStatus: ReferralCommissionStatus.PENDING,
              referralCommissionPaid: false,
            })
            .select('referralCommissionAmount')
            .lean()
            .exec()
        : Promise.resolve([]),
      this.walletTxModel
        ? this.walletTxModel
            .find({ type: WalletTxType.REFERRAL_CLAWBACK })
            .select('amount')
            .lean()
            .exec()
        : Promise.resolve([]),
    ]);

    let totalCommissionPaidUsdt = '0.0000';
    for (const doc of earnerDocs) {
      const amt = doc.referralStats?.totalEarned
        ? fromDecimal128(doc.referralStats.totalEarned)
        : '0.0000';
      if (compareUsdt(amt, '0.0000') > 0) {
        totalCommissionPaidUsdt = addUsdt(totalCommissionPaidUsdt, amt);
      }
    }

    let totalCommissionPendingUsdt = '0.0000';
    let pendingOrderCount = 0;
    for (const ord of pendingOrderDocs) {
      const amt = fromDecimal128(ord.referralCommissionAmount);
      if (compareUsdt(amt, '0.0000') > 0) {
        totalCommissionPendingUsdt = addUsdt(totalCommissionPendingUsdt, amt);
        pendingOrderCount += 1;
      }
    }

    let totalClawbacksUsdt = '0.0000';
    for (const tx of clawbackDocs) {
      const raw = fromDecimal128(tx.amount).replace(/^-/, '');
      if (compareUsdt(raw, '0.0000') > 0) {
        totalClawbacksUsdt = addUsdt(totalClawbacksUsdt, raw);
      }
    }

    return {
      totalReferrers,
      totalReferredUsers,
      totalQualifiedReferrals,
      totalCommissionPaidUsdt,
      totalCommissionPendingUsdt,
      pendingOrderCount,
      totalClawbacksUsdt,
      payoutSchedule: WEEKLY_REFERRAL_PAYOUT_LABEL,
    };
  }

  /** Manually restricts or restores a user's ability to earn referral commissions (anti-fake-referral control). */
  async setReferralCommissionRestriction(
    userId: string,
    input: { restricted: boolean; reason?: string | null },
    actor: AuditActorMeta,
  ): Promise<AdminReferrerRowView> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid userId');
    }
    const restricted = Boolean(input.restricted);
    const trimmedReason = input.reason?.trim() || null;
    if (restricted && !trimmedReason) {
      throw new BadRequestException('A reason is required when restricting referral commissions');
    }

    const existing = await this.userModel.findById(userId).exec();
    if (!existing) {
      throw new NotFoundException('User not found');
    }

    const beforeSnapshot = {
      referralCommissionRestricted: Boolean(existing.referralCommissionRestricted),
      referralCommissionRestrictedReason: existing.referralCommissionRestrictedReason ?? null,
    };

    existing.referralCommissionRestricted = restricted;
    existing.referralCommissionRestrictedReason = restricted ? trimmedReason : null;
    await existing.save();

    if (this.auditService) {
      await this.auditService.record({
        ...actor,
        action: restricted
          ? 'REFERRAL_COMMISSION_RESTRICTED'
          : 'REFERRAL_COMMISSION_UNRESTRICTED',
        module: 'referrals',
        targetId: existing.id,
        beforeSnapshot,
        afterSnapshot: {
          referralCommissionRestricted: existing.referralCommissionRestricted,
          referralCommissionRestrictedReason: existing.referralCommissionRestrictedReason,
        },
      });
    }

    const tree = await this.getAdminReferralTree(existing.id, 1, 1);
    return tree.referrer;
  }
}
