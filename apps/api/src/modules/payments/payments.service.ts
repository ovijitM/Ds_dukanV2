import { randomBytes } from 'node:crypto';
import {
  BSC_USDT_CONTRACT,
  compareUsdt,
  createDepositIntentSchema,
  DepositExceptionCode,
  DepositMethod,
  DepositStatus,
  parseUsdt,
  ReconcileDepositDto,
  reconcileDepositSchema,
  roundDownUsdt4,
  UserStatus,
  verifyBinanceFallbackSchema,
  WalletReferenceType,
  WalletTxType,
} from '@dsdukan/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, FilterQuery, Model, Types } from 'mongoose';
import { fromDecimal128, toDecimal128 } from '../../common/db/decimal128.util';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import { CUSTOMER_COPY } from '../notifications/customer-copy';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService, SystemSettingsView } from '../settings/settings.service';
import { User, UserDocument } from '../users/schemas/user.schema';
import { WalletService } from '../wallet/wallet.service';
import {
  BINANCE_PAY_CLIENT,
  BinancePayTransactionRecord,
  BinancePollSummary,
  BSC_RPC_CLIENT,
  BYBIT_PAY_CLIENT,
  CreditDepositParams,
  DepositDetailView,
  DepositsPageResult,
  DepositsStatusSummary,
  DepositVerificationResult,
  DepositView,
  IBinancePayClient,
  IBscRpcClient,
  IBybitPayClient,
  IPaymentsQueueTransport,
  ListDepositsQuery,
  PAYMENTS_QUEUE_TRANSPORT,
  RecordDepositExceptionParams,
} from './payments.types';
import { Deposit, DepositDocument } from './schemas/deposit.schema';

export type { BinancePollSummary } from './payments.types';

interface UserSummaryInfo {
  telegramId: string;
  username: string | null;
}

interface InternalCreditParams extends CreditDepositParams {
  audit?: {
    actor: AuditActorMeta;
    action: string;
  };
}

function generateDepositCode(): string {
  return `DEP-${randomBytes(3).toString('hex').toUpperCase()}`;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeNonEmpty(value?: string | null): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeTxHash(value?: string | null): string | undefined {
  const normalized = normalizeNonEmpty(value);
  return normalized ? normalized.toLowerCase() : undefined;
}

function noteContainsDepositCode(note: string | null | undefined, depositCode: string): boolean {
  if (!note) {
    return false;
  }
  const normalizedNote = note.trim().toUpperCase();
  const normalizedCode = depositCode.trim().toUpperCase();
  if (!normalizedNote || !normalizedCode) {
    return false;
  }
  const regex = new RegExp(`(^|[^A-Z0-9])${escapeRegex(normalizedCode)}([^A-Z0-9]|$)`);
  return regex.test(normalizedNote);
}

function parsePositiveIncomingAmount(amount: string): string | null {
  try {
    const rawDec = parseUsdt(amount.trim());
    if (rawDec.lte(0)) {
      return null;
    }
    return roundDownUsdt4(rawDec);
  } catch {
    return null;
  }
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: number }).code === 11000
  );
}

function hasTransientTransactionError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const e = err as {
    code?: number;
    codeName?: string;
    hasErrorLabel?: (label: string) => boolean;
    errorLabels?: string[];
  };
  if (typeof e.hasErrorLabel === 'function') {
    if (
      e.hasErrorLabel('TransientTransactionError') ||
      e.hasErrorLabel('UnknownTransactionCommitResult')
    ) {
      return true;
    }
  }
  if (Array.isArray(e.errorLabels)) {
    if (
      e.errorLabels.includes('TransientTransactionError') ||
      e.errorLabels.includes('UnknownTransactionCommitResult')
    ) {
      return true;
    }
  }
  return e.code === 112 || e.codeName === 'WriteConflict';
}

function mergeProviderMeta(
  existing: Record<string, unknown> | null | undefined,
  incoming: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (incoming === null) {
    return null;
  }
  if (!incoming) {
    return existing ?? null;
  }
  if (existing && typeof existing === 'object') {
    return { ...existing, ...incoming };
  }
  return { ...incoming };
}

function normalizeUsdtOrThrow(amount: string, label: string): string {
  try {
    return roundDownUsdt4(amount);
  } catch {
    throw new BadRequestException(`Invalid ${label} USDT amount`);
  }
}

interface DepositMetadataPatch {
  observedAmount?: string | null;
  network?: string | null;
  tokenContract?: string | null;
  receivingAddress?: string | null;
  senderAccountId?: string | null;
  providerOrderId?: string;
  providerTxId?: string;
  txHash?: string;
  blockNumber?: number | null;
  confirmations?: number | null;
  providerTimestamp?: Date | null;
  providerMeta?: Record<string, unknown> | null;
}

function buildOptionalDepositSetFields(
  existingMeta: Record<string, unknown> | null | undefined,
  patch: DepositMetadataPatch,
): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  const providerOrderId = normalizeNonEmpty(patch.providerOrderId);
  const providerTxId = normalizeNonEmpty(patch.providerTxId);
  const txHash = normalizeTxHash(patch.txHash);

  if (patch.observedAmount !== undefined) {
    fields.observedAmount =
      patch.observedAmount === null
        ? null
        : toDecimal128(normalizeUsdtOrThrow(patch.observedAmount, 'observed'));
  }
  if (patch.network !== undefined) fields.network = patch.network;
  if (patch.tokenContract !== undefined) {
    fields.tokenContract = patch.tokenContract ? patch.tokenContract.trim().toLowerCase() : null;
  }
  if (patch.receivingAddress !== undefined) fields.receivingAddress = patch.receivingAddress;
  if (patch.senderAccountId !== undefined) fields.senderAccountId = patch.senderAccountId;
  if (providerOrderId) fields.providerOrderId = providerOrderId;
  if (providerTxId) fields.providerTxId = providerTxId;
  if (txHash) fields.txHash = txHash;
  if (patch.blockNumber !== undefined) fields.blockNumber = patch.blockNumber;
  if (patch.confirmations !== undefined) fields.confirmations = patch.confirmations;
  if (patch.providerTimestamp !== undefined) fields.providerTimestamp = patch.providerTimestamp;
  if (patch.providerMeta !== undefined) {
    fields.providerMeta = mergeProviderMeta(existingMeta, patch.providerMeta);
  }
  return fields;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @InjectModel(Deposit.name)
    private readonly depositModel: Model<DepositDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectConnection()
    private readonly connection: Connection,
    private readonly walletService: WalletService,
    private readonly settingsService: SettingsService,
    private readonly auditService: AuditService,
    @Optional()
    private readonly notificationsService?: NotificationsService,
    @Optional()
    @Inject(BINANCE_PAY_CLIENT)
    protected readonly binancePayClient?: IBinancePayClient,
    @Optional()
    @Inject(BYBIT_PAY_CLIENT)
    protected readonly bybitPayClient?: IBybitPayClient,
    @Optional()
    @Inject(BSC_RPC_CLIENT)
    protected readonly bscRpcClient?: IBscRpcClient,
    @Optional()
    @Inject(PAYMENTS_QUEUE_TRANSPORT)
    protected readonly paymentsQueueTransport?: IPaymentsQueueTransport,
  ) {}

  private async enqueuePostCommitNotification(
    contextLabel: string,
    task: () => Promise<void>,
  ): Promise<void> {
    if (!this.notificationsService) {
      return;
    }
    try {
      await task();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Post-commit notification failed (${contextLabel}): ${message}`);
    }
  }

  private async executeTransactionWithRetry<T>(
    fn: (session: ClientSession) => Promise<T>,
    maxAttempts = 5,
  ): Promise<T> {
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const session = await this.connection.startSession();
      try {
        let result!: T;
        await session.withTransaction(async () => {
          result = await fn(session);
        });
        return result;
      } catch (err: unknown) {
        if (hasTransientTransactionError(err) && attempt < maxAttempts - 1) {
          await new Promise((resolve) => setTimeout(resolve, 10 + attempt * 15));
          continue;
        }
        throw err;
      } finally {
        await session.endSession();
      }
    }
    throw new Error('Exhausted MongoDB transaction retry attempts');
  }

  private async loadUserMap(docs: DepositDocument[]): Promise<Map<string, UserSummaryInfo>> {
    if (docs.length === 0) {
      return new Map();
    }
    const userIds = Array.from(new Set(docs.map((d) => d.userId.toString()))).map(
      (id) => new Types.ObjectId(id),
    );
    const userDocs = await this.userModel
      .find({ _id: { $in: userIds } })
      .select('telegramId username')
      .lean()
      .exec();

    return new Map(
      userDocs.map((u) => [
        u._id.toString(),
        { telegramId: u.telegramId, username: u.username ?? null },
      ]),
    );
  }

  private async loadSingleUserInfo(userId: Types.ObjectId): Promise<UserSummaryInfo | undefined> {
    const u = await this.userModel
      .findById(userId)
      .select('telegramId username')
      .lean()
      .exec();
    return u ? { telegramId: u.telegramId, username: u.username ?? null } : undefined;
  }

  /** Maps a Deposit document into a safe summary view with 4-decimal USDT strings. */
  toView(doc: DepositDocument, userInfo?: UserSummaryInfo): DepositView {
    return {
      id: doc._id.toString(),
      depositCode: doc.depositCode,
      userId: doc.userId.toString(),
      userTelegramId: userInfo?.telegramId ?? null,
      userUsername: userInfo?.username ?? null,
      method: doc.method,
      requestedAmount:
        doc.requestedAmount !== null && doc.requestedAmount !== undefined
          ? fromDecimal128(doc.requestedAmount)
          : null,
      creditedAmount: fromDecimal128(doc.creditedAmount),
      observedAmount:
        doc.observedAmount !== null && doc.observedAmount !== undefined
          ? fromDecimal128(doc.observedAmount)
          : null,
      network: doc.network ?? null,
      tokenContract: doc.tokenContract ?? null,
      receivingAddress: doc.receivingAddress ?? null,
      senderAccountId: doc.senderAccountId ?? null,
      providerOrderId: doc.providerOrderId ?? null,
      providerTxId: doc.providerTxId ?? null,
      txHash: doc.txHash ?? null,
      blockNumber: doc.blockNumber ?? null,
      confirmations: doc.confirmations ?? null,
      status: doc.status,
      exceptionCode: doc.exceptionCode ?? null,
      verifiedAt: doc.verifiedAt ?? null,
      reconciledByStaffId: doc.reconciledByStaffId ?? null,
      exceptionReason: doc.exceptionReason ?? null,
      providerTimestamp: doc.providerTimestamp ?? null,
      expiresAt: doc.expiresAt ?? null,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  /** Maps a Deposit document into a detailed view including raw provider metadata. */
  toDetailView(doc: DepositDocument, userInfo?: UserSummaryInfo): DepositDetailView {
    return {
      ...this.toView(doc, userInfo),
      providerMeta: doc.providerMeta ?? null,
    };
  }

  private async computeSummary(
    matchFilter: FilterQuery<DepositDocument> = {},
  ): Promise<DepositsStatusSummary> {
    const pipeline = [
      ...(Object.keys(matchFilter).length > 0 ? [{ $match: matchFilter }] : []),
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          totalCredited: { $sum: '$creditedAmount' },
        },
      },
    ];

    const rows = await this.depositModel
      .aggregate<{
        _id: DepositStatus;
        count: number;
        totalCredited: Types.Decimal128 | string | null;
      }>(pipeline)
      .exec();

    const summary: DepositsStatusSummary = {
      pending: 0,
      confirming: 0,
      exception: 0,
      verifiedCredited: 0,
      expired: 0,
      totalVerifiedUsdt: '0.0000',
    };

    for (const row of rows) {
      switch (row._id) {
        case DepositStatus.PENDING:
          summary.pending = row.count;
          break;
        case DepositStatus.CONFIRMING:
          summary.confirming = row.count;
          break;
        case DepositStatus.EXCEPTION:
          summary.exception = row.count;
          break;
        case DepositStatus.VERIFIED_CREDITED:
          summary.verifiedCredited = row.count;
          summary.totalVerifiedUsdt = fromDecimal128(row.totalCredited);
          break;
        case DepositStatus.EXPIRED:
          summary.expired = row.count;
          break;
      }
    }

    return summary;
  }

  /** Creates a new PENDING deposit intent after checking maintenanceMode and ACTIVE account status. */
  async createDepositIntent(params: {
    userId: string;
    method: DepositMethod;
    requestedAmount?: string | null;
    now?: Date;
  }): Promise<DepositView> {
    if (!Types.ObjectId.isValid(params.userId)) {
      throw new BadRequestException('Invalid user id');
    }

    const parsed = createDepositIntentSchema.safeParse({
      method: params.method,
      requestedAmount: params.requestedAmount,
    });
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        errors: parsed.error.flatten(),
      });
    }

    const settings = await this.settingsService.getFreshSettings();
    if (settings.maintenanceMode) {
      throw new ServiceUnavailableException(
        settings.maintenanceMessage || 'Store is temporarily under maintenance.',
      );
    }

    const user = await this.userModel.findById(params.userId).exec();
    if (!user) {
      throw new NotFoundException('User not found');
    }
    if (user.status === UserStatus.RESTRICTED || user.status === UserStatus.BLOCKED) {
      throw new ForbiddenException(
        user.restrictionReason
          ? `Account is ${user.status}: ${user.restrictionReason}`
          : `Account is ${user.status} and cannot create deposits`,
      );
    }

    const now = params.now ?? new Date();
    const { method, requestedAmount } = parsed.data;

    let network: string | null = null;
    let tokenContract: string | null = null;
    let receivingAddress: string | null = null;
    let expiresAt: Date | null = null;

    if (method === DepositMethod.BINANCE_PAY_RO) {
      receivingAddress = settings.binancePayId.trim() || null;
      expiresAt = new Date(now.getTime() + settings.binanceNoteGraceMinutes * 60_000);
    } else if (method === DepositMethod.BYBIT_PAY_RO) {
      receivingAddress = settings.bybitUid.trim() || null;
    } else if (method === DepositMethod.BEP20_USDT) {
      network = 'BSC';
      tokenContract = BSC_USDT_CONTRACT;
      receivingAddress = settings.bep20ReceivingAddress.trim() || null;
    }

    const maxAttempts = 5;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const [created] = await this.depositModel.create([
          {
            depositCode: generateDepositCode(),
            userId: user._id,
            method,
            requestedAmount: requestedAmount ? toDecimal128(requestedAmount) : null,
            creditedAmount: toDecimal128('0.0000'),
            observedAmount: null,
            network,
            tokenContract,
            receivingAddress,
            status: DepositStatus.PENDING,
            expiresAt,
            createdAt: now,
            updatedAt: now,
          },
        ]);
        if (!created) {
          throw new Error('Failed to create deposit document');
        }
        return this.toView(created, {
          telegramId: user.telegramId,
          username: user.username ?? null,
        });
      } catch (err: unknown) {
        if (isDuplicateKeyError(err) && attempt < maxAttempts - 1) {
          continue;
        }
        throw err;
      }
    }

    throw new Error('Exhausted depositCode generation retries');
  }

  private async creditDepositInternal(
    params: InternalCreditParams,
  ): Promise<{ deposit: DepositView; balanceAfter: string; newlyCredited: boolean }> {
    if (!Types.ObjectId.isValid(params.depositId)) {
      throw new BadRequestException('Invalid deposit id');
    }

    const normalizedAmount = normalizeUsdtOrThrow(params.creditedAmount, 'credited');
    if (compareUsdt(normalizedAmount, '0.0000') <= 0) {
      throw new BadRequestException('Credited amount must be greater than 0.0000');
    }

    let txResult: {
      doc: DepositDocument;
      user: UserDocument;
      balanceAfter: string;
      newlyCredited: boolean;
    };

    try {
      txResult = await this.executeTransactionWithRetry(async (session) => {
        const existing = await this.depositModel
          .findById(params.depositId)
          .session(session)
          .exec();
        if (!existing) {
          throw new NotFoundException('Deposit not found');
        }

        const user = await this.userModel.findById(existing.userId).session(session).exec();
        if (!user) {
          throw new NotFoundException('User not found');
        }

        if (existing.status === DepositStatus.VERIFIED_CREDITED) {
          return {
            doc: existing,
            user,
            balanceAfter: fromDecimal128(user.walletBalance),
            newlyCredited: false,
          };
        }

        const userInfo: UserSummaryInfo = {
          telegramId: user.telegramId,
          username: user.username ?? null,
        };
        const beforeSnapshot = params.audit ? this.toDetailView(existing, userInfo) : undefined;

        const setPayload: Record<string, unknown> = {
          status: DepositStatus.VERIFIED_CREDITED,
          creditedAmount: toDecimal128(normalizedAmount),
          verifiedAt: params.verifiedAt ?? new Date(),
          ...buildOptionalDepositSetFields(existing.providerMeta, params),
        };
        if (params.reconciledByStaffId !== undefined) {
          setPayload.reconciledByStaffId = params.reconciledByStaffId;
        }

        const updated = await this.depositModel
          .findOneAndUpdate(
            { _id: existing._id, status: { $ne: DepositStatus.VERIFIED_CREDITED } },
            { $set: setPayload },
            { new: true, session },
          )
          .exec();

        if (!updated) {
          const raced = await this.depositModel
            .findById(existing._id)
            .session(session)
            .exec();
          if (raced && raced.status === DepositStatus.VERIFIED_CREDITED) {
            const freshUser = await this.userModel
              .findById(raced.userId)
              .session(session)
              .exec();
            const resolvedUser = freshUser ?? user;
            return {
              doc: raced,
              user: resolvedUser,
              balanceAfter: fromDecimal128(resolvedUser.walletBalance),
              newlyCredited: false,
            };
          }
          throw new ConflictException('Concurrent deposit update conflict');
        }

        const walletRes = await this.walletService.credit(
          {
            userId: updated.userId.toString(),
            type: WalletTxType.DEPOSIT,
            amount: normalizedAmount,
            referenceType: WalletReferenceType.DEPOSIT,
            referenceId: updated._id.toString(),
            idempotencyKey: `dep_credit:${updated._id.toString()}`,
            note:
              params.note?.trim() || `Deposit ${updated.depositCode} (${updated.method})`,
            performedByStaffId: params.reconciledByStaffId ?? undefined,
          },
          session,
        );

        if (params.audit) {
          await this.auditService.record(
            {
              ...params.audit.actor,
              action: params.audit.action,
              module: 'payments',
              targetId: updated._id.toString(),
              beforeSnapshot,
              afterSnapshot: this.toDetailView(updated, userInfo),
            },
            session,
          );
        }

        return {
          doc: updated,
          user,
          balanceAfter: walletRes.balanceAfter,
          newlyCredited: true,
        };
      });
    } catch (err: unknown) {
      if (isDuplicateKeyError(err)) {
        throw new ConflictException({
          code: 'ALREADY_CLAIMED',
          message: 'Transfer reference has already been claimed by another deposit',
        });
      }
      throw err;
    }

    const userInfo: UserSummaryInfo = {
      telegramId: txResult.user.telegramId,
      username: txResult.user.username ?? null,
    };
    const view = this.toView(txResult.doc, userInfo);

    if (txResult.newlyCredited && txResult.user.telegramId) {
      const notifications = this.notificationsService;
      if (notifications) {
        await this.enqueuePostCommitNotification(`deposit-credit:${view.id}`, async () => {
          await notifications.enqueueCustomerMessage({
            chatId: txResult.user.telegramId,
            html: CUSTOMER_COPY.depositCredited({
              depositCode: view.depositCode,
              method: view.method,
              creditedAmount: view.creditedAmount,
              newBalance: txResult.balanceAfter,
              txRef: view.txHash ?? view.providerTxId ?? view.providerOrderId ?? null,
            }),
            jobId: `dep_credit_${view.id}`,
            metadata: {
              kind: 'DEPOSIT_CREDITED',
              userId: view.userId,
              txId: view.id,
            },
          });
        });
      }
    }

    return {
      deposit: view,
      balanceAfter: txResult.balanceAfter,
      newlyCredited: txResult.newlyCredited,
    };
  }

  /**
   * Atomically verifies and credits a deposit inside a MongoDB ACID transaction,
   * settling any negative balance and notifying the customer strictly once.
   */
  async creditDepositAtomically(
    params: CreditDepositParams,
  ): Promise<{ deposit: DepositView; balanceAfter: string; newlyCredited: boolean }> {
    return this.creditDepositInternal(params);
  }

  /** Records an uncredited deposit anomaly as EXCEPTION while keeping creditedAmount at 0.0000. */
  async recordDepositException(params: RecordDepositExceptionParams): Promise<DepositView> {
    if (!Types.ObjectId.isValid(params.depositId)) {
      throw new BadRequestException('Invalid deposit id');
    }
    const reason = params.exceptionReason.trim();
    if (!reason) {
      throw new BadRequestException('exceptionReason is required');
    }

    const existing = await this.depositModel.findById(params.depositId).exec();
    if (!existing) {
      throw new NotFoundException('Deposit not found');
    }
    if (existing.status === DepositStatus.VERIFIED_CREDITED) {
      throw new ConflictException('Verified deposit cannot be moved to EXCEPTION');
    }

    const setPayload: Record<string, unknown> = {
      status: DepositStatus.EXCEPTION,
      exceptionCode: params.exceptionCode,
      exceptionReason: reason,
      ...buildOptionalDepositSetFields(existing.providerMeta, params),
    };

    let updated: DepositDocument | null;
    try {
      updated = await this.depositModel
        .findOneAndUpdate(
          { _id: existing._id, status: { $ne: DepositStatus.VERIFIED_CREDITED } },
          { $set: setPayload },
          { new: true },
        )
        .exec();
    } catch (err: unknown) {
      if (isDuplicateKeyError(err)) {
        throw new ConflictException({
          code: 'ALREADY_CLAIMED',
          message: 'Transfer reference has already been claimed by another deposit',
        });
      }
      throw err;
    }

    if (!updated) {
      throw new ConflictException('Verified deposit cannot be moved to EXCEPTION');
    }

    const userInfo = await this.loadSingleUserInfo(updated.userId);
    const view = this.toView(updated, userInfo);

    const alreadySameException =
      existing.status === DepositStatus.EXCEPTION &&
      existing.exceptionCode === params.exceptionCode &&
      existing.exceptionReason === reason;

    if (params.notifyCustomer !== false && !alreadySameException && userInfo?.telegramId) {
      const notifications = this.notificationsService;
      if (notifications) {
        await this.enqueuePostCommitNotification(`deposit-exception:${view.id}`, async () => {
          await notifications.enqueueCustomerMessage({
            chatId: userInfo.telegramId,
            html: CUSTOMER_COPY.depositException({
              depositCode: view.depositCode,
              method: view.method,
              exceptionCode: params.exceptionCode,
              observedAmount: view.observedAmount,
              reason,
            }),
            jobId: `dep_exc_${view.id}_${params.exceptionCode}`,
            metadata: {
              kind: 'DEPOSIT_EXCEPTION',
              userId: view.userId,
              txId: view.id,
            },
          });
        });
      }
    }

    return view;
  }

  /** Expires PENDING Binance Pay deposits whose note-matching grace window has elapsed. */
  async expireStaleBinanceDeposits(now?: Date): Promise<number> {
    const cutoff = now ?? new Date();
    const res = await this.depositModel
      .updateMany(
        {
          method: DepositMethod.BINANCE_PAY_RO,
          status: DepositStatus.PENDING,
          expiresAt: { $ne: null, $lte: cutoff },
        },
        { $set: { status: DepositStatus.EXPIRED } },
      )
      .exec();
    return res.modifiedCount ?? 0;
  }

  private async findClaimedDepositByProviderRefs(
    providerOrderId?: string,
    providerTxId?: string,
  ): Promise<DepositDocument | null> {
    const orClauses: FilterQuery<DepositDocument>[] = [];
    const normOrderId = normalizeNonEmpty(providerOrderId);
    const normTxId = normalizeNonEmpty(providerTxId);
    if (normOrderId) {
      orClauses.push({ providerOrderId: normOrderId });
    }
    if (normTxId) {
      orClauses.push({ providerTxId: normTxId });
    }
    if (orClauses.length === 0) {
      return null;
    }
    return this.depositModel.findOne({ $or: orClauses }).exec();
  }

  private async fetchBinanceTransactionsLookback(
    startTime: number,
    endTime: number,
    maxPages = 10,
  ): Promise<BinancePayTransactionRecord[]> {
    if (!this.binancePayClient) {
      return [];
    }

    const pageLimit = 100;
    const seenTxIds = new Set<string>();
    const collected: BinancePayTransactionRecord[] = [];
    let cursorEnd = endTime;

    for (let page = 0; page < maxPages; page += 1) {
      if (cursorEnd < startTime) {
        break;
      }

      const batch = await this.binancePayClient.fetchRecentTransactions({
        startTime,
        endTime: cursorEnd,
        limit: pageLimit,
      });
      if (batch.length === 0) {
        break;
      }

      let oldestTime = Number.POSITIVE_INFINITY;
      let addedNew = false;
      for (const tx of batch) {
        if (tx.transactionTime < oldestTime) {
          oldestTime = tx.transactionTime;
        }
        if (!seenTxIds.has(tx.transactionId)) {
          seenTxIds.add(tx.transactionId);
          collected.push(tx);
          addedNew = true;
        }
      }

      if (batch.length < pageLimit || !addedNew || !Number.isFinite(oldestTime)) {
        break;
      }
      const nextCursorEnd = oldestTime - 1;
      if (nextCursorEnd >= cursorEnd) {
        break;
      }
      cursorEnd = nextCursorEnd;
    }

    return collected;
  }

  private async settleBinanceTransfer(params: {
    depositId: string;
    depositCode: string;
    tx: BinancePayTransactionRecord;
    truncatedAmount4: string;
    settings: SystemSettingsView;
    now: Date;
    source: 'binance_poll' | 'binance_fallback';
    checkLookback: boolean;
    creditNote: string;
  }): Promise<DepositVerificationResult> {
    const normalizedCurrency = params.tx.currency.trim().toUpperCase();
    const providerOrderId = normalizeNonEmpty(params.tx.orderId);
    const providerTxId = normalizeNonEmpty(params.tx.transactionId);
    const senderAccountId = normalizeNonEmpty(params.tx.payerBinanceId) ?? null;
    const providerTimestamp = new Date(params.tx.transactionTime);
    const baseMeta: Record<string, unknown> = {
      source: params.source,
      currency: normalizedCurrency,
      rawAmount: params.tx.amount,
      note: params.tx.note,
      raw: params.tx.raw ?? null,
    };

    if (normalizedCurrency !== 'USDT') {
      const excDeposit = await this.recordDepositException({
        depositId: params.depositId,
        exceptionCode: DepositExceptionCode.NON_USDT_ASSET,
        exceptionReason: `Received ${normalizedCurrency || 'UNKNOWN'} instead of USDT via Binance Pay`,
        observedAmount: params.truncatedAmount4,
        senderAccountId,
        providerOrderId,
        providerTxId,
        providerTimestamp,
        providerMeta: baseMeta,
        notifyCustomer: true,
      });
      return {
        outcome: 'EXCEPTION',
        deposit: excDeposit,
        message: `Non-USDT asset (${normalizedCurrency || 'UNKNOWN'}) recorded for Finance review`,
      };
    }

    if (params.checkLookback) {
      const lookbackMs = params.settings.depositLookbackHours * 3_600_000;
      const ageMs = params.now.getTime() - params.tx.transactionTime;
      if (ageMs > lookbackMs) {
        const excDeposit = await this.recordDepositException({
          depositId: params.depositId,
          exceptionCode: DepositExceptionCode.EXPIRED_LOOKBACK,
          exceptionReason: `Binance Pay transfer occurred outside the ${params.settings.depositLookbackHours}h lookback window`,
          observedAmount: params.truncatedAmount4,
          senderAccountId,
          providerOrderId,
          providerTxId,
          providerTimestamp,
          providerMeta: {
            ...baseMeta,
            lookbackHours: params.settings.depositLookbackHours,
            transactionTime: params.tx.transactionTime,
          },
          notifyCustomer: true,
        });
        return {
          outcome: 'EXCEPTION',
          deposit: excDeposit,
          message: `Transfer is older than the ${params.settings.depositLookbackHours}h lookback window and has been queued for Finance review`,
        };
      }
    }

    if (
      compareUsdt(params.truncatedAmount4, params.settings.minDepositUsdt) < 0 ||
      compareUsdt(params.truncatedAmount4, '0.0000') <= 0
    ) {
      const excDeposit = await this.recordDepositException({
        depositId: params.depositId,
        exceptionCode: DepositExceptionCode.BELOW_MIN_DEPOSIT,
        exceptionReason: `Arrived ${params.truncatedAmount4} USDT is below minimum deposit ${params.settings.minDepositUsdt} USDT`,
        observedAmount: params.truncatedAmount4,
        senderAccountId,
        providerOrderId,
        providerTxId,
        providerTimestamp,
        providerMeta: {
          ...baseMeta,
          minDepositUsdt: params.settings.minDepositUsdt,
        },
        notifyCustomer: true,
      });
      return {
        outcome: 'EXCEPTION',
        deposit: excDeposit,
        message: `Arrived amount (${params.truncatedAmount4} USDT) is below minimum deposit (${params.settings.minDepositUsdt} USDT)`,
      };
    }

    const creditRes = await this.creditDepositAtomically({
      depositId: params.depositId,
      creditedAmount: params.truncatedAmount4,
      observedAmount: params.truncatedAmount4,
      senderAccountId,
      providerOrderId,
      providerTxId,
      providerTimestamp,
      providerMeta: baseMeta,
      verifiedAt: params.now,
      note: params.creditNote,
    });

    return {
      outcome: 'CREDITED',
      deposit: creditRes.deposit,
      balanceAfter: creditRes.balanceAfter,
      newlyCredited: creditRes.newlyCredited,
      message: 'Binance Pay deposit verified and credited',
    };
  }

  /** Polls Binance Pay SAPI transactions and matches incoming notes against active PENDING deposits within the grace window. */
  async pollBinancePayDeposits(now?: Date): Promise<BinancePollSummary> {
    const pollNow = now ?? new Date();
    const settings = await this.settingsService.getFreshSettings();
    const expiredCount = await this.expireStaleBinanceDeposits(pollNow);

    if (!this.binancePayClient || !this.binancePayClient.isConfigured()) {
      return {
        expiredCount,
        fetchedTransactions: 0,
        matchedCredited: 0,
        exceptionsRecorded: 0,
        ignoredCount: 0,
      };
    }

    const pendingDeposits = await this.depositModel
      .find({
        method: DepositMethod.BINANCE_PAY_RO,
        status: DepositStatus.PENDING,
        $or: [{ expiresAt: null }, { expiresAt: { $gt: pollNow } }],
      })
      .sort({ createdAt: 1, _id: 1 })
      .exec();

    if (pendingDeposits.length === 0) {
      return {
        expiredCount,
        fetchedTransactions: 0,
        matchedCredited: 0,
        exceptionsRecorded: 0,
        ignoredCount: 0,
      };
    }

    const earliestCreatedMs = Math.min(...pendingDeposits.map((d) => d.createdAt.getTime()));
    const graceMs = settings.binanceNoteGraceMinutes * 60_000;
    const startTime = Math.min(earliestCreatedMs, pollNow.getTime() - graceMs) - 5 * 60_000;
    const endTime = pollNow.getTime() + 60_000;

    const transactions = await this.fetchBinanceTransactionsLookback(startTime, endTime);
    const unmatchedDeposits = [...pendingDeposits];

    let matchedCredited = 0;
    let exceptionsRecorded = 0;
    let ignoredCount = 0;

    for (const tx of transactions) {
      const amount4 = parsePositiveIncomingAmount(tx.amount);
      if (amount4 === null) {
        ignoredCount += 1;
        continue;
      }

      const matchIdx = unmatchedDeposits.findIndex((dep) =>
        noteContainsDepositCode(tx.note, dep.depositCode),
      );
      if (matchIdx === -1) {
        ignoredCount += 1;
        continue;
      }

      const matchedDeposit = unmatchedDeposits[matchIdx]!;
      const existingClaim = await this.findClaimedDepositByProviderRefs(
        tx.orderId,
        tx.transactionId,
      );
      if (existingClaim) {
        ignoredCount += 1;
        continue;
      }

      unmatchedDeposits.splice(matchIdx, 1);

      try {
        const result = await this.settleBinanceTransfer({
          depositId: matchedDeposit._id.toString(),
          depositCode: matchedDeposit.depositCode,
          tx,
          truncatedAmount4: amount4,
          settings,
          now: pollNow,
          source: 'binance_poll',
          checkLookback: false,
          creditNote: `Binance Pay auto-poll deposit ${matchedDeposit.depositCode}`,
        });

        if (result.outcome === 'CREDITED' && result.newlyCredited) {
          matchedCredited += 1;
        } else if (result.outcome === 'EXCEPTION') {
          exceptionsRecorded += 1;
        } else {
          ignoredCount += 1;
        }
      } catch (err: unknown) {
        if (err instanceof ConflictException) {
          ignoredCount += 1;
          continue;
        }
        throw err;
      }
    }

    return {
      expiredCount,
      fetchedTransactions: transactions.length,
      matchedCredited,
      exceptionsRecorded,
      ignoredCount,
    };
  }

  private resolveAlreadyClaimedFallback(params: {
    claim: DepositDocument;
    depositId?: string;
    orderId: string;
    submittedSenderId: string;
    user: UserDocument;
    userInfo: UserSummaryInfo;
  }): DepositVerificationResult {
    const senderMatches =
      !params.claim.senderAccountId ||
      params.claim.senderAccountId.trim().toLowerCase() ===
        params.submittedSenderId.toLowerCase();
    if (
      params.depositId &&
      params.claim._id.toString() === params.depositId &&
      params.claim.status === DepositStatus.VERIFIED_CREDITED &&
      senderMatches
    ) {
      return {
        outcome: 'CREDITED',
        deposit: this.toView(params.claim, params.userInfo),
        balanceAfter: fromDecimal128(params.user.walletBalance),
        newlyCredited: false,
        message: 'Deposit already verified and credited',
      };
    }
    throw new ConflictException({
      code: 'ALREADY_CLAIMED',
      message: `Binance Pay Order ID ${params.orderId} has already been claimed`,
    });
  }

  /**
   * Verifies a Binance Pay transfer via Order ID + Sender Binance ID (24h lookback fallback when note was omitted).
   * Enforces sender matching before writing unique replay-lock fields so hijack attempts never block the real owner.
   */
  async verifyBinanceFallback(params: {
    userId: string;
    depositId?: string;
    orderId: string;
    senderBinanceId: string;
    now?: Date;
  }): Promise<DepositVerificationResult> {
    if (!Types.ObjectId.isValid(params.userId)) {
      throw new BadRequestException('Invalid user id');
    }

    const parsed = verifyBinanceFallbackSchema.safeParse({
      depositId: params.depositId,
      orderId: params.orderId,
      senderBinanceId: params.senderBinanceId,
    });
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        errors: parsed.error.flatten(),
      });
    }

    const now = params.now ?? new Date();
    const normalizedOrderId = parsed.data.orderId;
    const submittedSenderId = parsed.data.senderBinanceId;
    const settings = await this.settingsService.getFreshSettings();

    const user = await this.userModel.findById(params.userId).exec();
    if (!user) {
      throw new NotFoundException('User not found');
    }
    if (user.status === UserStatus.RESTRICTED || user.status === UserStatus.BLOCKED) {
      throw new ForbiddenException(
        user.restrictionReason
          ? `Account is ${user.status}: ${user.restrictionReason}`
          : `Account is ${user.status} and cannot verify deposits`,
      );
    }
    if (settings.maintenanceMode) {
      throw new ServiceUnavailableException(
        settings.maintenanceMessage || 'Store is temporarily under maintenance.',
      );
    }

    const userInfo: UserSummaryInfo = {
      telegramId: user.telegramId,
      username: user.username ?? null,
    };

    let existingTarget: DepositDocument | null = null;
    if (parsed.data.depositId) {
      existingTarget = await this.depositModel.findById(parsed.data.depositId).exec();
      if (!existingTarget) {
        throw new NotFoundException('Deposit not found');
      }
      if (existingTarget.userId.toString() !== params.userId) {
        throw new ForbiddenException('Deposit does not belong to this user');
      }
      if (existingTarget.method !== DepositMethod.BINANCE_PAY_RO) {
        throw new BadRequestException('Deposit method is not Binance Pay');
      }
      if (existingTarget.status === DepositStatus.VERIFIED_CREDITED) {
        if (existingTarget.providerOrderId === normalizedOrderId) {
          return this.resolveAlreadyClaimedFallback({
            claim: existingTarget,
            depositId: parsed.data.depositId,
            orderId: normalizedOrderId,
            submittedSenderId,
            user,
            userInfo,
          });
        }
        throw new ConflictException('Deposit is already verified and credited');
      }
      if (
        existingTarget.status !== DepositStatus.PENDING &&
        existingTarget.status !== DepositStatus.EXPIRED
      ) {
        throw new ConflictException(`Deposit in status ${existingTarget.status} cannot be verified`);
      }
    }

    const existingByOrderId = await this.findClaimedDepositByProviderRefs(
      normalizedOrderId,
      undefined,
    );
    if (existingByOrderId) {
      return this.resolveAlreadyClaimedFallback({
        claim: existingByOrderId,
        depositId: parsed.data.depositId,
        orderId: normalizedOrderId,
        submittedSenderId,
        user,
        userInfo,
      });
    }

    if (!this.binancePayClient || !this.binancePayClient.isConfigured()) {
      throw new ServiceUnavailableException('Binance Pay verification is not configured');
    }

    const lookback30DaysMs = 30 * 24 * 60 * 60_000;
    const txs = await this.fetchBinanceTransactionsLookback(
      now.getTime() - lookback30DaysMs,
      now.getTime() + 60_000,
    );

    let matchedTx: BinancePayTransactionRecord | undefined;
    let matchedAmount4: string | null = null;
    for (const tx of txs) {
      if (tx.orderId.trim() !== normalizedOrderId) {
        continue;
      }
      const amount4 = parsePositiveIncomingAmount(tx.amount);
      if (amount4 === null) {
        continue;
      }
      matchedTx = tx;
      matchedAmount4 = amount4;
      break;
    }

    if (!matchedTx || matchedAmount4 === null) {
      return {
        outcome: 'NOT_FOUND',
        deposit: existingTarget ? this.toView(existingTarget, userInfo) : null,
        message:
          'No matching incoming Binance Pay transfer was found for that Order ID within the last 30 days',
      };
    }

    const existingClaim = await this.findClaimedDepositByProviderRefs(
      normalizedOrderId,
      matchedTx.transactionId,
    );
    if (existingClaim) {
      return this.resolveAlreadyClaimedFallback({
        claim: existingClaim,
        depositId: parsed.data.depositId,
        orderId: normalizedOrderId,
        submittedSenderId,
        user,
        userInfo,
      });
    }

    let createdFreshDepositId: string | null = null;
    let targetDepositView: DepositView;
    if (existingTarget) {
      targetDepositView = this.toView(existingTarget, userInfo);
    } else {
      targetDepositView = await this.createDepositIntent({
        userId: params.userId,
        method: DepositMethod.BINANCE_PAY_RO,
        now,
      });
      createdFreshDepositId = targetDepositView.id;
    }

    try {
      const actualSender = normalizeNonEmpty(matchedTx.payerBinanceId);
      if (!actualSender || actualSender.toLowerCase() !== submittedSenderId.toLowerCase()) {
        const excDeposit = await this.recordDepositException({
          depositId: targetDepositView.id,
          exceptionCode: DepositExceptionCode.SENDER_MISMATCH,
          exceptionReason: `Submitted Sender Binance ID ${submittedSenderId} does not match Binance Pay order ${normalizedOrderId}`,
          observedAmount: matchedAmount4,
          senderAccountId: submittedSenderId,
          providerTimestamp: new Date(matchedTx.transactionTime),
          providerMeta: {
            source: 'binance_fallback',
            attemptedOrderId: normalizedOrderId,
            attemptedTxId: matchedTx.transactionId,
            submittedSenderBinanceId: submittedSenderId,
            actualSenderRedacted: actualSender ? `***${actualSender.slice(-3)}` : null,
            currency: matchedTx.currency.trim().toUpperCase(),
          },
          notifyCustomer: true,
        });
        return {
          outcome: 'EXCEPTION',
          deposit: excDeposit,
          message: 'Sender Binance ID does not match this Order ID',
        };
      }

      return await this.settleBinanceTransfer({
        depositId: targetDepositView.id,
        depositCode: targetDepositView.depositCode,
        tx: matchedTx,
        truncatedAmount4: matchedAmount4,
        settings,
        now,
        source: 'binance_fallback',
        checkLookback: true,
        creditNote: `Binance Pay Order ID fallback ${normalizedOrderId}`,
      });
    } catch (err: unknown) {
      if (createdFreshDepositId && err instanceof ConflictException) {
        await this.depositModel
          .deleteOne({ _id: createdFreshDepositId, status: DepositStatus.PENDING })
          .exec();
      }
      throw err;
    }
  }

  /** Searches and paginates deposits for the Admin Payments console along with global status KPIs. */
  async listDeposits(query: ListDepositsQuery): Promise<DepositsPageResult> {
    const page = Math.max(1, Math.trunc(Number.isFinite(query.page) ? (query.page as number) : 1));
    const limit = Math.min(
      100,
      Math.max(1, Math.trunc(Number.isFinite(query.limit) ? (query.limit as number) : 25)),
    );

    const filter: FilterQuery<DepositDocument> = {};
    if (query.status) {
      filter.status = query.status;
    }
    if (query.method) {
      filter.method = query.method;
    }
    if (query.exceptionCode) {
      filter.exceptionCode = query.exceptionCode;
    }
    if (query.userId?.trim()) {
      const uid = query.userId.trim();
      if (!Types.ObjectId.isValid(uid)) {
        throw new BadRequestException('Invalid userId filter');
      }
      filter.userId = new Types.ObjectId(uid);
    }

    const search = query.search?.trim();
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      const matchingUsers = await this.userModel
        .find({
          $or: [{ telegramId: regex }, { username: regex }],
        })
        .select('_id')
        .limit(200)
        .lean()
        .exec();

      const orClauses: FilterQuery<DepositDocument>[] = [
        { depositCode: regex },
        { txHash: regex },
        { providerTxId: regex },
        { providerOrderId: regex },
        { senderAccountId: regex },
      ];
      if (matchingUsers.length > 0) {
        orClauses.push({ userId: { $in: matchingUsers.map((u) => u._id) } });
      }
      if (Types.ObjectId.isValid(search)) {
        orClauses.push({ _id: new Types.ObjectId(search) });
      }
      filter.$or = orClauses;
    }

    const [docs, total, summary] = await Promise.all([
      this.depositModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.depositModel.countDocuments(filter),
      this.computeSummary(),
    ]);

    const userMap = await this.loadUserMap(docs);
    return {
      items: docs.map((doc) => this.toView(doc, userMap.get(doc.userId.toString()))),
      total,
      page,
      limit,
      summary,
    };
  }

  /** Lists paginated deposits for a single customer (used by the Customer Bot Deposit History). */
  async listUserDeposits(userId: string, page = 1, limit = 25): Promise<DepositsPageResult> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid userId');
    }

    const normalizedPage = Math.max(1, Math.trunc(Number.isFinite(page) ? page : 1));
    const normalizedLimit = Math.min(
      100,
      Math.max(1, Math.trunc(Number.isFinite(limit) ? limit : 25)),
    );

    const userObjectId = new Types.ObjectId(userId);
    const filter: FilterQuery<DepositDocument> = { userId: userObjectId };

    const [docs, total, summary] = await Promise.all([
      this.depositModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((normalizedPage - 1) * normalizedLimit)
        .limit(normalizedLimit)
        .exec(),
      this.depositModel.countDocuments(filter),
      this.computeSummary({ userId: userObjectId }),
    ]);

    const userMap = await this.loadUserMap(docs);
    return {
      items: docs.map((doc) => this.toView(doc, userMap.get(doc.userId.toString()))),
      total,
      page: normalizedPage,
      limit: normalizedLimit,
      summary,
    };
  }

  /** Fetches the full Admin detail view for a single deposit including raw provider metadata. */
  async findById(id: string): Promise<DepositDetailView> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid deposit id');
    }
    const doc = await this.depositModel.findById(id).exec();
    if (!doc) {
      throw new NotFoundException('Deposit not found');
    }
    const userInfo = await this.loadSingleUserInfo(doc.userId);
    return this.toDetailView(doc, userInfo);
  }

  /** Reconciles an uncredited deposit as Finance CREDIT or MARK_EXPIRED with full audit logging. */
  async reconcileDeposit(
    id: string,
    dto: ReconcileDepositDto,
    actor: AuditActorMeta,
  ): Promise<DepositDetailView> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid deposit id');
    }

    const parsed = reconcileDepositSchema.safeParse(dto);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        errors: parsed.error.flatten(),
      });
    }
    const validatedDto = parsed.data;
    const now = new Date();

    if (validatedDto.action === 'CREDIT') {
      const creditRes = await this.creditDepositInternal({
        depositId: id,
        creditedAmount: validatedDto.amount!,
        reconciledByStaffId: actor.staffId,
        note: `Finance reconciliation: ${validatedDto.note}`,
        providerMeta: {
          reconciliationAction: 'CREDIT',
          reconciliationNote: validatedDto.note,
          reconciledByStaffEmail: actor.staffEmail,
          reconciledAt: now.toISOString(),
        },
        audit: {
          actor,
          action: 'DEPOSIT_RECONCILED_CREDIT',
        },
      });

      if (!creditRes.newlyCredited) {
        throw new ConflictException('Deposit is already verified and credited');
      }
      return this.findById(id);
    }

    // MARK_EXPIRED: explicitly ignore any extraneous amount field.
    const txRes = await this.executeTransactionWithRetry(async (session) => {
      const existing = await this.depositModel.findById(id).session(session).exec();
      if (!existing) {
        throw new NotFoundException('Deposit not found');
      }
      if (existing.status === DepositStatus.VERIFIED_CREDITED) {
        throw new ConflictException('Deposit is already verified and credited');
      }
      if (existing.status === DepositStatus.EXPIRED) {
        throw new ConflictException('Deposit is already marked expired');
      }

      const user = await this.userModel.findById(existing.userId).session(session).exec();
      const userInfo = user
        ? { telegramId: user.telegramId, username: user.username ?? null }
        : undefined;
      const beforeSnapshot = this.toDetailView(existing, userInfo);

      const updated = await this.depositModel
        .findOneAndUpdate(
          {
            _id: existing._id,
            status: { $nin: [DepositStatus.VERIFIED_CREDITED, DepositStatus.EXPIRED] },
          },
          {
            $set: {
              status: DepositStatus.EXPIRED,
              reconciledByStaffId: actor.staffId,
              exceptionReason: existing.exceptionReason ?? validatedDto.note,
              providerMeta: mergeProviderMeta(existing.providerMeta, {
                reconciliationAction: 'MARK_EXPIRED',
                reconciliationNote: validatedDto.note,
                reconciledByStaffEmail: actor.staffEmail,
                reconciledAt: now.toISOString(),
              }),
            },
          },
          { new: true, session },
        )
        .exec();

      if (!updated) {
        throw new ConflictException('Concurrent deposit status update conflict');
      }

      await this.auditService.record(
        {
          ...actor,
          action: 'DEPOSIT_RECONCILED_REJECTED',
          module: 'payments',
          targetId: updated._id.toString(),
          beforeSnapshot,
          afterSnapshot: this.toDetailView(updated, userInfo),
        },
        session,
      );

      return { updated, userInfo };
    });

    if (txRes.userInfo?.telegramId) {
      const notifications = this.notificationsService;
      if (notifications) {
        await this.enqueuePostCommitNotification(`deposit-reject:${id}`, async () => {
          await notifications.enqueueCustomerMessage({
            chatId: txRes.userInfo!.telegramId,
            html: CUSTOMER_COPY.depositRejected({
              depositCode: txRes.updated.depositCode,
              method: txRes.updated.method,
              reason: validatedDto.note,
            }),
            jobId: `dep_reject_${id}`,
            metadata: {
              kind: 'DEPOSIT_REJECTED',
              userId: txRes.updated.userId.toString(),
              txId: id,
            },
          });
        });
      }
    }

    return this.findById(id);
  }

  /**
   * Triggers a manual Finance recheck on a deposit and records an append-only audit log entry.
   * Gateway verification hooks (Binance poll / BEP-20 RPC recheck) plug in here in Tasks 3 & 5.
   */
  async recheckDeposit(id: string, actor: AuditActorMeta): Promise<DepositDetailView> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid deposit id');
    }

    const beforeSnapshot = await this.findById(id);
    if (
      beforeSnapshot.method === DepositMethod.BINANCE_PAY_RO &&
      beforeSnapshot.status === DepositStatus.PENDING &&
      this.binancePayClient?.isConfigured()
    ) {
      await this.pollBinancePayDeposits();
    }
    const afterSnapshot = await this.findById(id);

    await this.auditService.record({
      ...actor,
      action: 'DEPOSIT_RECHECKED',
      module: 'payments',
      targetId: id,
      beforeSnapshot,
      afterSnapshot,
    });

    return afterSnapshot;
  }
}
