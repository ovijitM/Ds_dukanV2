import { randomBytes } from 'node:crypto';
import {
  addUsdt,
  AdminWalletAdjustmentDto,
  compareUsdt,
  formatUsdt4,
  subUsdt,
  UserStatus,
  WalletReferenceType,
  WalletTxType,
} from '@dsdukan/shared';
import {
  BadRequestException,
  ConflictException,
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
import { User, UserDocument } from '../users/schemas/user.schema';
import {
  WalletTransaction,
  WalletTransactionDocument,
} from './schemas/wallet-transaction.schema';

export interface WalletTxView {
  id: string;
  txCode: string;
  userId: string;
  type: WalletTxType;
  amount: string;
  balanceBefore: string;
  balanceAfter: string;
  referenceType: WalletReferenceType;
  referenceId: string;
  referenceCode?: string | null;
  referenceDetail?: string | null;
  idempotencyKey: string;
  performedByStaffId: string | null;
  note: string;
  createdAt: Date;
}

export interface WalletTxPageResult {
  items: WalletTxView[];
  total: number;
  page: number;
  limit: number;
}

export interface DebitForPurchaseParams {
  userId: string;
  amount: string;
  referenceId: string;
  idempotencyKey: string;
  note: string;
  allowNonActiveBypass?: false;
}

export type CreditWalletTxType =
  | WalletTxType.DEPOSIT
  | WalletTxType.REFUND_CREDIT
  | WalletTxType.REFERRAL_COMMISSION
  | WalletTxType.ADMIN_CREDIT;

export interface CreditWalletParams {
  userId: string;
  type: CreditWalletTxType;
  amount: string;
  referenceType: WalletReferenceType;
  referenceId: string;
  idempotencyKey: string;
  note: string;
  performedByStaffId?: string;
  incrementReferralEarned?: boolean;
}

export type AllowNegativeDebitTxType =
  | WalletTxType.REFERRAL_CLAWBACK
  | WalletTxType.ADMIN_DEBIT;

export interface DebitAllowNegativeParams {
  userId: string;
  type: AllowNegativeDebitTxType;
  amount: string;
  referenceType: WalletReferenceType;
  referenceId: string;
  idempotencyKey: string;
  note: string;
  performedByStaffId?: string;
}

export interface WalletTxListQuery {
  page?: number;
  limit?: number;
  type?: WalletTxType;
}

interface InternalLedgerMutation {
  userId: string;
  type: WalletTxType;
  direction: 'CREDIT' | 'DEBIT';
  amount: string;
  referenceType: WalletReferenceType;
  referenceId: string;
  idempotencyKey: string;
  note: string;
  performedByStaffId?: string;
  requireActiveAndSufficient: boolean;
  incrementReferralEarned?: boolean;
}

const CREDIT_TX_TYPES = new Set<WalletTxType>([
  WalletTxType.DEPOSIT,
  WalletTxType.REFUND_CREDIT,
  WalletTxType.REFERRAL_COMMISSION,
  WalletTxType.ADMIN_CREDIT,
]);

const ALLOW_NEGATIVE_DEBIT_TX_TYPES = new Set<WalletTxType>([
  WalletTxType.REFERRAL_CLAWBACK,
  WalletTxType.ADMIN_DEBIT,
]);

function generateTxCode(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const suffix = randomBytes(5).toString('hex').toUpperCase();
  return `TX-${y}${m}${d}-${suffix}`;
}

function normalizePositiveUsdt(amount: string, label: string): string {
  let formatted: string;
  try {
    formatted = formatUsdt4(amount);
  } catch {
    throw new BadRequestException(`Invalid ${label} USDT amount`);
  }
  if (compareUsdt(formatted, '0.0000') <= 0) {
    throw new BadRequestException(`${label} amount must be greater than 0.0000`);
  }
  return formatted;
}

function normalizeRequiredString(value: string, fieldName: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new BadRequestException(`${fieldName} is required`);
  }
  return trimmed;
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
export class WalletService {
  private readonly logger = new Logger(WalletService.name);

  constructor(
    @InjectModel(WalletTransaction.name)
    private readonly walletTxModel: Model<WalletTransactionDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectConnection()
    private readonly connection: Connection,
    private readonly auditService: AuditService,
    @Optional()
    private readonly notificationsService?: NotificationsService,
  ) {}

  /** Maps a WalletTransaction Mongoose document to an immutable ledger DTO with 4-decimal USDT strings. */
  toView(doc: WalletTransactionDocument): WalletTxView {
    return {
      id: doc._id.toString(),
      txCode: doc.txCode,
      userId: doc.userId.toString(),
      type: doc.type,
      amount: fromDecimal128(doc.amount),
      balanceBefore: fromDecimal128(doc.balanceBefore),
      balanceAfter: fromDecimal128(doc.balanceAfter),
      referenceType: doc.referenceType,
      referenceId: doc.referenceId,
      idempotencyKey: doc.idempotencyKey,
      performedByStaffId: doc.performedByStaffId ?? null,
      note: doc.note,
      createdAt: doc.createdAt,
    };
  }

  private async applyLedgerMutation(
    input: InternalLedgerMutation,
    session: ClientSession,
  ): Promise<{ tx: WalletTxView; balanceAfter: string }> {
    if (!Types.ObjectId.isValid(input.userId)) {
      throw new BadRequestException('Invalid user id');
    }

    const idempotencyKey = normalizeRequiredString(input.idempotencyKey, 'idempotencyKey');
    const referenceId = normalizeRequiredString(input.referenceId, 'referenceId');
    const note = normalizeRequiredString(input.note, 'note');
    const normalizedAmount = normalizePositiveUsdt(input.amount, input.type);

    const existingTx = await this.walletTxModel
      .findOne({ idempotencyKey })
      .session(session)
      .exec();
    if (existingTx) {
      if (existingTx.userId.toString() !== input.userId) {
        throw new ConflictException('Idempotency key already belongs to a different user');
      }
      if (existingTx.type !== input.type) {
        throw new ConflictException(
          'Idempotency key already belongs to a different transaction type',
        );
      }
      const existingPositiveAmount = fromDecimal128(existingTx.amount).replace(/^-/, '');
      if (existingPositiveAmount !== normalizedAmount) {
        throw new ConflictException('Idempotency key already belongs to a different amount');
      }
      if (existingTx.referenceId !== referenceId) {
        throw new ConflictException(
          'Idempotency key already belongs to a different referenceId',
        );
      }
      const currentUser = await this.userModel.findById(input.userId).session(session).exec();
      const view = this.toView(existingTx);
      return {
        tx: view,
        balanceAfter: currentUser ? fromDecimal128(currentUser.walletBalance) : view.balanceAfter,
      };
    }

    const user = await this.userModel.findById(input.userId).session(session).exec();
    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (input.requireActiveAndSufficient && user.status !== UserStatus.ACTIVE) {
      throw new BadRequestException(
        `User account is ${user.status} and cannot complete purchases`,
      );
    }

    const balanceBefore = fromDecimal128(user.walletBalance);
    if (input.requireActiveAndSufficient && compareUsdt(balanceBefore, normalizedAmount) < 0) {
      throw new BadRequestException('Insufficient wallet balance');
    }

    const signedAmount =
      input.direction === 'CREDIT' ? normalizedAmount : subUsdt('0.0000', normalizedAmount);
    const balanceAfter = addUsdt(balanceBefore, signedAmount);

    const setPayload: Record<string, unknown> = {
      walletBalance: toDecimal128(balanceAfter),
    };
    if (input.incrementReferralEarned) {
      const earnedBefore = fromDecimal128(user.referralStats?.totalEarned);
      const earnedAfter = addUsdt(earnedBefore, normalizedAmount);
      setPayload['referralStats.totalEarned'] = toDecimal128(earnedAfter);
    }

    const updateFilter: FilterQuery<UserDocument> = input.requireActiveAndSufficient
      ? {
          _id: user._id,
          status: UserStatus.ACTIVE,
          walletBalance: user.walletBalance,
          $expr: { $gte: ['$walletBalance', toDecimal128(normalizedAmount)] },
        }
      : {
          _id: user._id,
          walletBalance: user.walletBalance,
        };

    const updatedUser = await this.userModel
      .findOneAndUpdate(updateFilter, { $set: setPayload }, { session, new: true })
      .exec();

    if (!updatedUser) {
      if (input.requireActiveAndSufficient) {
        throw new BadRequestException('Insufficient wallet balance or inactive user');
      }
      throw new ConflictException('Concurrent wallet balance update conflict');
    }

    const [createdTx] = await this.walletTxModel.create(
      [
        {
          txCode: generateTxCode(),
          userId: user._id,
          type: input.type,
          amount: toDecimal128(signedAmount),
          balanceBefore: toDecimal128(balanceBefore),
          balanceAfter: toDecimal128(balanceAfter),
          referenceType: input.referenceType,
          referenceId,
          idempotencyKey,
          performedByStaffId: input.performedByStaffId ?? null,
          note,
          createdAt: new Date(),
        },
      ],
      { session },
    );

    if (!createdTx) {
      throw new Error('Failed to persist wallet transaction');
    }

    return {
      tx: this.toView(createdTx),
      balanceAfter,
    };
  }

  /** Debits an ACTIVE user's wallet for an order purchase, rejecting insufficient funds atomically. */
  async debitForPurchase(
    params: DebitForPurchaseParams,
    session: ClientSession,
  ): Promise<{ tx: WalletTxView; balanceAfter: string }> {
    return this.applyLedgerMutation(
      {
        userId: params.userId,
        type: WalletTxType.PURCHASE_DEBIT,
        direction: 'DEBIT',
        amount: params.amount,
        referenceType: WalletReferenceType.ORDER,
        referenceId: params.referenceId,
        idempotencyKey: params.idempotencyKey,
        note: params.note,
        requireActiveAndSufficient: true,
      },
      session,
    );
  }

  /** Credits a user's wallet inside an ACID session (settling any negative balance automatically). */
  async credit(
    params: CreditWalletParams,
    session: ClientSession,
  ): Promise<{ tx: WalletTxView; balanceAfter: string }> {
    if (!CREDIT_TX_TYPES.has(params.type)) {
      throw new BadRequestException(`Invalid credit transaction type: ${params.type}`);
    }

    return this.applyLedgerMutation(
      {
        userId: params.userId,
        type: params.type,
        direction: 'CREDIT',
        amount: params.amount,
        referenceType: params.referenceType,
        referenceId: params.referenceId,
        idempotencyKey: params.idempotencyKey,
        note: params.note,
        performedByStaffId: params.performedByStaffId,
        requireActiveAndSufficient: false,
        incrementReferralEarned: params.incrementReferralEarned,
      },
      session,
    );
  }

  /** Debits a user's wallet inside an ACID session, allowing negative balance (clawbacks & admin debits). */
  async debitAllowNegative(
    params: DebitAllowNegativeParams,
    session: ClientSession,
  ): Promise<{ tx: WalletTxView; balanceAfter: string }> {
    if (!ALLOW_NEGATIVE_DEBIT_TX_TYPES.has(params.type)) {
      throw new BadRequestException(`Invalid negative-capable debit type: ${params.type}`);
    }

    return this.applyLedgerMutation(
      {
        userId: params.userId,
        type: params.type,
        direction: 'DEBIT',
        amount: params.amount,
        referenceType: params.referenceType,
        referenceId: params.referenceId,
        idempotencyKey: params.idempotencyKey,
        note: params.note,
        performedByStaffId: params.performedByStaffId,
        requireActiveAndSufficient: false,
      },
      session,
    );
  }

  private async findExistingAdminAdjustment(
    dto: AdminWalletAdjustmentDto,
    idempotencyKey: string,
    session?: ClientSession,
  ): Promise<{ userBalance: string; transaction: WalletTxView } | null> {
    const query = this.walletTxModel.findOne({ idempotencyKey });
    const existingTx = await (session ? query.session(session) : query).exec();
    if (!existingTx) {
      return null;
    }

    const expectedType =
      dto.direction === 'CREDIT' ? WalletTxType.ADMIN_CREDIT : WalletTxType.ADMIN_DEBIT;
    if (existingTx.userId.toString() !== dto.userId) {
      throw new ConflictException('Idempotency key already belongs to a different user');
    }
    if (existingTx.type !== expectedType) {
      throw new ConflictException('Idempotency key already belongs to a different transaction type');
    }
    const normalizedAmount = normalizePositiveUsdt(dto.amount, expectedType);
    const existingPositiveAmount = fromDecimal128(existingTx.amount).replace(/^-/, '');
    if (existingPositiveAmount !== normalizedAmount) {
      throw new ConflictException('Idempotency key already belongs to a different amount');
    }

    const userQuery = this.userModel.findById(dto.userId);
    const user = await (session ? userQuery.session(session) : userQuery).exec();
    const txView = this.toView(existingTx);
    return {
      userBalance: user ? fromDecimal128(user.walletBalance) : txView.balanceAfter,
      transaction: txView,
    };
  }

  /** Applies an idempotent admin CREDIT or DEBIT adjustment with ACID ledger and audit trail. */
  async adminAdjust(
    dto: AdminWalletAdjustmentDto,
    actor: AuditActorMeta,
  ): Promise<{ userBalance: string; transaction: WalletTxView }> {
    if (!Types.ObjectId.isValid(dto.userId)) {
      throw new BadRequestException('Invalid user id');
    }

    const idempotencyKey = normalizeRequiredString(dto.idempotencyKey, 'idempotencyKey');
    const note = normalizeRequiredString(dto.note, 'note');
    const maxAttempts = 3;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const session = await this.connection.startSession();
      try {
        let txResult: { userBalance: string; transaction: WalletTxView } | null = null;
        let isNewlyCreated = false;

        await session.withTransaction(async () => {
          txResult = null;
          isNewlyCreated = false;
          const existingResult = await this.findExistingAdminAdjustment(
            dto,
            idempotencyKey,
            session,
          );
          if (existingResult) {
            txResult = existingResult;
            return;
          }

          const mutationResult =
            dto.direction === 'CREDIT'
              ? await this.credit(
                  {
                    userId: dto.userId,
                    type: WalletTxType.ADMIN_CREDIT,
                    amount: dto.amount,
                    referenceType: WalletReferenceType.ADMIN_ADJUSTMENT,
                    referenceId: idempotencyKey,
                    idempotencyKey,
                    note,
                    performedByStaffId: actor.staffId,
                  },
                  session,
                )
              : await this.debitAllowNegative(
                  {
                    userId: dto.userId,
                    type: WalletTxType.ADMIN_DEBIT,
                    amount: dto.amount,
                    referenceType: WalletReferenceType.ADMIN_ADJUSTMENT,
                    referenceId: idempotencyKey,
                    idempotencyKey,
                    note,
                    performedByStaffId: actor.staffId,
                  },
                  session,
                );

          await this.auditService.record(
            {
              ...actor,
              action: 'WALLET_ADJUSTED',
              module: 'wallet',
              targetId: dto.userId,
              beforeSnapshot: {
                userId: dto.userId,
                walletBalance: mutationResult.tx.balanceBefore,
              },
              afterSnapshot: {
                userId: dto.userId,
                walletBalance: mutationResult.balanceAfter,
                transactionId: mutationResult.tx.id,
                txCode: mutationResult.tx.txCode,
                type: mutationResult.tx.type,
                amount: mutationResult.tx.amount,
                note: mutationResult.tx.note,
                idempotencyKey: mutationResult.tx.idempotencyKey,
              },
            },
            session,
          );

          txResult = {
            userBalance: mutationResult.balanceAfter,
            transaction: mutationResult.tx,
          };
          isNewlyCreated = true;
        });

        if (!txResult) {
          throw new Error('Wallet adjustment transaction produced no result');
        }

        const committedResult = txResult as { userBalance: string; transaction: WalletTxView };
        if (isNewlyCreated && this.notificationsService) {
          try {
            const user = await this.userModel
              .findById(dto.userId)
              .select('telegramId')
              .lean()
              .exec();
            if (user?.telegramId) {
              const positiveAmount = committedResult.transaction.amount.replace(/^-/, '');
              await this.notificationsService.enqueueCustomerMessage({
                chatId: user.telegramId,
                html: CUSTOMER_COPY.adminWalletAdjusted({
                  direction: dto.direction,
                  amount: positiveAmount,
                  balanceAfter: committedResult.userBalance,
                  note,
                  txCode: committedResult.transaction.txCode,
                }),
                jobId: `wallet_adj_${committedResult.transaction.id}`,
                metadata: {
                  kind: committedResult.transaction.type,
                  userId: dto.userId,
                  txId: committedResult.transaction.id,
                },
              });
            }
          } catch (notifyErr: unknown) {
            const message =
              notifyErr instanceof Error ? notifyErr.message : String(notifyErr);
            this.logger.warn(
              `Post-commit notification failed (wallet:${committedResult.transaction.id}): ${message}`,
            );
          }
        }

        return committedResult;
      } catch (err: unknown) {
        if (isDuplicateKeyError(err)) {
          const raceExisting = await this.findExistingAdminAdjustment(dto, idempotencyKey);
          if (raceExisting) {
            return raceExisting;
          }
          if (attempt < maxAttempts - 1) {
            continue;
          }
        }
        throw err;
      } finally {
        await session.endSession();
      }
    }

    throw new Error('Exhausted retries during wallet adjustment');
  }

  /** Lists paginated immutable wallet ledger entries for a customer with optional type filter. */
  async listUserTransactions(
    userId: string,
    query: WalletTxListQuery,
  ): Promise<WalletTxPageResult> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid user id');
    }

    const exists = await this.userModel.exists({ _id: userId }).exec();
    if (!exists) {
      throw new NotFoundException('User not found');
    }

    const page = Math.max(1, Math.trunc(Number.isFinite(query.page) ? (query.page as number) : 1));
    const limit = Math.min(
      100,
      Math.max(1, Math.trunc(Number.isFinite(query.limit) ? (query.limit as number) : 25)),
    );

    const filter: FilterQuery<WalletTransactionDocument> = {
      userId: new Types.ObjectId(userId),
    };
    if (query.type) {
      filter.type = query.type;
    }

    const [docs, total] = await Promise.all([
      this.walletTxModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.walletTxModel.countDocuments(filter),
    ]);

    const depositIds = Array.from(
      new Set(
        docs
          .filter(
            (d) =>
              d.referenceType === WalletReferenceType.DEPOSIT &&
              Types.ObjectId.isValid(d.referenceId),
          )
          .map((d) => d.referenceId),
      ),
    ).map((id) => new Types.ObjectId(id));

    const orderIds = Array.from(
      new Set(
        docs
          .filter(
            (d) =>
              (d.referenceType === WalletReferenceType.ORDER ||
                d.referenceType === WalletReferenceType.REFERRAL) &&
              Types.ObjectId.isValid(d.referenceId),
          )
          .map((d) => d.referenceId),
      ),
    ).map((id) => new Types.ObjectId(id));

    const [depositRows, orderRows] = await Promise.all([
      depositIds.length > 0
        ? this.connection
            .collection<{
              _id: Types.ObjectId;
              depositCode?: string;
              providerOrderId?: string;
              providerTxId?: string;
              txHash?: string;
            }>('deposits')
            .find(
              { _id: { $in: depositIds } },
              {
                projection: {
                  depositCode: 1,
                  providerOrderId: 1,
                  providerTxId: 1,
                  txHash: 1,
                },
              },
            )
            .toArray()
        : Promise.resolve([]),
      orderIds.length > 0
        ? this.connection
            .collection<{ _id: Types.ObjectId; orderCode?: string }>('orders')
            .find({ _id: { $in: orderIds } }, { projection: { orderCode: 1 } })
            .toArray()
        : Promise.resolve([]),
    ]);

    const depositMap = new Map(depositRows.map((row) => [row._id.toString(), row]));
    const orderMap = new Map(orderRows.map((row) => [row._id.toString(), row]));

    return {
      items: docs.map((doc) => {
        const view = this.toView(doc);
        if (doc.referenceType === WalletReferenceType.DEPOSIT) {
          const dep = depositMap.get(doc.referenceId);
          const externalRef = dep?.providerOrderId || dep?.providerTxId || dep?.txHash || null;
          return {
            ...view,
            referenceCode: dep?.depositCode ?? null,
            referenceDetail: externalRef,
          };
        }
        if (
          doc.referenceType === WalletReferenceType.ORDER ||
          doc.referenceType === WalletReferenceType.REFERRAL
        ) {
          const ord = orderMap.get(doc.referenceId);
          return {
            ...view,
            referenceCode: ord?.orderCode ?? null,
            referenceDetail: null,
          };
        }
        return {
          ...view,
          referenceCode: doc.txCode,
          referenceDetail: null,
        };
      }),
      total,
      page,
      limit,
    };
  }
}
