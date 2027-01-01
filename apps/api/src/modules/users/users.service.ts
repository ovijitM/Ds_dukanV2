import { randomBytes } from 'node:crypto';
import {
  addUsdt,
  multiplyUsdt,
  OrderStatus,
  ReferralCommissionStatus,
  subUsdt,
  UpdateUserStatusDto,
  UserStatus,
} from '@dsdukan/shared';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, FilterQuery, Model, Types } from 'mongoose';
import { fromDecimal128, toDecimal128 } from '../../common/db/decimal128.util';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import { User, UserDocument } from './schemas/user.schema';

export interface TelegramUserProfile {
  telegramId: string;
  username?: string | null;
  firstName?: string | null;
  lastName?: string | null;
}

export interface UserReferralStatsView {
  totalReferred: number;
  qualifiedReferred: number;
  totalEarned: string;
  pendingEarned: string;
}

export interface UserView {
  id: string;
  telegramId: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  walletBalance: string;
  referralCode: string;
  referredBy: string | null;
  referralStats: UserReferralStatsView;
  status: UserStatus;
  isVip: boolean;
  restrictionReason: string | null;
  lastActiveAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserRefSummary {
  id: string;
  telegramId: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  referralCode: string;
  status: UserStatus;
  createdAt: Date;
}

export interface UserOrderStatsView {
  completedOrders: number;
  totalOrders: number;
  netRevenueUsdt: string;
  netProfitUsdt: string;
}

export interface UserDetailView extends UserView {
  referrer: UserRefSummary | null;
  referredUsers: UserRefSummary[];
  orderStats: UserOrderStatsView;
}

export interface MonthlyLeaderboardSummary {
  month: string;
  totalCustomers: number;
  vipCustomers: number;
  totalRevenueUsdt: string;
  totalProfitUsdt: string;
  totalReferralCommissionUsdt: string;
  fulfilledOrders: number;
  monthlyAvgUsdt: string;
}

export interface MonthlyLeaderboardEntry {
  rank: number;
  userId: string;
  telegramId: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  status: UserStatus;
  isVip: boolean;
  totalSpentUsdt: string;
  netProfitUsdt: string;
  referralCommissionUsdt: string;
  totalOrders: number;
  completedOrders: number;
  accountUids: string[];
  latestUid: string | null;
  lastOrderAt: Date;
}

export interface MonthlyLeaderboardResult {
  month: string;
  summary: MonthlyLeaderboardSummary;
  topThree: MonthlyLeaderboardEntry[];
  items: MonthlyLeaderboardEntry[];
}

export interface UsersSummaryView {
  totalWalletBalanceUsdt: string;
  totalCustomerSpendUsdt: string;
  totalUsersCount: number;
  fundedUsersCount: number;
  negativeBalanceUsersCount: number;
  completedOrdersCount: number;
  spendingUsersCount: number;
}

export interface UsersPageResult {
  items: UserView[];
  total: number;
  page: number;
  limit: number;
  summary: UsersSummaryView;
}

export const USERS_SORT_OPTIONS = ['newest', 'balance_desc', 'balance_asc'] as const;
export type UsersSort = (typeof USERS_SORT_OPTIONS)[number];

/** `_id` breaks ties so customers with equal balances never repeat or go missing between pages. */
const USERS_SORT_SPECS: Record<UsersSort, Record<string, 1 | -1>> = {
  newest: { createdAt: -1, _id: -1 },
  balance_desc: { walletBalance: -1, _id: -1 },
  balance_asc: { walletBalance: 1, _id: 1 },
};

export interface UsersListQuery {
  search?: string;
  status?: UserStatus;
  negativeBalanceOnly?: boolean;
  sort?: UsersSort;
  page?: number;
  limit?: number;
}

const REFERRAL_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const REFERRAL_CODE_LENGTH = 8;

function generateReferralCode(): string {
  const bytes = randomBytes(REFERRAL_CODE_LENGTH);
  let out = '';
  for (let i = 0; i < REFERRAL_CODE_LENGTH; i += 1) {
    out += REFERRAL_CODE_ALPHABET[bytes[i]! & 31]!;
  }
  return out;
}

function normalizeOptionalString(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: number }).code === 11000
  );
}

@Injectable()
export class UsersService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectConnection() private readonly connection: Connection,
    private readonly auditService: AuditService,
  ) {}

  /** Maps a User Mongoose document to a safe public/CRM DTO with 4-decimal USDT strings. */
  toView(doc: UserDocument): UserView {
    return {
      id: doc._id.toString(),
      telegramId: doc.telegramId,
      username: doc.username ?? null,
      firstName: doc.firstName ?? null,
      lastName: doc.lastName ?? null,
      walletBalance: fromDecimal128(doc.walletBalance),
      referralCode: doc.referralCode,
      referredBy: doc.referredBy ? doc.referredBy.toString() : null,
      referralStats: {
        totalReferred: doc.referralStats?.totalReferred ?? 0,
        qualifiedReferred: doc.referralStats?.qualifiedReferred ?? 0,
        totalEarned: fromDecimal128(doc.referralStats?.totalEarned),
        pendingEarned: fromDecimal128(doc.referralStats?.pendingEarned),
      },
      status: doc.status,
      isVip: Boolean(doc.isVip),
      restrictionReason: doc.restrictionReason ?? null,
      lastActiveAt: doc.lastActiveAt,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  private toRefSummary(doc: UserDocument): UserRefSummary {
    return {
      id: doc._id.toString(),
      telegramId: doc.telegramId,
      username: doc.username ?? null,
      firstName: doc.firstName ?? null,
      lastName: doc.lastName ?? null,
      referralCode: doc.referralCode,
      status: doc.status,
      createdAt: doc.createdAt,
    };
  }

  private async refreshExistingUser(
    existing: UserDocument,
    profile: TelegramUserProfile,
    session?: ClientSession,
  ): Promise<UserDocument> {
    const setPayload: Record<string, unknown> = {
      lastActiveAt: new Date(),
    };
    if (profile.username !== undefined) {
      setPayload.username = normalizeOptionalString(profile.username);
    }
    if (profile.firstName !== undefined) {
      setPayload.firstName = normalizeOptionalString(profile.firstName);
    }
    if (profile.lastName !== undefined) {
      setPayload.lastName = normalizeOptionalString(profile.lastName);
    }

    const updated = await this.userModel
      .findByIdAndUpdate(
        existing._id,
        { $set: setPayload },
        { new: true, ...(session ? { session } : {}) },
      )
      .exec();
    return updated ?? existing;
  }

  /**
   * Registers a new customer account with 0.0000 USDT balance and immutable referral attribution,
   * or loads an existing customer while ignoring any incoming referral code.
   */
  async registerOrLoad(
    profile: TelegramUserProfile,
    referralCode?: string,
  ): Promise<{ user: UserView; isNew: boolean; referralApplied: boolean }> {
    const telegramId = profile.telegramId.trim();
    if (!telegramId) {
      throw new BadRequestException('telegramId is required');
    }

    const existing = await this.userModel.findOne({ telegramId }).exec();
    if (existing) {
      const updated = await this.refreshExistingUser(existing, profile);
      return { user: this.toView(updated), isNew: false, referralApplied: false };
    }

    const normalizedIncomingCode = referralCode?.trim().toUpperCase() || undefined;
    const maxAttempts = 5;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const session = await this.connection.startSession();
      try {
        let txResult: { doc: UserDocument; isNew: boolean; referralApplied: boolean } | null = null;

        await session.withTransaction(async () => {
          txResult = null;
          const existingInTx = await this.userModel.findOne({ telegramId }).session(session).exec();
          if (existingInTx) {
            const refreshed = await this.refreshExistingUser(existingInTx, profile, session);
            txResult = { doc: refreshed, isNew: false, referralApplied: false };
            return;
          }

          let referrerId: Types.ObjectId | null = null;
          if (normalizedIncomingCode) {
            const referrer = await this.userModel
              .findOne({ referralCode: normalizedIncomingCode })
              .session(session)
              .exec();
            if (referrer && referrer.telegramId !== telegramId) {
              referrerId = referrer._id;
            }
          }

          const ownReferralCode = generateReferralCode();
          const now = new Date();
          const [created] = await this.userModel.create(
            [
              {
                telegramId,
                username: normalizeOptionalString(profile.username),
                firstName: normalizeOptionalString(profile.firstName),
                lastName: normalizeOptionalString(profile.lastName),
                walletBalance: toDecimal128('0.0000'),
                referralCode: ownReferralCode,
                referredBy: referrerId,
                referralQualifiedAt: null,
                referralStats: {
                  totalReferred: 0,
                  qualifiedReferred: 0,
                  totalEarned: toDecimal128('0.0000'),
                  pendingEarned: toDecimal128('0.0000'),
                },
                status: UserStatus.ACTIVE,
                restrictionReason: null,
                lastActiveAt: now,
              },
            ],
            { session },
          );

          if (!created) {
            throw new Error('Failed to insert new user document');
          }

          if (referrerId) {
            await this.userModel
              .updateOne(
                { _id: referrerId },
                { $inc: { 'referralStats.totalReferred': 1 } },
                { session },
              )
              .exec();
          }

          txResult = {
            doc: created,
            isNew: true,
            referralApplied: referrerId !== null,
          };
        });

        if (!txResult) {
          throw new Error('User registration transaction produced no result');
        }
        const resolved = txResult as { doc: UserDocument; isNew: boolean; referralApplied: boolean };
        return {
          user: this.toView(resolved.doc),
          isNew: resolved.isNew,
          referralApplied: resolved.referralApplied,
        };
      } catch (err: unknown) {
        if (isDuplicateKeyError(err)) {
          const raceExisting = await this.userModel.findOne({ telegramId }).exec();
          if (raceExisting) {
            const refreshed = await this.refreshExistingUser(raceExisting, profile);
            return { user: this.toView(refreshed), isNew: false, referralApplied: false };
          }
          // Duplicate was on generated referralCode; retry with a fresh code.
          if (attempt < maxAttempts - 1) {
            continue;
          }
        }
        throw err;
      } finally {
        await session.endSession();
      }
    }

    throw new Error('Exhausted referralCode generation retries during user registration');
  }

  /** Lists customer accounts with search, status, negative-balance filter, sorting, and pagination. */
  async findAll(query: UsersListQuery): Promise<UsersPageResult> {
    const page = Math.max(1, Math.trunc(Number.isFinite(query.page) ? (query.page as number) : 1));
    const limit = Math.min(
      100,
      Math.max(1, Math.trunc(Number.isFinite(query.limit) ? (query.limit as number) : 25)),
    );

    const filter: FilterQuery<UserDocument> = {};
    if (query.status) {
      filter.status = query.status;
    }
    if (query.negativeBalanceOnly) {
      filter.walletBalance = { $lt: toDecimal128('0.0000') };
    }
    const search = query.search?.trim();
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      filter.$or = [
        { telegramId: regex },
        { username: regex },
        { referralCode: regex },
        { firstName: regex },
        { lastName: regex },
      ];
    }

    const [docs, total, summary] = await Promise.all([
      this.userModel
        .find(filter)
        .sort(USERS_SORT_SPECS[query.sort ?? 'newest'])
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.userModel.countDocuments(filter),
      this.computeUsersSummary(),
    ]);

    return {
      items: docs.map((doc) => this.toView(doc)),
      total,
      page,
      limit,
      summary,
    };
  }

  private async computeUsersSummary(): Promise<UsersSummaryView> {
    const zero = toDecimal128('0.0000');
    const [walletAggRows, spendAggRows] = await Promise.all([
      this.userModel
        .aggregate<{
          totalWalletBalance?: Types.Decimal128;
          totalUsersCount: number;
          fundedUsersCount: number;
          negativeBalanceUsersCount: number;
        }>([
          {
            $group: {
              _id: null,
              totalWalletBalance: { $sum: { $ifNull: ['$walletBalance', zero] } },
              totalUsersCount: { $sum: 1 },
              fundedUsersCount: {
                $sum: { $cond: [{ $gt: ['$walletBalance', zero] }, 1, 0] },
              },
              negativeBalanceUsersCount: {
                $sum: { $cond: [{ $lt: ['$walletBalance', zero] }, 1, 0] },
              },
            },
          },
        ])
        .exec(),
      this.connection
        .collection('orders')
        .aggregate<{
          grossSpend?: Types.Decimal128;
          refundedAmount?: Types.Decimal128;
          completedOrdersCount: number;
          spendingUsersCount: number;
        }>([
          {
            $match: {
              status: {
                $in: [
                  OrderStatus.COMPLETED,
                  OrderStatus.PARTIALLY_REFUNDED,
                  OrderStatus.REFUNDED,
                ],
              },
            },
          },
          {
            $group: {
              _id: null,
              grossSpend: { $sum: { $ifNull: ['$totalAmount', zero] } },
              refundedAmount: { $sum: { $ifNull: ['$refundedAmount', zero] } },
              completedOrdersCount: {
                $sum: {
                  $cond: [
                    { $in: ['$status', [OrderStatus.COMPLETED, OrderStatus.PARTIALLY_REFUNDED]] },
                    1,
                    0,
                  ],
                },
              },
              spendingUsers: {
                $addToSet: {
                  $cond: [
                    { $in: ['$status', [OrderStatus.COMPLETED, OrderStatus.PARTIALLY_REFUNDED]] },
                    '$userId',
                    '$$REMOVE',
                  ],
                },
              },
            },
          },
          {
            $project: {
              grossSpend: 1,
              refundedAmount: 1,
              completedOrdersCount: 1,
              spendingUsersCount: { $size: '$spendingUsers' },
            },
          },
        ])
        .toArray(),
    ]);

    const walletAgg = walletAggRows[0];
    const spendAgg = spendAggRows[0];
    const grossSpend = fromDecimal128(spendAgg?.grossSpend);
    const refundedAmount = fromDecimal128(spendAgg?.refundedAmount);

    return {
      totalWalletBalanceUsdt: fromDecimal128(walletAgg?.totalWalletBalance),
      totalCustomerSpendUsdt: subUsdt(grossSpend, refundedAmount),
      totalUsersCount: walletAgg?.totalUsersCount ?? 0,
      fundedUsersCount: walletAgg?.fundedUsersCount ?? 0,
      negativeBalanceUsersCount: walletAgg?.negativeBalanceUsersCount ?? 0,
      completedOrdersCount: spendAgg?.completedOrdersCount ?? 0,
      spendingUsersCount: spendAgg?.spendingUsersCount ?? 0,
    };
  }

  private async computeCustomerOrderStats(userId: Types.ObjectId): Promise<UserOrderStatsView> {
    const orders = await this.connection
      .collection<{
        status?: OrderStatus;
        quantity?: number;
        refundedQuantity?: number;
        totalAmount?: unknown;
        refundedAmount?: unknown;
        unitCostPrice?: unknown;
        packageId?: Types.ObjectId;
        referralCommissionPaid?: boolean;
        referralCommissionStatus?: string;
        referralCommissionClawedBack?: boolean;
        referralCommissionAmount?: unknown;
      }>('orders')
      .find(
        { userId },
        {
          projection: {
            status: 1,
            quantity: 1,
            refundedQuantity: 1,
            totalAmount: 1,
            refundedAmount: 1,
            unitCostPrice: 1,
            packageId: 1,
            referralCommissionPaid: 1,
            referralCommissionStatus: 1,
            referralCommissionClawedBack: 1,
            referralCommissionAmount: 1,
          },
        },
      )
      .toArray();

    if (orders.length === 0) {
      return {
        completedOrders: 0,
        totalOrders: 0,
        netRevenueUsdt: '0.0000',
        netProfitUsdt: '0.0000',
      };
    }

    const missingCostPackageIds = Array.from(
      new Set(
        orders
          .filter(
            (o) =>
              (o.status === OrderStatus.COMPLETED || o.status === OrderStatus.PARTIALLY_REFUNDED) &&
              !o.unitCostPrice &&
              o.packageId,
          )
          .map((o) => o.packageId!.toString()),
      ),
    ).map((id) => new Types.ObjectId(id));

    const pkgCostMap = new Map<string, string>();
    if (missingCostPackageIds.length > 0) {
      const pkgs = await this.connection
        .collection<{ _id: Types.ObjectId; costPrice?: unknown }>('packages')
        .find({ _id: { $in: missingCostPackageIds } }, { projection: { costPrice: 1 } })
        .toArray();
      for (const pkg of pkgs) {
        pkgCostMap.set(pkg._id.toString(), fromDecimal128(pkg.costPrice as never));
      }
    }

    const revenueStatuses = new Set<OrderStatus>([
      OrderStatus.COMPLETED,
      OrderStatus.PARTIALLY_REFUNDED,
      OrderStatus.REFUNDED,
    ]);

    let completedOrders = 0;
    let netRevenueUsdt = '0.0000';
    let netProfitUsdt = '0.0000';

    for (const order of orders) {
      const status = order.status;
      if (status === OrderStatus.COMPLETED || status === OrderStatus.PARTIALLY_REFUNDED) {
        completedOrders += 1;
      }
      if (!status || !revenueStatuses.has(status)) {
        continue;
      }

      const totalStr = fromDecimal128(order.totalAmount as never);
      const refundedStr = fromDecimal128(order.refundedAmount as never);
      const netSaleStr = subUsdt(totalStr, refundedStr);
      netRevenueUsdt = addUsdt(netRevenueUsdt, netSaleStr);

      let orderCogsStr = '0.0000';
      if (status === OrderStatus.COMPLETED || status === OrderStatus.PARTIALLY_REFUNDED) {
        const netQty = Math.max(0, (order.quantity ?? 1) - (order.refundedQuantity ?? 0));
        const unitCost = order.unitCostPrice
          ? fromDecimal128(order.unitCostPrice as never)
          : (order.packageId ? pkgCostMap.get(order.packageId.toString()) : undefined) ?? '0.0000';
        orderCogsStr = multiplyUsdt(unitCost, netQty);
      }

      const orderRefStr =
        (order.referralCommissionPaid ||
          order.referralCommissionStatus === ReferralCommissionStatus.PENDING) &&
        !order.referralCommissionClawedBack &&
        order.referralCommissionStatus !== ReferralCommissionStatus.CANCELLED &&
        order.referralCommissionAmount
          ? fromDecimal128(order.referralCommissionAmount as never)
          : '0.0000';

      const orderProfitStr = subUsdt(subUsdt(netSaleStr, orderCogsStr), orderRefStr);
      netProfitUsdt = addUsdt(netProfitUsdt, orderProfitStr);
    }

    return {
      completedOrders,
      totalOrders: orders.length,
      netRevenueUsdt,
      netProfitUsdt,
    };
  }

  /** Fetches a customer CRM detail view including referrer, direct referrals, and order profit stats. */
  async findById(id: string): Promise<UserDetailView> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid user id');
    }

    const doc = await this.userModel.findById(id).exec();
    if (!doc) {
      throw new NotFoundException('User not found');
    }

    const [referrerDoc, referredDocs, orderStats] = await Promise.all([
      doc.referredBy ? this.userModel.findById(doc.referredBy).exec() : Promise.resolve(null),
      this.userModel
        .find({ referredBy: doc._id })
        .sort({ createdAt: -1, _id: -1 })
        .limit(50)
        .exec(),
      this.computeCustomerOrderStats(doc._id),
    ]);

    return {
      ...this.toView(doc),
      referrer: referrerDoc ? this.toRefSummary(referrerDoc) : null,
      referredUsers: referredDocs.map((d) => this.toRefSummary(d)),
      orderStats,
    };
  }

  /** Finds a customer by Telegram user ID or returns null. */
  async findByTelegramId(telegramId: string): Promise<UserView | null> {
    const normalized = telegramId.trim();
    if (!normalized) {
      return null;
    }
    const doc = await this.userModel.findOne({ telegramId: normalized }).exec();
    return doc ? this.toView(doc) : null;
  }

  /** Updates a customer's status (ACTIVE / RESTRICTED / BLOCKED) and records an audit entry. */
  async updateStatus(
    id: string,
    dto: UpdateUserStatusDto,
    actor: AuditActorMeta,
  ): Promise<UserView> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid user id');
    }

    const existing = await this.userModel.findById(id).exec();
    if (!existing) {
      throw new NotFoundException('User not found');
    }

    const beforeSnapshot = this.toView(existing);
    const restrictionReason =
      dto.status === UserStatus.ACTIVE
        ? normalizeOptionalString(dto.restrictionReason)
        : (normalizeOptionalString(dto.restrictionReason) ?? existing.restrictionReason);

    const updated = await this.userModel
      .findByIdAndUpdate(
        id,
        {
          $set: {
            status: dto.status,
            restrictionReason,
          },
        },
        { new: true },
      )
      .exec();

    if (!updated) {
      throw new NotFoundException('User not found');
    }

    const afterSnapshot = this.toView(updated);
    await this.auditService.record({
      ...actor,
      action: 'USER_STATUS_UPDATED',
      module: 'users',
      targetId: afterSnapshot.id,
      beforeSnapshot,
      afterSnapshot,
    });

    return afterSnapshot;
  }

  /** Toggles a customer's VIP loyalty tier and records an audit entry. */
  async updateVipStatus(id: string, isVip: boolean, actor: AuditActorMeta): Promise<UserView> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid user id');
    }
    const existing = await this.userModel.findById(id).exec();
    if (!existing) {
      throw new NotFoundException('User not found');
    }

    const beforeSnapshot = this.toView(existing);
    const updated = await this.userModel
      .findByIdAndUpdate(id, { $set: { isVip: Boolean(isVip) } }, { new: true })
      .exec();
    if (!updated) {
      throw new NotFoundException('User not found');
    }

    const afterSnapshot = this.toView(updated);
    await this.auditService.record({
      ...actor,
      action: 'USER_VIP_UPDATED',
      module: 'users',
      targetId: afterSnapshot.id,
      beforeSnapshot: { isVip: beforeSnapshot.isVip },
      afterSnapshot: { isVip: afterSnapshot.isVip },
    });

    return afterSnapshot;
  }

  /** Computes monthly customer rankings by completed spend, order count, profit, and recent UIDs. */
  async getMonthlyLeaderboard(monthParam?: string): Promise<MonthlyLeaderboardResult> {
    const now = new Date();
    const defaultMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const month = monthParam?.trim() || defaultMonth;
    const match = month.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
    if (!match) {
      throw new BadRequestException('Invalid month format. Expected YYYY-MM');
    }

    const year = Number(match[1]);
    const monthIndex = Number(match[2]) - 1;
    const startUtc = new Date(Date.UTC(year, monthIndex, 1, 0, 0, 0, 0));
    const endUtc = new Date(Date.UTC(year, monthIndex + 1, 1, 0, 0, 0, 0));

    const orders = await this.connection
      .collection<{
        userId?: Types.ObjectId;
        packageId?: Types.ObjectId;
        status?: OrderStatus;
        quantity?: number;
        refundedQuantity?: number;
        totalAmount?: unknown;
        refundedAmount?: unknown;
        unitCostPrice?: unknown;
        referralCommissionPaid?: boolean;
        referralCommissionStatus?: string;
        referralCommissionClawedBack?: boolean;
        referralCommissionAmount?: unknown;
        customerInputsPlain?: Record<string, string>;
        createdAt?: Date;
      }>('orders')
      .find(
        { createdAt: { $gte: startUtc, $lt: endUtc } },
        {
          projection: {
            userId: 1,
            packageId: 1,
            status: 1,
            quantity: 1,
            refundedQuantity: 1,
            totalAmount: 1,
            refundedAmount: 1,
            unitCostPrice: 1,
            referralCommissionPaid: 1,
            referralCommissionStatus: 1,
            referralCommissionClawedBack: 1,
            referralCommissionAmount: 1,
            customerInputsPlain: 1,
            createdAt: 1,
          },
        },
      )
      .sort({ createdAt: -1 })
      .toArray();

    if (orders.length === 0) {
      return {
        month,
        summary: {
          month,
          totalCustomers: 0,
          vipCustomers: 0,
          totalRevenueUsdt: '0.0000',
          totalProfitUsdt: '0.0000',
          totalReferralCommissionUsdt: '0.0000',
          fulfilledOrders: 0,
          monthlyAvgUsdt: '0.0000',
        },
        topThree: [],
        items: [],
      };
    }

    const missingCostPackageIds = Array.from(
      new Set(
        orders
          .filter(
            (o) =>
              (o.status === OrderStatus.COMPLETED || o.status === OrderStatus.PARTIALLY_REFUNDED) &&
              !o.unitCostPrice &&
              o.packageId,
          )
          .map((o) => o.packageId!.toString()),
      ),
    ).map((id) => new Types.ObjectId(id));

    const pkgCostMap = new Map<string, string>();
    if (missingCostPackageIds.length > 0) {
      const pkgs = await this.connection
        .collection<{ _id: Types.ObjectId; costPrice?: unknown }>('packages')
        .find({ _id: { $in: missingCostPackageIds } }, { projection: { costPrice: 1 } })
        .toArray();
      for (const pkg of pkgs) {
        pkgCostMap.set(pkg._id.toString(), fromDecimal128(pkg.costPrice as never));
      }
    }

    const userIds = Array.from(
      new Set(orders.filter((o) => o.userId).map((o) => o.userId!.toString())),
    ).map((id) => new Types.ObjectId(id));
    const userDocs = await this.userModel
      .find({ _id: { $in: userIds } })
      .select('telegramId username firstName lastName status isVip')
      .lean()
      .exec();
    const userMap = new Map(userDocs.map((u) => [u._id.toString(), u]));

    const revenueStatuses = new Set<OrderStatus>([
      OrderStatus.COMPLETED,
      OrderStatus.PARTIALLY_REFUNDED,
      OrderStatus.REFUNDED,
    ]);

    const aggMap = new Map<
      string,
      {
        userId: string;
        totalSpentUsdt: string;
        netProfitUsdt: string;
        referralCommissionUsdt: string;
        totalOrders: number;
        completedOrders: number;
        uidSet: Set<string>;
        accountUids: string[];
        lastOrderAt: Date;
      }
    >();

    for (const order of orders) {
      if (!order.userId) continue;
      const uidStr = order.userId.toString();
      const createdAt = order.createdAt ? new Date(order.createdAt) : startUtc;
      let acc = aggMap.get(uidStr);
      if (!acc) {
        acc = {
          userId: uidStr,
          totalSpentUsdt: '0.0000',
          netProfitUsdt: '0.0000',
          referralCommissionUsdt: '0.0000',
          totalOrders: 0,
          completedOrders: 0,
          uidSet: new Set<string>(),
          accountUids: [],
          lastOrderAt: createdAt,
        };
        aggMap.set(uidStr, acc);
      }

      acc.totalOrders += 1;
      if (createdAt > acc.lastOrderAt) {
        acc.lastOrderAt = createdAt;
      }

      const plainInputs = order.customerInputsPlain ?? {};
      const preferredEntry =
        Object.entries(plainInputs).find(([k, v]) =>
          /uid|player|account|game_id|character|user_id|id/i.test(k) &&
          typeof v === 'string' &&
          v.trim().length > 0,
        ) ??
        Object.entries(plainInputs).find(
          ([, v]) => typeof v === 'string' && v.trim().length > 0,
        );
      if (preferredEntry) {
        const cleanedUid = preferredEntry[1].trim();
        if (cleanedUid && !acc.uidSet.has(cleanedUid)) {
          acc.uidSet.add(cleanedUid);
          acc.accountUids.push(cleanedUid);
        }
      }

      const status = order.status;
      if (status === OrderStatus.COMPLETED || status === OrderStatus.PARTIALLY_REFUNDED) {
        acc.completedOrders += 1;
      }
      if (!status || !revenueStatuses.has(status)) {
        continue;
      }

      const totalStr = fromDecimal128(order.totalAmount as never);
      const refundedStr = fromDecimal128(order.refundedAmount as never);
      const netSaleStr = subUsdt(totalStr, refundedStr);
      acc.totalSpentUsdt = addUsdt(acc.totalSpentUsdt, netSaleStr);

      let orderCogsStr = '0.0000';
      if (status === OrderStatus.COMPLETED || status === OrderStatus.PARTIALLY_REFUNDED) {
        const netQty = Math.max(0, (order.quantity ?? 1) - (order.refundedQuantity ?? 0));
        const unitCost = order.unitCostPrice
          ? fromDecimal128(order.unitCostPrice as never)
          : (order.packageId ? pkgCostMap.get(order.packageId.toString()) : undefined) ?? '0.0000';
        orderCogsStr = multiplyUsdt(unitCost, netQty);
      }

      const orderRefStr =
        (order.referralCommissionPaid ||
          order.referralCommissionStatus === ReferralCommissionStatus.PENDING) &&
        !order.referralCommissionClawedBack &&
        order.referralCommissionStatus !== ReferralCommissionStatus.CANCELLED &&
        order.referralCommissionAmount
          ? fromDecimal128(order.referralCommissionAmount as never)
          : '0.0000';

      const orderProfitStr = subUsdt(subUsdt(netSaleStr, orderCogsStr), orderRefStr);
      acc.netProfitUsdt = addUsdt(acc.netProfitUsdt, orderProfitStr);
      acc.referralCommissionUsdt = addUsdt(acc.referralCommissionUsdt, orderRefStr);
    }

    const unsortedEntries: Array<Omit<MonthlyLeaderboardEntry, 'rank'>> = [];
    for (const acc of aggMap.values()) {
      const userDoc = userMap.get(acc.userId);
      unsortedEntries.push({
        userId: acc.userId,
        telegramId: userDoc?.telegramId ?? acc.userId,
        username: userDoc?.username ?? null,
        firstName: userDoc?.firstName ?? null,
        lastName: userDoc?.lastName ?? null,
        status: userDoc?.status ?? UserStatus.ACTIVE,
        isVip: Boolean(userDoc?.isVip),
        totalSpentUsdt: acc.totalSpentUsdt,
        netProfitUsdt: acc.netProfitUsdt,
        referralCommissionUsdt: acc.referralCommissionUsdt,
        totalOrders: acc.totalOrders,
        completedOrders: acc.completedOrders,
        accountUids: acc.accountUids,
        latestUid: acc.accountUids[0] ?? null,
        lastOrderAt: acc.lastOrderAt,
      });
    }

    unsortedEntries.sort((a, b) => {
      const spendDiff = Number(b.totalSpentUsdt) - Number(a.totalSpentUsdt);
      if (Math.abs(spendDiff) > 0.00001) return spendDiff;
      if (b.completedOrders !== a.completedOrders) return b.completedOrders - a.completedOrders;
      return b.lastOrderAt.getTime() - a.lastOrderAt.getTime();
    });

    const items: MonthlyLeaderboardEntry[] = unsortedEntries.map((entry, idx) => ({
      ...entry,
      rank: idx + 1,
    }));

    let totalRevenueUsdt = '0.0000';
    let totalProfitUsdt = '0.0000';
    let totalReferralCommissionUsdt = '0.0000';
    let fulfilledOrders = 0;
    let vipCustomers = 0;

    for (const item of items) {
      totalRevenueUsdt = addUsdt(totalRevenueUsdt, item.totalSpentUsdt);
      totalProfitUsdt = addUsdt(totalProfitUsdt, item.netProfitUsdt);
      totalReferralCommissionUsdt = addUsdt(
        totalReferralCommissionUsdt,
        item.referralCommissionUsdt,
      );
      fulfilledOrders += item.completedOrders;
      if (item.isVip) vipCustomers += 1;
    }

    const totalCustomers = items.length;
    const monthlyAvgUsdt =
      totalCustomers > 0 ? (Number(totalRevenueUsdt) / totalCustomers).toFixed(4) : '0.0000';

    return {
      month,
      summary: {
        month,
        totalCustomers,
        vipCustomers,
        totalRevenueUsdt,
        totalProfitUsdt,
        totalReferralCommissionUsdt,
        fulfilledOrders,
        monthlyAvgUsdt,
      },
      topThree: items.slice(0, 3),
      items,
    };
  }
}
