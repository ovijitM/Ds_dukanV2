import {
  addUsdt,
  compareUsdt,
  computeOrderNetProfit,
  computeReferralCommission,
  formatUsdt4,
  getReferralTier,
  OrderStatus,
  REFERRAL_TIERS,
  UserStatus,
  WalletReferenceType,
  WalletTxType,
} from '@dsdukan/shared';
import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, FilterQuery, Model, Types } from 'mongoose';
import { fromDecimal128 } from '../../common/db/decimal128.util';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import { Order, OrderDocument } from '../orders/schemas/order.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { WalletTransaction, WalletTransactionDocument } from '../wallet/schemas/wallet-transaction.schema';
import { WalletService } from '../wallet/wallet.service';

export interface AdminReferralsQuery {
  search?: string;
  tier?: number;
  hasReferralsOnly?: boolean;
  sortBy?: 'earned' | 'qualified' | 'total' | 'recent';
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
  totalClawbacksUsdt: string;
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
}

export interface ClawbackOrderInput {
  orderId: string;
  buyerUserId: string;
  refundAmount: string;
  refundCostAmount?: string;
  ratePct?: number;
  refundSeq: string;
  alreadyPaid: boolean;
}

@Injectable()
export class ReferralsService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly walletService: WalletService,
    @Optional() @InjectModel(Order.name) private readonly orderModel?: Model<OrderDocument>,
    @Optional()
    @InjectModel(WalletTransaction.name)
    private readonly walletTxModel?: Model<WalletTransactionDocument>,
    @Optional() private readonly auditService?: AuditService,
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
   * Credits tiered referral commission (1%/2%/3%/5%/8% of order net profit, rounded down to 4 decimals)
   * inside an order completion session when commission is enabled, the buyer has a referrer,
   * and the rounded amount is > 0.0000.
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
      return { commissionAmount: '0.0000', ratePct: 0, tierName: null, referrerId: null };
    }

    const netProfit = this.computePositiveProfit(
      input.orderTotalAmount,
      input.orderCostAmount ?? '0.0000',
      'orderTotalAmount',
    );

    const referrerId = await this.resolveReferrerId(input.buyerUserId, session);
    if (!referrerId) {
      return { commissionAmount: '0.0000', ratePct: 0, tierName: null, referrerId: null };
    }

    // Block referral commission payout & tier qualification if Admin manually restricted this referrer (anti-abuse)
    const referrerDoc = await this.userModel
      .findById(referrerId)
      .session(session)
      .select('referralCommissionRestricted')
      .lean()
      .exec();
    if (referrerDoc?.referralCommissionRestricted) {
      return { commissionAmount: '0.0000', ratePct: 0, tierName: null, referrerId: null };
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
      };
    }

    const res = await this.walletService.credit(
      {
        userId: referrerId,
        type: WalletTxType.REFERRAL_COMMISSION,
        amount: commissionAmount,
        referenceType: WalletReferenceType.REFERRAL,
        referenceId: orderId,
        idempotencyKey: `ref_comm:${orderId}`,
        note: `${tier.ratePct}% referral commission (${tier.name}, profit ${netProfit} USDT) for order ${orderId}`,
        incrementReferralEarned: true,
      },
      session,
    );

    return {
      commissionAmount: formatUsdt4(res.tx.amount.replace(/^-/, '')),
      ratePct: tier.ratePct,
      tierName: tier.name,
      referrerId,
    };
  }

  /**
   * Claws back referral commission proportionally on refunded order net profit at the exact rate
   * originally paid on the order, allowing the referrer's walletBalance to go negative if spent.
   */
  async clawbackForRefundedOrder(
    input: ClawbackOrderInput,
    session: ClientSession,
  ): Promise<{ clawbackAmount: string; referrerId: string | null }> {
    const orderId = input.orderId.trim();
    if (!orderId) {
      throw new BadRequestException('orderId is required');
    }
    const seq = input.refundSeq.trim();
    if (!seq) {
      throw new BadRequestException('refundSeq is required');
    }

    if (!input.alreadyPaid) {
      return { clawbackAmount: '0.0000', referrerId: null };
    }

    const refundedProfit = this.computePositiveProfit(
      input.refundAmount,
      input.refundCostAmount ?? '0.0000',
      'refundAmount',
    );
    const ratePct = input.ratePct && input.ratePct > 0 ? input.ratePct : 1;

    const clawbackAmount = this.computePositiveCommission(refundedProfit, ratePct, 'refundProfit');
    if (!clawbackAmount) {
      return { clawbackAmount: '0.0000', referrerId: null };
    }

    const referrerId = await this.resolveReferrerId(input.buyerUserId, session);
    if (!referrerId) {
      return { clawbackAmount: '0.0000', referrerId: null };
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
      referrerId,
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
      query.sortBy === 'qualified'
        ? { 'referralStats.qualifiedReferred': -1, 'referralStats.totalEarned': -1, _id: -1 }
        : query.sortBy === 'total'
          ? { 'referralStats.totalReferred': -1, 'referralStats.totalEarned': -1, _id: -1 }
          : query.sortBy === 'recent'
            ? { createdAt: -1, _id: -1 }
            : { 'referralStats.totalEarned': -1, 'referralStats.qualifiedReferred': -1, _id: -1 };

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
    const orderStatsByUser = new Map<string, { completedOrders: number; commissionEarned: string }>();

    if (this.orderModel && referredIds.length > 0) {
      const orders = await this.orderModel
        .find({
          userId: { $in: referredIds },
          status: { $in: [OrderStatus.COMPLETED, OrderStatus.PARTIALLY_REFUNDED] },
        })
        .select('userId referralCommissionPaid referralCommissionAmount referralCommissionClawedBack')
        .lean()
        .exec();

      for (const ord of orders) {
        const uid = ord.userId.toString();
        const stats = orderStatsByUser.get(uid) ?? { completedOrders: 0, commissionEarned: '0.0000' };
        stats.completedOrders += 1;
        if (ord.referralCommissionPaid && !ord.referralCommissionClawedBack) {
          const amt = fromDecimal128(ord.referralCommissionAmount);
          if (compareUsdt(amt, '0.0000') > 0) {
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
      const stats = orderStatsByUser.get(uid) ?? { completedOrders: 0, commissionEarned: '0.0000' };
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
    const [totalReferrers, totalReferredUsers, totalQualifiedReferrals, earnerDocs, clawbackDocs] =
      await Promise.all([
        this.userModel.countDocuments({ 'referralStats.totalReferred': { $gt: 0 } }),
        this.userModel.countDocuments({ referredBy: { $ne: null } }),
        this.userModel.countDocuments({ referralQualifiedAt: { $ne: null } }),
        this.userModel
          .find({ 'referralStats.totalEarned': { $gt: 0 } })
          .select('referralStats.totalEarned')
          .lean()
          .exec(),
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
      totalClawbacksUsdt,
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
