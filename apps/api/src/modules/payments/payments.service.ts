import { randomBytes } from 'node:crypto';
import {
  BSC_MIN_CONFIRMATIONS,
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
  submitBep20TxHashSchema,
  UserStatus,
  verifyBinanceFallbackSchema,
  verifyBybitDepositSchema,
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
import { ConfigService } from '@nestjs/config';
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

const BEP20_RECHECK_DELAY_MS = 15_000;
export const MAX_BEP20_UNMINED_POLLS = 120;
export const DEPOSIT_WINDOW_MS = 60 * 60 * 1000; // 1-hour deposit window for all methods
export const BINANCE_LOOKBACK_MAX_PAGES = 50;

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

function parseNonNegativeUsdt4(amount: string): string | null {
  try {
    const rawDec = parseUsdt(amount.trim());
    if (rawDec.lt(0)) {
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
    @Optional()
    private readonly configService?: ConfigService,
  ) {}

  private getMinBscConfirmations(): number {
    const raw =
      this.configService?.get<string | number>('BSC_MIN_CONFIRMATIONS') ??
      process.env.BSC_MIN_CONFIRMATIONS;
    if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
      const parsed = Number(String(raw).trim());
      if (Number.isInteger(parsed) && parsed >= 1) {
        return parsed;
      }
    }
    return BSC_MIN_CONFIRMATIONS;
  }

  private isBscRpcAvailable(): boolean {
    if (!this.bscRpcClient) {
      return false;
    }
    const maybeConfigurable = this.bscRpcClient as IBscRpcClient & {
      isConfigured?: () => boolean;
    };
    if (typeof maybeConfigurable.isConfigured === 'function') {
      return maybeConfigurable.isConfigured();
    }
    return true;
  }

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
      const binanceWindowMs = Math.min(settings.binanceNoteGraceMinutes * 60_000, DEPOSIT_WINDOW_MS);
      expiresAt = new Date(now.getTime() + binanceWindowMs);
    } else if (method === DepositMethod.BYBIT_PAY_RO) {
      receivingAddress = settings.bybitUid.trim() || null;
      expiresAt = new Date(now.getTime() + DEPOSIT_WINDOW_MS);
    } else if (method === DepositMethod.BEP20_USDT) {
      network = 'BSC';
      tokenContract = BSC_USDT_CONTRACT;
      receivingAddress = settings.bep20ReceivingAddress.trim() || null;
      expiresAt = new Date(now.getTime() + DEPOSIT_WINDOW_MS);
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

        const effectiveParams: CreditDepositParams =
          !params.reconciledByStaffId && existing.exceptionCode
            ? {
                ...params,
                providerMeta: {
                  ...(params.providerMeta ?? {}),
                  previousExceptionCode: existing.exceptionCode,
                  ...(existing.exceptionReason
                    ? { previousExceptionReason: existing.exceptionReason }
                    : {}),
                },
              }
            : params;

        const setPayload: Record<string, unknown> = {
          status: DepositStatus.VERIFIED_CREDITED,
          creditedAmount: toDecimal128(normalizedAmount),
          verifiedAt: params.verifiedAt ?? new Date(),
          ...buildOptionalDepositSetFields(existing.providerMeta, effectiveParams),
        };
        if (params.reconciledByStaffId) {
          setPayload.reconciledByStaffId = params.reconciledByStaffId;
        } else {
          setPayload.exceptionCode = null;
          setPayload.exceptionReason = null;
          setPayload.reconciledByStaffId = null;
          if (
            setPayload.providerMeta === undefined &&
            existing.providerMeta &&
            typeof existing.providerMeta === 'object' &&
            'reconciliationAction' in existing.providerMeta
          ) {
            setPayload.providerMeta = existing.providerMeta;
          }
          if (
            setPayload.providerMeta &&
            typeof setPayload.providerMeta === 'object' &&
            'reconciliationAction' in setPayload.providerMeta
          ) {
            const { reconciliationAction: _staleReconciliationAction, ...cleanMeta } =
              setPayload.providerMeta as Record<string, unknown>;
            setPayload.providerMeta = cleanMeta;
          }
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
    if (params.releaseTxHash) {
      delete setPayload.txHash;
    }

    const updateDoc: Record<string, unknown> = { $set: setPayload };
    if (params.releaseTxHash) {
      updateDoc.$unset = { txHash: '' };
    }

    let updated: DepositDocument | null;
    try {
      updated = await this.depositModel
        .findOneAndUpdate(
          { _id: existing._id, status: { $ne: DepositStatus.VERIFIED_CREDITED } },
          updateDoc,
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

  /** Returns true when a PENDING deposit has exceeded its 1-hour payment window. */
  private isDepositWindowExpired(
    deposit: Pick<DepositDocument, 'expiresAt' | 'createdAt'>,
    now = new Date(),
  ): boolean {
    if (deposit.expiresAt) {
      return deposit.expiresAt.getTime() <= now.getTime();
    }
    return deposit.createdAt.getTime() + DEPOSIT_WINDOW_MS <= now.getTime();
  }

  /** Expires all unpaid PENDING deposits across every method once their 1-hour window elapses. */
  async expireStalePendingDeposits(now?: Date): Promise<number> {
    const cutoff = now ?? new Date();
    const legacyCutoff = new Date(cutoff.getTime() - DEPOSIT_WINDOW_MS);
    const res = await this.depositModel
      .updateMany(
        {
          status: DepositStatus.PENDING,
          $or: [
            { expiresAt: { $ne: null, $lte: cutoff } },
            { expiresAt: null, createdAt: { $lte: legacyCutoff } },
          ],
        },
        { $set: { status: DepositStatus.EXPIRED } },
      )
      .exec();
    return res.modifiedCount ?? 0;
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
    options?: {
      maxPages?: number;
      targetOrderId?: string;
      seenTxIds?: Set<string>;
    },
  ): Promise<BinancePayTransactionRecord[]> {
    if (!this.binancePayClient) {
      return [];
    }

    const maxPages = options?.maxPages ?? BINANCE_LOOKBACK_MAX_PAGES;
    const targetOrderId = options?.targetOrderId;
    const pageLimit = 100;
    const seenTxIds = options?.seenTxIds ?? new Set<string>();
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
      let foundTarget = false;
      for (const tx of batch) {
        if (tx.transactionTime < oldestTime) {
          oldestTime = tx.transactionTime;
        }
        if (!seenTxIds.has(tx.transactionId)) {
          seenTxIds.add(tx.transactionId);
          collected.push(tx);
          addedNew = true;
        }
        if (
          targetOrderId &&
          tx.orderId.trim() === targetOrderId &&
          parsePositiveIncomingAmount(tx.amount) !== null
        ) {
          foundTarget = true;
        }
      }

      if (
        foundTarget ||
        batch.length < pageLimit ||
        !addedNew ||
        !Number.isFinite(oldestTime) ||
        oldestTime < startTime
      ) {
        break;
      }
      cursorEnd = oldestTime;
    }

    return collected;
  }

  private async settleProviderTransfer(params: {
    depositId: string;
    providerLabel: string;
    currency: string;
    timestampMs: number;
    truncatedAmount4: string;
    senderAccountId: string | null;
    network?: string | null;
    tokenContract?: string | null;
    receivingAddress?: string | null;
    providerOrderId?: string;
    providerTxId?: string;
    txHash?: string;
    blockNumber?: number | null;
    confirmations?: number | null;
    providerMeta: Record<string, unknown>;
    settings: SystemSettingsView;
    now: Date;
    checkLookback: boolean;
    creditNote: string;
  }): Promise<DepositVerificationResult> {
    const normalizedCurrency = params.currency.trim().toUpperCase();
    const providerTimestamp = new Date(params.timestampMs);
    const confirmationExtras =
      params.confirmations !== undefined && params.confirmations !== null
        ? { confirmations: params.confirmations }
        : {};
    const sharedMetadata = {
      network: params.network,
      tokenContract: params.tokenContract,
      receivingAddress: params.receivingAddress,
      senderAccountId: params.senderAccountId,
      providerOrderId: params.providerOrderId,
      providerTxId: params.providerTxId,
      txHash: params.txHash,
      blockNumber: params.blockNumber,
      confirmations: params.confirmations,
      providerTimestamp,
    };

    if (normalizedCurrency !== 'USDT') {
      const excDeposit = await this.recordDepositException({
        depositId: params.depositId,
        exceptionCode: DepositExceptionCode.NON_USDT_ASSET,
        exceptionReason: `Received ${normalizedCurrency || 'UNKNOWN'} instead of USDT via ${params.providerLabel}`,
        observedAmount: params.truncatedAmount4,
        ...sharedMetadata,
        providerMeta: params.providerMeta,
        notifyCustomer: true,
      });
      return {
        outcome: 'EXCEPTION',
        deposit: excDeposit,
        ...confirmationExtras,
        message: `Non-USDT asset (${normalizedCurrency || 'UNKNOWN'}) recorded for Finance review`,
      };
    }

    if (params.checkLookback) {
      const lookbackMs = params.settings.depositLookbackHours * 3_600_000;
      const ageMs = params.now.getTime() - params.timestampMs;
      if (ageMs > lookbackMs) {
        const excDeposit = await this.recordDepositException({
          depositId: params.depositId,
          exceptionCode: DepositExceptionCode.EXPIRED_LOOKBACK,
          exceptionReason: `${params.providerLabel} transfer occurred outside the ${params.settings.depositLookbackHours}h lookback window`,
          observedAmount: params.truncatedAmount4,
          ...sharedMetadata,
          providerMeta: {
            ...params.providerMeta,
            lookbackHours: params.settings.depositLookbackHours,
            transactionTime: params.timestampMs,
          },
          notifyCustomer: true,
        });
        return {
          outcome: 'EXCEPTION',
          deposit: excDeposit,
          ...confirmationExtras,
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
        ...sharedMetadata,
        providerMeta: {
          ...params.providerMeta,
          minDepositUsdt: params.settings.minDepositUsdt,
        },
        notifyCustomer: true,
      });
      return {
        outcome: 'EXCEPTION',
        deposit: excDeposit,
        ...confirmationExtras,
        message: `Arrived amount (${params.truncatedAmount4} USDT) is below minimum deposit (${params.settings.minDepositUsdt} USDT)`,
      };
    }

    const creditRes = await this.creditDepositAtomically({
      depositId: params.depositId,
      creditedAmount: params.truncatedAmount4,
      observedAmount: params.truncatedAmount4,
      ...sharedMetadata,
      providerMeta: params.providerMeta,
      verifiedAt: params.now,
      note: params.creditNote,
    });

    return {
      outcome: 'CREDITED',
      deposit: creditRes.deposit,
      balanceAfter: creditRes.balanceAfter,
      newlyCredited: creditRes.newlyCredited,
      ...confirmationExtras,
      message: `${params.providerLabel} deposit verified and credited`,
    };
  }

  /** Polls Binance Pay SAPI transactions and matches incoming notes against active PENDING deposits within the grace window. */
  async pollBinancePayDeposits(now?: Date): Promise<BinancePollSummary> {
    const pollNow = now ?? new Date();
    const settings = await this.settingsService.getFreshSettings();
    const expiredCount = await this.expireStalePendingDeposits(pollNow);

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
        const result = await this.settleProviderTransfer({
          depositId: matchedDeposit._id.toString(),
          providerLabel: 'Binance Pay',
          currency: tx.currency,
          timestampMs: tx.transactionTime,
          truncatedAmount4: amount4,
          senderAccountId: normalizeNonEmpty(tx.payerBinanceId) ?? null,
          providerOrderId: normalizeNonEmpty(tx.orderId),
          providerTxId: normalizeNonEmpty(tx.transactionId),
          providerMeta: {
            source: 'binance_poll',
            currency: tx.currency.trim().toUpperCase(),
            rawAmount: tx.amount,
            note: tx.note,
            raw: tx.raw ?? null,
          },
          settings,
          now: pollNow,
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

  private resolveAlreadyClaimedTransfer(params: {
    claim: DepositDocument;
    depositId?: string;
    claimLabel: string;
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
      message: `${params.claimLabel} has already been claimed`,
    });
  }

  private async loadVerificationContext(params: {
    userId: string;
    depositId?: string;
    expectedMethod: DepositMethod;
    methodLabel: string;
    providerRefField: 'providerOrderId' | 'providerTxId';
    providerRefValue: string;
    claimLabel: string;
    submittedSenderId: string;
    bypassCustomerGuards?: boolean;
  }): Promise<{
    settings: SystemSettingsView;
    user: UserDocument;
    userInfo: UserSummaryInfo;
    existingTarget: DepositDocument | null;
    idempotentResult?: DepositVerificationResult;
  }> {
    const settings = await this.settingsService.getFreshSettings();

    const user = await this.userModel.findById(params.userId).exec();
    if (!user) {
      throw new NotFoundException('User not found');
    }
    if (!params.bypassCustomerGuards) {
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
    }

    const userInfo: UserSummaryInfo = {
      telegramId: user.telegramId,
      username: user.username ?? null,
    };

    let existingTarget: DepositDocument | null = null;
    if (params.depositId) {
      existingTarget = await this.depositModel.findById(params.depositId).exec();
      if (!existingTarget) {
        throw new NotFoundException('Deposit not found');
      }
      if (existingTarget.userId.toString() !== params.userId) {
        throw new ForbiddenException('Deposit does not belong to this user');
      }
      if (existingTarget.method !== params.expectedMethod) {
        throw new BadRequestException(`Deposit method is not ${params.methodLabel}`);
      }
      if (existingTarget.status === DepositStatus.VERIFIED_CREDITED) {
        if (existingTarget[params.providerRefField] === params.providerRefValue) {
          return {
            settings,
            user,
            userInfo,
            existingTarget,
            idempotentResult: this.resolveAlreadyClaimedTransfer({
              claim: existingTarget,
              depositId: params.depositId,
              claimLabel: params.claimLabel,
              submittedSenderId: params.submittedSenderId,
              user,
              userInfo,
            }),
          };
        }
        throw new ConflictException('Deposit is already verified and credited');
      }
      if (
        existingTarget.status === DepositStatus.PENDING &&
        existingTarget.method !== DepositMethod.BINANCE_PAY_RO &&
        this.isDepositWindowExpired(existingTarget, new Date())
      ) {
        await this.depositModel
          .updateOne(
            { _id: existingTarget._id, status: DepositStatus.PENDING },
            { $set: { status: DepositStatus.EXPIRED } },
          )
          .exec();
        throw new ConflictException(
          'This deposit window (1 hour) has expired. Please create a new deposit.',
        );
      }
      if (existingTarget.status === DepositStatus.EXPIRED) {
        const isGenuineBinanceGraceExpiry =
          existingTarget.method === DepositMethod.BINANCE_PAY_RO &&
          !existingTarget.reconciledByStaffId &&
          existingTarget.providerMeta?.reconciliationAction !== 'MARK_EXPIRED';
        if (!isGenuineBinanceGraceExpiry) {
          throw new ConflictException(
            existingTarget.reconciledByStaffId ||
              existingTarget.providerMeta?.reconciliationAction === 'MARK_EXPIRED'
              ? 'This deposit was closed by Finance and cannot be re-verified'
              : 'This deposit window (1 hour) has expired. Please create a new deposit.',
          );
        }
      } else if (existingTarget.status !== DepositStatus.PENDING) {
        throw new ConflictException(`Deposit in status ${existingTarget.status} cannot be verified`);
      }
    }

    return { settings, user, userInfo, existingTarget };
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
    const claimLabel = `Binance Pay Order ID ${normalizedOrderId}`;

    const { settings, user, userInfo, existingTarget, idempotentResult } =
      await this.loadVerificationContext({
        userId: params.userId,
        depositId: parsed.data.depositId,
        expectedMethod: DepositMethod.BINANCE_PAY_RO,
        methodLabel: 'Binance Pay',
        providerRefField: 'providerOrderId',
        providerRefValue: normalizedOrderId,
        claimLabel,
        submittedSenderId,
      });
    if (idempotentResult) {
      return idempotentResult;
    }

    const existingByOrderId = await this.findClaimedDepositByProviderRefs(
      normalizedOrderId,
      undefined,
    );
    if (existingByOrderId) {
      return this.resolveAlreadyClaimedTransfer({
        claim: existingByOrderId,
        depositId: parsed.data.depositId,
        claimLabel,
        submittedSenderId,
        user,
        userInfo,
      });
    }

    if (!this.binancePayClient || !this.binancePayClient.isConfigured()) {
      throw new ServiceUnavailableException('Binance Pay verification is not configured');
    }

    const lookbackHoursMs = Math.max(1, settings.depositLookbackHours) * 3_600_000;
    const lookback30DaysMs = 30 * 24 * 60 * 60_000;
    const endTime = now.getTime() + 60_000;
    const activeStartTime = now.getTime() - lookbackHoursMs;
    const extendedStartTime = now.getTime() - lookback30DaysMs;
    const seenTxIds = new Set<string>();

    const findMatchingTx = (
      records: BinancePayTransactionRecord[],
    ): { tx: BinancePayTransactionRecord; amount4: string } | null => {
      for (const tx of records) {
        if (tx.orderId.trim() !== normalizedOrderId) {
          continue;
        }
        const amount4 = parsePositiveIncomingAmount(tx.amount);
        if (amount4 === null) {
          continue;
        }
        return { tx, amount4 };
      }
      return null;
    };

    const activeTxs = await this.fetchBinanceTransactionsLookback(activeStartTime, endTime, {
      targetOrderId: normalizedOrderId,
      seenTxIds,
    });
    let matched = findMatchingTx(activeTxs);

    if (!matched && extendedStartTime < activeStartTime) {
      const extendedTxs = await this.fetchBinanceTransactionsLookback(
        extendedStartTime,
        activeStartTime,
        {
          targetOrderId: normalizedOrderId,
          seenTxIds,
        },
      );
      matched = findMatchingTx(extendedTxs);
    }

    const matchedTx = matched?.tx;
    const matchedAmount4 = matched?.amount4 ?? null;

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
      return this.resolveAlreadyClaimedTransfer({
        claim: existingClaim,
        depositId: parsed.data.depositId,
        claimLabel,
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

      return await this.settleProviderTransfer({
        depositId: targetDepositView.id,
        providerLabel: 'Binance Pay',
        currency: matchedTx.currency,
        timestampMs: matchedTx.transactionTime,
        truncatedAmount4: matchedAmount4,
        senderAccountId: actualSender,
        providerOrderId: normalizeNonEmpty(matchedTx.orderId),
        providerTxId: normalizeNonEmpty(matchedTx.transactionId),
        providerMeta: {
          source: 'binance_fallback',
          currency: matchedTx.currency.trim().toUpperCase(),
          rawAmount: matchedTx.amount,
          note: matchedTx.note,
          raw: matchedTx.raw ?? null,
        },
        settings,
        now,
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

  /**
   * Verifies a Bybit Master Read-Only V5 internal transfer via `txID` + `senderBybitUid` (24h lookback).
   * Enforces sender matching before writing unique `providerTxId` so hijack attempts never lock out the real owner.
   */
  async verifyBybitDeposit(
    params: {
      userId: string;
      depositId?: string;
      senderBybitUid: string;
      txId: string;
      now?: Date;
    },
    options?: { bypassCustomerGuards?: boolean },
  ): Promise<DepositVerificationResult> {
    if (!Types.ObjectId.isValid(params.userId)) {
      throw new BadRequestException('Invalid user id');
    }

    const parsed = verifyBybitDepositSchema.safeParse({
      depositId: params.depositId,
      txId: params.txId,
      senderBybitUid: params.senderBybitUid,
    });
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        errors: parsed.error.flatten(),
      });
    }

    const now = params.now ?? new Date();
    const normalizedTxId = parsed.data.txId;
    const submittedSenderUid = parsed.data.senderBybitUid;
    const claimLabel = `Bybit Pay TxID ${normalizedTxId}`;

    const { settings, user, userInfo, existingTarget, idempotentResult } =
      await this.loadVerificationContext({
        userId: params.userId,
        depositId: parsed.data.depositId,
        expectedMethod: DepositMethod.BYBIT_PAY_RO,
        methodLabel: 'Bybit Pay',
        providerRefField: 'providerTxId',
        providerRefValue: normalizedTxId,
        claimLabel,
        submittedSenderId: submittedSenderUid,
        bypassCustomerGuards: options?.bypassCustomerGuards,
      });
    if (idempotentResult) {
      return idempotentResult;
    }

    const existingClaim = await this.findClaimedDepositByProviderRefs(undefined, normalizedTxId);
    if (existingClaim) {
      return this.resolveAlreadyClaimedTransfer({
        claim: existingClaim,
        depositId: parsed.data.depositId,
        claimLabel,
        submittedSenderId: submittedSenderUid,
        user,
        userInfo,
      });
    }

    if (!this.bybitPayClient || !this.bybitPayClient.isConfigured()) {
      throw new ServiceUnavailableException('Bybit Pay verification is not configured');
    }

    const record = await this.bybitPayClient.queryInternalDepositByTxId(normalizedTxId);
    if (!record) {
      return {
        outcome: 'NOT_FOUND',
        deposit: existingTarget ? this.toView(existingTarget, userInfo) : null,
        message: 'No matching Bybit internal transfer was found for that TxID',
      };
    }

    const actualSender = normalizeNonEmpty(record.fromMemberId);
    if (!actualSender || actualSender.toLowerCase() !== submittedSenderUid.toLowerCase()) {
      const mismatchObservedAmount =
        record.status === 2 ? parseNonNegativeUsdt4(record.amount) : null;

      let createdFreshDepositId: string | null = null;
      let targetDepositView: DepositView;
      if (existingTarget) {
        targetDepositView = this.toView(existingTarget, userInfo);
      } else {
        targetDepositView = await this.createDepositIntent({
          userId: params.userId,
          method: DepositMethod.BYBIT_PAY_RO,
          now,
        });
        createdFreshDepositId = targetDepositView.id;
      }

      try {
        const excDeposit = await this.recordDepositException({
          depositId: targetDepositView.id,
          exceptionCode: DepositExceptionCode.SENDER_MISMATCH,
          exceptionReason: `Submitted Sender Bybit UID ${submittedSenderUid} does not match Bybit transfer ${normalizedTxId}`,
          observedAmount: mismatchObservedAmount,
          senderAccountId: submittedSenderUid,
          providerTimestamp: new Date(record.createdTime),
          providerMeta: {
            source: 'bybit_ro',
            attemptedTxId: normalizedTxId,
            submittedSenderBybitUid: submittedSenderUid,
            actualSenderRedacted: actualSender ? `***${actualSender.slice(-3)}` : null,
          },
          notifyCustomer: true,
        });
        return {
          outcome: 'EXCEPTION',
          deposit: excDeposit,
          message: 'Sender Bybit UID does not match this TxID',
        };
      } catch (err: unknown) {
        if (createdFreshDepositId && err instanceof ConflictException) {
          await this.depositModel
            .deleteOne({ _id: createdFreshDepositId, status: DepositStatus.PENDING })
            .exec();
        }
        throw err;
      }
    }

    if (record.status === 1) {
      let currentView = existingTarget ? this.toView(existingTarget, userInfo) : null;
      if (existingTarget && existingTarget.status === DepositStatus.PENDING) {
        const updatedPending = await this.depositModel
          .findOneAndUpdate(
            { _id: existingTarget._id, status: DepositStatus.PENDING },
            {
              $set: {
                providerMeta: mergeProviderMeta(existingTarget.providerMeta, {
                  source: 'bybit_ro',
                  attemptedTxId: normalizedTxId,
                  submittedSenderBybitUid: submittedSenderUid,
                  bybitStatus: record.status,
                  coin: record.coin.trim().toUpperCase(),
                  rawAmount: record.amount,
                }),
              },
            },
            { new: true },
          )
          .exec();
        if (updatedPending) {
          currentView = this.toView(updatedPending, userInfo);
        }
      }
      return {
        outcome: 'PROCESSING',
        deposit: currentView,
        message: 'Bybit internal transfer is still processing; please check again shortly',
      };
    }

    if (record.status !== 2) {
      return {
        outcome: 'REJECTED',
        deposit: existingTarget ? this.toView(existingTarget, userInfo) : null,
        message:
          record.status === 3
            ? 'Bybit internal transfer failed and cannot be credited'
            : `Bybit internal transfer has non-creditable status (${record.status})`,
      };
    }

    let truncatedAmount4: string;
    try {
      const rawDec = parseUsdt(record.amount.trim());
      if (rawDec.lt(0)) {
        return {
          outcome: 'REJECTED',
          deposit: existingTarget ? this.toView(existingTarget, userInfo) : null,
          message: 'Bybit internal transfer amount is negative and cannot be credited',
        };
      }
      truncatedAmount4 = roundDownUsdt4(rawDec);
    } catch {
      throw new ServiceUnavailableException('Bybit Pay API returned an invalid transfer amount');
    }

    let createdFreshDepositId: string | null = null;
    let targetDepositView: DepositView;
    if (existingTarget) {
      targetDepositView = this.toView(existingTarget, userInfo);
    } else {
      targetDepositView = await this.createDepositIntent({
        userId: params.userId,
        method: DepositMethod.BYBIT_PAY_RO,
        now,
      });
      createdFreshDepositId = targetDepositView.id;
    }

    try {
      return await this.settleProviderTransfer({
        depositId: targetDepositView.id,
        providerLabel: 'Bybit Pay',
        currency: record.coin,
        timestampMs: record.createdTime,
        truncatedAmount4,
        senderAccountId: actualSender,
        providerTxId: normalizedTxId,
        providerMeta: {
          source: 'bybit_ro',
          coin: record.coin.trim().toUpperCase(),
          rawAmount: record.amount,
          bybitStatus: record.status,
          raw: record.raw ?? null,
        },
        settings,
        now,
        checkLookback: true,
        creditNote: `Bybit Pay TxID ${normalizedTxId}`,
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

  /**
   * Customer submission of a BEP-20 transaction hash + sender wallet address against a PENDING deposit intent.
   * Enforces UserStatus.ACTIVE, !maintenanceMode, deposit ownership, and global lowercased `txHash` replay lock,
   * transitions PENDING -> CONFIRMING, and enqueues asynchronous verification on `payments-bep20`.
   */
  async submitBep20TxHash(params: {
    userId: string;
    depositId: string;
    txHash: string;
    senderAddress?: string;
  }): Promise<DepositView> {
    if (!Types.ObjectId.isValid(params.userId)) {
      throw new BadRequestException('Invalid user id');
    }

    const parsed = submitBep20TxHashSchema.safeParse({
      depositId: params.depositId,
      txHash: params.txHash,
      ...(params.senderAddress !== undefined ? { senderAddress: params.senderAddress } : {}),
    });
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        errors: parsed.error.flatten(),
      });
    }

    const settings = await this.settingsService.getFreshSettings();
    const user = await this.userModel.findById(params.userId).exec();
    if (!user) {
      throw new NotFoundException('User not found');
    }
    if (user.status !== UserStatus.ACTIVE) {
      throw new ForbiddenException(
        user.restrictionReason
          ? `Account is ${user.status}: ${user.restrictionReason}`
          : `Account is ${user.status} and cannot submit deposits`,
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

    const deposit = await this.depositModel.findById(parsed.data.depositId).exec();
    if (!deposit) {
      throw new NotFoundException('Deposit not found');
    }
    if (deposit.userId.toString() !== params.userId) {
      throw new ForbiddenException('Deposit does not belong to this user');
    }
    if (deposit.method !== DepositMethod.BEP20_USDT) {
      throw new BadRequestException('Deposit method is not BEP-20 USDT');
    }

    const normalizedTxHash = parsed.data.txHash;
    const normalizedSenderAddress = parsed.data.senderAddress ?? null;
    const existingClaim = await this.depositModel.findOne({ txHash: normalizedTxHash }).exec();
    if (existingClaim && existingClaim._id.toString() !== deposit._id.toString()) {
      throw new ConflictException({
        code: 'ALREADY_CLAIMED',
        message: 'Transaction hash has already been claimed by another deposit',
      });
    }

    if (deposit.txHash === normalizedTxHash) {
      if (
        normalizedSenderAddress &&
        deposit.senderAccountId &&
        deposit.senderAccountId.trim().toLowerCase() !== normalizedSenderAddress
      ) {
        throw new ConflictException('Deposit already has a different sender wallet attached');
      }
      if (deposit.status === DepositStatus.CONFIRMING) {
        await this.paymentsQueueTransport?.enqueueBep20Verification(deposit._id.toString());
        return this.toView(deposit, userInfo);
      }
      if (deposit.status === DepositStatus.VERIFIED_CREDITED) {
        return this.toView(deposit, userInfo);
      }
    }

    if (
      deposit.status === DepositStatus.PENDING &&
      this.isDepositWindowExpired(deposit, new Date())
    ) {
      await this.depositModel
        .updateOne(
          { _id: deposit._id, status: DepositStatus.PENDING },
          { $set: { status: DepositStatus.EXPIRED } },
        )
        .exec();
      throw new ConflictException(
        'This deposit window (1 hour) has expired. Please create a new deposit.',
      );
    }

    if (deposit.status !== DepositStatus.PENDING) {
      throw new ConflictException(
        deposit.status === DepositStatus.EXPIRED
          ? 'This deposit window (1 hour) has expired. Please create a new deposit.'
          : `Deposit in status ${deposit.status} cannot accept a transaction hash`,
      );
    }
    if (deposit.txHash && deposit.txHash !== normalizedTxHash) {
      throw new ConflictException('Deposit already has a different transaction hash attached');
    }

    let updated: DepositDocument | null = null;
    try {
      updated = await this.depositModel
        .findOneAndUpdate(
          {
            _id: deposit._id,
            userId: new Types.ObjectId(params.userId),
            method: DepositMethod.BEP20_USDT,
            status: DepositStatus.PENDING,
            $or: [{ txHash: { $exists: false } }, { txHash: null }, { txHash: normalizedTxHash }],
          },
          {
            $set: {
              txHash: normalizedTxHash,
              ...(normalizedSenderAddress ? { senderAccountId: normalizedSenderAddress } : {}),
              status: DepositStatus.CONFIRMING,
              network: deposit.network ?? 'BSC',
              tokenContract: deposit.tokenContract ?? BSC_USDT_CONTRACT,
              receivingAddress:
                deposit.receivingAddress ?? (settings.bep20ReceivingAddress.trim() || null),
              confirmations: 0,
              ...(normalizedSenderAddress
                ? {
                    providerMeta: mergeProviderMeta(deposit.providerMeta, {
                      source: 'bep20_bsc',
                      submittedSenderAddress: normalizedSenderAddress,
                    }),
                  }
                : {}),
            },
          },
          { new: true },
        )
        .exec();
    } catch (err: unknown) {
      if (isDuplicateKeyError(err)) {
        throw new ConflictException({
          code: 'ALREADY_CLAIMED',
          message: 'Transaction hash has already been claimed by another deposit',
        });
      }
      throw err;
    }

    if (!updated) {
      const raced = await this.depositModel.findById(deposit._id).exec();
      if (raced && raced.txHash === normalizedTxHash) {
        if (
          normalizedSenderAddress &&
          raced.senderAccountId &&
          raced.senderAccountId.trim().toLowerCase() !== normalizedSenderAddress
        ) {
          throw new ConflictException('Deposit already has a different sender wallet attached');
        }
        if (raced.status === DepositStatus.CONFIRMING) {
          await this.paymentsQueueTransport?.enqueueBep20Verification(raced._id.toString());
          return this.toView(raced, userInfo);
        }
        if (raced.status === DepositStatus.VERIFIED_CREDITED) {
          return this.toView(raced, userInfo);
        }
      }
      throw new ConflictException('Deposit cannot accept a transaction hash in its current state');
    }

    await this.paymentsQueueTransport?.enqueueBep20Verification(updated._id.toString());
    return this.toView(updated, userInfo);
  }

  /**
   * Verifies a BEP-20 BSC USDT deposit via read-only BSC JSON-RPC (`>= 15` confirmations, 24h lookback,
   * official BSC-USD `Transfer` ABI decoding). Intentionally bypasses `maintenanceMode` and customer
   * restriction gates so already-submitted `CONFIRMING` deposits still settle cleanly.
   */
  async verifyBep20Deposit(
    depositId: string,
    now?: Date,
    options?: { scheduleRecheck?: boolean; resetUnminedPolls?: boolean },
  ): Promise<DepositVerificationResult> {
    if (!Types.ObjectId.isValid(depositId)) {
      throw new BadRequestException('Invalid deposit id');
    }

    const deposit = await this.depositModel.findById(depositId).exec();
    if (!deposit) {
      return {
        outcome: 'NOT_FOUND',
        deposit: null,
        message: 'Deposit not found',
      };
    }

    const userInfo = await this.loadSingleUserInfo(deposit.userId);
    if (deposit.method !== DepositMethod.BEP20_USDT) {
      throw new BadRequestException('Deposit method is not BEP-20 USDT');
    }

    if (deposit.status === DepositStatus.VERIFIED_CREDITED) {
      const userDoc = await this.userModel
        .findById(deposit.userId)
        .select('walletBalance')
        .lean()
        .exec();
      return {
        outcome: 'CREDITED',
        deposit: this.toView(deposit, userInfo),
        balanceAfter: userDoc ? fromDecimal128(userDoc.walletBalance) : undefined,
        newlyCredited: false,
        confirmations: deposit.confirmations ?? undefined,
        message: 'Deposit already verified and credited',
      };
    }

    if (deposit.status === DepositStatus.EXPIRED) {
      return {
        outcome: 'REJECTED',
        deposit: this.toView(deposit, userInfo),
        message: 'Deposit is expired and cannot be verified',
      };
    }

    const txHash = normalizeTxHash(deposit.txHash);
    if (!txHash) {
      return {
        outcome: 'REJECTED',
        deposit: this.toView(deposit, userInfo),
        message: 'Deposit does not have a submitted transaction hash',
      };
    }

    if (!this.bscRpcClient) {
      throw new ServiceUnavailableException('BSC RPC verification is not configured');
    }

    const settings = await this.settingsService.getFreshSettings();
    const receivingAddress = (
      deposit.receivingAddress?.trim() || settings.bep20ReceivingAddress.trim()
    ).toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(receivingAddress)) {
      throw new ServiceUnavailableException('Invalid or unconfigured BEP-20 receiving address');
    }

    const verificationNow = now ?? new Date();
    const minConfirmations = this.getMinBscConfirmations();
    const shouldScheduleRecheck = options?.scheduleRecheck !== false;

    const receipt = await this.bscRpcClient.getTransactionReceipt(txHash);
    if (!receipt) {
      const currentPollsRaw = options?.resetUnminedPolls
        ? 0
        : Number(deposit.providerMeta?.bep20UnminedPolls ?? 0);
      const currentPolls =
        Number.isFinite(currentPollsRaw) && currentPollsRaw >= 0
          ? Math.trunc(currentPollsRaw)
          : 0;
      const nextPolls = currentPolls + 1;

      if (nextPolls >= MAX_BEP20_UNMINED_POLLS) {
        const excDeposit = await this.recordDepositException({
          depositId: deposit._id.toString(),
          exceptionCode: DepositExceptionCode.OTHER,
          exceptionReason: 'Transaction was not mined on BSC within the verification window',
          network: 'BSC',
          receivingAddress,
          txHash,
          confirmations: 0,
          providerMeta: {
            source: 'bep20_bsc',
            txHash,
            bep20UnminedPolls: nextPolls,
          },
          notifyCustomer: true,
        });
        return {
          outcome: 'EXCEPTION',
          deposit: excDeposit,
          confirmations: 0,
          message: 'Transaction was not mined on BSC within the verification window',
        };
      }

      const updated = await this.depositModel
        .findOneAndUpdate(
          {
            _id: deposit._id,
            status: { $nin: [DepositStatus.VERIFIED_CREDITED, DepositStatus.EXPIRED] },
          },
          {
            $set: {
              status: DepositStatus.CONFIRMING,
              exceptionCode: null,
              exceptionReason: null,
              observedAmount: null,
              network: 'BSC',
              receivingAddress,
              confirmations: 0,
              providerMeta: mergeProviderMeta(deposit.providerMeta, {
                source: 'bep20_bsc',
                txHash,
                bep20UnminedPolls: nextPolls,
                ...(deposit.exceptionCode
                  ? { previousExceptionCode: deposit.exceptionCode }
                  : {}),
              }),
            },
          },
          { new: true },
        )
        .exec();

      if (shouldScheduleRecheck) {
        await this.paymentsQueueTransport?.enqueueBep20Verification(
          deposit._id.toString(),
          BEP20_RECHECK_DELAY_MS,
        );
      }

      return {
        outcome: 'CONFIRMING',
        deposit: this.toView(updated ?? deposit, userInfo),
        confirmations: 0,
        message: 'Transaction is pending confirmation on BSC',
      };
    }

    const latestBlock = await this.bscRpcClient.getLatestBlockNumber();
    const confirmations =
      latestBlock >= receipt.blockNumber ? latestBlock - receipt.blockNumber + 1 : 0;

    if (receipt.status !== 1) {
      const excDeposit = await this.recordDepositException({
        depositId: deposit._id.toString(),
        exceptionCode: DepositExceptionCode.OTHER,
        exceptionReason: `BSC transaction ${txHash} reverted on-chain (status=${receipt.status})`,
        network: 'BSC',
        receivingAddress,
        senderAccountId: receipt.from?.trim().toLowerCase() ?? null,
        txHash,
        blockNumber: receipt.blockNumber,
        confirmations,
        providerMeta: {
          source: 'bep20_bsc',
          txHash,
          receiptStatus: receipt.status,
          blockNumber: receipt.blockNumber,
          confirmations,
        },
        notifyCustomer: true,
      });
      return {
        outcome: 'EXCEPTION',
        deposit: excDeposit,
        confirmations,
        message: 'BSC transaction reverted on-chain and cannot be credited',
      };
    }

    const decoded = this.bscRpcClient.decodeUsdtTransfersTo(receipt, receivingAddress);
    const hasPositiveUsdt = compareUsdt(decoded.usdtTotal, '0.0000') > 0;
    const hasAnyTransferToUs = hasPositiveUsdt || decoded.nonUsdtContracts.length > 0;

    const rawSubmittedSender =
      typeof deposit.providerMeta?.submittedSenderAddress === 'string' &&
      deposit.providerMeta.submittedSenderAddress.trim()
        ? deposit.providerMeta.submittedSenderAddress.trim().toLowerCase()
        : deposit.senderAccountId?.trim().toLowerCase() || null;
    const submittedSender =
      rawSubmittedSender && /^0x[a-f0-9]{40}$/.test(rawSubmittedSender) ? rawSubmittedSender : null;

    const receiptFrom = receipt.from?.trim().toLowerCase() || null;
    const decodedSender = decoded.senderAddress?.trim().toLowerCase() || null;
    const allowedSenders = [decodedSender, receiptFrom].filter(
      (addr): addr is string => Boolean(addr && /^0x[a-f0-9]{40}$/.test(addr)),
    );

    if (
      submittedSender &&
      hasAnyTransferToUs &&
      allowedSenders.length > 0 &&
      !allowedSenders.includes(submittedSender)
    ) {
      const actualSender = decodedSender ?? receiptFrom;
      const excDeposit = await this.recordDepositException({
        depositId: deposit._id.toString(),
        exceptionCode: DepositExceptionCode.SENDER_MISMATCH,
        exceptionReason: `Submitted sender wallet ${submittedSender} does not match on-chain sender for transaction ${txHash}`,
        observedAmount: hasPositiveUsdt ? decoded.usdtTotal : null,
        network: 'BSC',
        receivingAddress,
        senderAccountId: submittedSender,
        blockNumber: receipt.blockNumber,
        confirmations,
        releaseTxHash: true,
        providerMeta: {
          source: 'bep20_bsc',
          attemptedTxHash: txHash,
          submittedSenderAddress: submittedSender,
          actualSenderRedacted: actualSender ? `***${actualSender.slice(-4)}` : null,
          blockNumber: receipt.blockNumber,
          confirmations,
        },
        notifyCustomer: true,
      });
      return {
        outcome: 'EXCEPTION',
        deposit: excDeposit,
        confirmations,
        message: 'Sender wallet address does not match this BSC transaction',
      };
    }

    if (confirmations < minConfirmations) {
      const updated = await this.depositModel
        .findOneAndUpdate(
          {
            _id: deposit._id,
            status: { $nin: [DepositStatus.VERIFIED_CREDITED, DepositStatus.EXPIRED] },
          },
          {
            $set: {
              status: DepositStatus.CONFIRMING,
              exceptionCode: null,
              exceptionReason: null,
              observedAmount: null,
              network: 'BSC',
              receivingAddress,
              blockNumber: receipt.blockNumber,
              confirmations,
              providerMeta: mergeProviderMeta(deposit.providerMeta, {
                source: 'bep20_bsc',
                txHash,
                bep20UnminedPolls: 0,
                ...(deposit.exceptionCode
                  ? { previousExceptionCode: deposit.exceptionCode }
                  : {}),
              }),
            },
          },
          { new: true },
        )
        .exec();

      if (shouldScheduleRecheck) {
        await this.paymentsQueueTransport?.enqueueBep20Verification(
          deposit._id.toString(),
          BEP20_RECHECK_DELAY_MS,
        );
      }

      return {
        outcome: 'CONFIRMING',
        deposit: this.toView(updated ?? deposit, userInfo),
        confirmations,
        message: `Waiting for BSC confirmations (${confirmations}/${minConfirmations})`,
      };
    }

    const blockTimestampMs = await this.bscRpcClient.getBlockTimestampMs(receipt.blockNumber);
    const providerTimestamp = new Date(blockTimestampMs);
    const senderAccountId = submittedSender ?? decodedSender ?? receiptFrom ?? null;

    if (!hasPositiveUsdt) {
      if (decoded.nonUsdtContracts.length > 0) {
        const observedContract = decoded.nonUsdtContracts[0]!;
        const excDeposit = await this.recordDepositException({
          depositId: deposit._id.toString(),
          exceptionCode: DepositExceptionCode.NON_USDT_ASSET,
          exceptionReason: `Received non-USDT BEP-20 token contract ${observedContract} instead of BSC-USD (${BSC_USDT_CONTRACT})`,
          observedAmount: null,
          network: 'BSC',
          tokenContract: observedContract,
          receivingAddress,
          senderAccountId,
          txHash,
          blockNumber: receipt.blockNumber,
          confirmations,
          providerTimestamp,
          providerMeta: {
            source: 'bep20_bsc',
            txHash,
            blockNumber: receipt.blockNumber,
            confirmations,
            nonUsdtContracts: decoded.nonUsdtContracts,
          },
          notifyCustomer: true,
        });
        return {
          outcome: 'EXCEPTION',
          deposit: excDeposit,
          confirmations,
          message: `Non-USDT BEP-20 contract (${observedContract}) recorded for Finance review`,
        };
      }

      if (decoded.senderAddress === null) {
        const excDeposit = await this.recordDepositException({
          depositId: deposit._id.toString(),
          exceptionCode: DepositExceptionCode.OTHER,
          exceptionReason: 'No BEP-20 transfer to receiving address found in transaction',
          network: 'BSC',
          receivingAddress,
          senderAccountId,
          txHash,
          blockNumber: receipt.blockNumber,
          confirmations,
          providerTimestamp,
          providerMeta: {
            source: 'bep20_bsc',
            txHash,
            blockNumber: receipt.blockNumber,
            confirmations,
          },
          notifyCustomer: true,
        });
        return {
          outcome: 'EXCEPTION',
          deposit: excDeposit,
          confirmations,
          message: 'No BEP-20 transfer to receiving address found in transaction',
        };
      }
    }

    return this.settleProviderTransfer({
      depositId: deposit._id.toString(),
      providerLabel: 'BEP-20 BSC',
      currency: 'USDT',
      timestampMs: blockTimestampMs,
      truncatedAmount4: decoded.usdtTotal,
      senderAccountId,
      network: 'BSC',
      tokenContract: BSC_USDT_CONTRACT,
      receivingAddress,
      txHash,
      blockNumber: receipt.blockNumber,
      confirmations,
      providerMeta: {
        source: 'bep20_bsc',
        txHash,
        blockNumber: receipt.blockNumber,
        confirmations,
        nonUsdtContracts: decoded.nonUsdtContracts,
      },
      settings,
      now: verificationNow,
      checkLookback: true,
      creditNote: `BEP-20 USDT deposit ${deposit.depositCode} (${txHash})`,
    });
  }

  /** Searches and paginates deposits for the Admin Payments console along with global status KPIs. */
  async listDeposits(query: ListDepositsQuery): Promise<DepositsPageResult> {
    await this.expireStalePendingDeposits();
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
    await this.expireStalePendingDeposits();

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
    } else if (
      beforeSnapshot.method === DepositMethod.BYBIT_PAY_RO &&
      beforeSnapshot.status === DepositStatus.PENDING &&
      this.bybitPayClient?.isConfigured()
    ) {
      const attemptedTxId =
        typeof beforeSnapshot.providerMeta?.attemptedTxId === 'string'
          ? beforeSnapshot.providerMeta.attemptedTxId.trim()
          : '';
      const submittedSenderUid =
        typeof beforeSnapshot.providerMeta?.submittedSenderBybitUid === 'string'
          ? beforeSnapshot.providerMeta.submittedSenderBybitUid.trim()
          : (beforeSnapshot.senderAccountId?.trim() ?? '');
      if (attemptedTxId && submittedSenderUid) {
        await this.verifyBybitDeposit(
          {
            userId: beforeSnapshot.userId,
            depositId: beforeSnapshot.id,
            txId: attemptedTxId,
            senderBybitUid: submittedSenderUid,
          },
          { bypassCustomerGuards: true },
        );
      }
    } else if (
      beforeSnapshot.method === DepositMethod.BEP20_USDT &&
      Boolean(beforeSnapshot.txHash) &&
      (beforeSnapshot.status === DepositStatus.PENDING ||
        beforeSnapshot.status === DepositStatus.CONFIRMING ||
        beforeSnapshot.status === DepositStatus.EXCEPTION) &&
      this.isBscRpcAvailable()
    ) {
      await this.verifyBep20Deposit(beforeSnapshot.id, undefined, {
        resetUnminedPolls: true,
      });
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
