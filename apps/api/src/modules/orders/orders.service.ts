import { randomBytes } from 'node:crypto';
import {
  addUsdt,
  compareUsdt,
  CreateOrderCheckoutDto,
  createOrderCheckoutSchema,
  CustomerInfoPromptType,
  FulfillmentMode,
  InputFieldType,
  InputSchemaFieldDto,
  multiplyUsdt,
  OrderStatus,
  ReferralCommissionStatus,
  RefundOrderDto,
  refundOrderSchema,
  RejectOrderNoRefundDto,
  rejectOrderNoRefundSchema,
  StaffRole,
  StockItemStatus,
  subUsdt,
  UserStatus,
  WalletReferenceType,
  WalletTxType,
} from '@dsdukan/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, FilterQuery, Model, Types } from 'mongoose';
import { AesGcmService } from '../../common/crypto/aes-gcm.service';
import { fromDecimal128, toDecimal128 } from '../../common/db/decimal128.util';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import { Package, PackageDocument } from '../catalog/schemas/package.schema';
import { Product, ProductDocument } from '../catalog/schemas/product.schema';
import { CUSTOMER_COPY } from '../notifications/customer-copy';
import { NotificationsService } from '../notifications/notifications.service';
import { ReferralsService } from '../referrals/referrals.service';
import { SettingsService } from '../settings/settings.service';
import { StaffService } from '../staff/staff.service';
import { StockService } from '../stock/stock.service';
import { User, UserDocument } from '../users/schemas/user.schema';
import { WalletService } from '../wallet/wallet.service';
import {
  Order,
  OrderDocument,
  OrderFulfillmentMeta,
  OrderTimelineEntry,
} from './schemas/order.schema';
import { OpsAlertsService } from '../observability/ops-alerts.service';
import { isInvoiceEligibleProduct, renderOrderInvoicePng } from './order-invoice.renderer';
import { escapeHtml } from '../notifications/telegram-html.util';
import { FulfillmentGroupsService } from '../bots/order-bots/fulfillment-groups.service';
import { TopupProviderRegistryService } from '../fulfillment/adapters/topup-provider-registry.service';
import { FulfillmentQueueService } from '../fulfillment/fulfillment-queue.service';

export interface OrderTimelineView {
  status: OrderStatus;
  actor: string;
  note: string;
  at: Date;
}

export interface OrderStockItemSummary {
  id: string;
  maskedPreview: string;
  status: StockItemStatus;
  assignedAt: Date | null;
}

export interface OrderSummaryView {
  id: string;
  orderCode: string;
  idempotencyKey: string;
  userId: string;
  userTelegramId: string | null;
  userUsername: string | null;
  productId: string;
  productName: string | null;
  productSlug?: string | null;
  invoiceEligible?: boolean;
  packageId: string;
  packageName: string | null;
  quantity: number;
  unitPrice: string;
  unitCostPrice: string;
  totalAmount: string;
  refundedAmount: string;
  refundedQuantity: number;
  fulfillmentMode: FulfillmentMode;
  status: OrderStatus;
  assignedGroupId: string | null;
  assignedOrderBotId: string | null;
  claimedByOperatorTelegramId: string | null;
  claimedByStaffId: string | null;
  claimedAt: Date | null;
  failureReason: string | null;
  referralCommissionPaid: boolean;
  referralCommissionStatus: ReferralCommissionStatus;
  referralCommissionPaidAt: Date | null;
  referralCommissionRatePct: number;
  referralCommissionAmount: string;
  referralCommissionClawedBack: boolean;
  customerInputsPurgedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderDetailView extends OrderSummaryView {
  customerInputsPlain: Record<string, string>;
  hasSensitiveInputs: boolean;
  awaitingCustomerInfo: boolean;
  customerInfoRequestedAt: Date | null;
  customerInfoPromptType: CustomerInfoPromptType | null;
  slaPausedDurationMs: number;
  slaWarnedAt: Date | null;
  externalApiRef: string | null;
  fulfillmentMeta: OrderFulfillmentMeta | null;
  statusTimeline: OrderTimelineView[];
  stockItems: OrderStockItemSummary[];
}

export interface OrdersPageResult {
  items: OrderSummaryView[];
  total: number;
  page: number;
  limit: number;
}

export interface CustomerOrderView {
  id: string;
  orderCode: string;
  idempotencyKey: string;
  userId: string;
  productId: string;
  productName: string | null;
  productSlug?: string | null;
  invoiceEligible?: boolean;
  packageId: string;
  packageName: string | null;
  quantity: number;
  unitPrice: string;
  totalAmount: string;
  refundedAmount: string;
  refundedQuantity: number;
  fulfillmentMode: FulfillmentMode;
  status: OrderStatus;
  awaitingCustomerInfo?: boolean;
  customerInputsPlain: Record<string, string>;
  hasSensitiveInputs: boolean;
  customerInputsPurgedAt: Date | null;
  deliveredItems: string[];
  failureReason: string | null;
  statusTimeline: OrderTimelineView[];
  createdAt: Date;
  updatedAt: Date;
}

export interface ReferredUserCommissionItem {
  userId: string;
  username: string | null;
  firstName: string | null;
  telegramId: string;
  isQualified: boolean;
  completedOrders: number;
  commissionEarned: string;
  commissionPending: string;
  joinedAt: Date;
}

export interface ReferredUsersPageResult {
  items: ReferredUserCommissionItem[];
  total: number;
  page: number;
  limit: number;
  totalCommissionEarned: string;
  totalCommissionPending: string;
}

export interface OrdersListQuery {
  search?: string;
  status?: OrderStatus;
  fulfillmentMode?: FulfillmentMode;
  userId?: string;
  assignedOrderBotId?: string;
  page?: number;
  limit?: number;
}

interface RelatedLookupMaps {
  users: Map<string, { telegramId: string; username: string | null }>;
  products: Map<string, { name: string; slug: string }>;
  packages: Map<string, { name: string }>;
}

const REFUNDABLE_STATUSES = new Set<OrderStatus>([
  OrderStatus.PROCESSING_API,
  OrderStatus.QUEUED_MANUAL,
  OrderStatus.IN_PROGRESS_MANUAL,
  OrderStatus.COMPLETED,
  OrderStatus.PARTIALLY_REFUNDED,
  OrderStatus.FAILED_PENDING_REFUND,
]);

const NON_REJECTABLE_STATUSES = new Set<OrderStatus>([
  OrderStatus.COMPLETED,
  OrderStatus.PARTIALLY_REFUNDED,
  OrderStatus.REFUNDED,
  OrderStatus.REJECTED_NO_REFUND,
]);

const REJECT_NO_REFUND_ROLES = new Set<StaffRole>([
  StaffRole.SUPER_ADMIN,
  StaffRole.MANAGER,
  StaffRole.FINANCE,
]);

function generateOrderCode(): string {
  const suffix = randomBytes(4).toString('hex').toUpperCase();
  return `ORD-${suffix}`;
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

function isInsufficientStockError(err: unknown): boolean {
  if (!(err instanceof ConflictException)) {
    return false;
  }
  const response = err.getResponse();
  return (
    typeof response === 'object' &&
    response !== null &&
    (response as { code?: string }).code === 'INSUFFICIENT_STOCK'
  );
}

function mapTimeline(entries: OrderTimelineEntry[] | undefined): OrderTimelineView[] {
  return (entries ?? []).map((entry) => ({
    status: entry.status,
    actor: entry.actor,
    note: entry.note,
    at: entry.at,
  }));
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);
  private groupCardSyncHandler?: (orderId: string, note?: string) => Promise<void>;

  constructor(
    @InjectModel(Order.name) private readonly orderModel: Model<OrderDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Product.name) private readonly productModel: Model<ProductDocument>,
    @InjectModel(Package.name) private readonly packageModel: Model<PackageDocument>,
    @InjectConnection() private readonly connection: Connection,
    private readonly walletService: WalletService,
    private readonly referralsService: ReferralsService,
    private readonly stockService: StockService,
    private readonly settingsService: SettingsService,
    private readonly staffService: StaffService,
    private readonly aesGcmService: AesGcmService,
    private readonly auditService: AuditService,
    @Optional() private readonly notificationsService?: NotificationsService,
    @Optional() private readonly fulfillmentGroups?: FulfillmentGroupsService,
    @Optional() private readonly topupProviders?: TopupProviderRegistryService,
    @Optional() private readonly fulfillmentQueue?: FulfillmentQueueService,
    @Optional() private readonly opsAlerts?: OpsAlertsService,
  ) {}

  /** Registers a callback to keep Telegram Order Bot group cards synced when orders change via Admin API. */
  registerGroupCardSyncHandler(handler: (orderId: string, note?: string) => Promise<void>): void {
    this.groupCardSyncHandler = handler;
  }

  private async syncOrderGroupCard(orderId: string, note?: string): Promise<void> {
    if (!this.groupCardSyncHandler) {
      return;
    }
    try {
      await this.groupCardSyncHandler(orderId, note);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Order Bot group card sync failed (order=${orderId}): ${message}`);
    }
  }

  /** Persists the active Customer Bot message ID for single-card order lifecycle updates. */
  async setCustomerMessageId(orderId: string, messageId: number): Promise<void> {
    if (!Types.ObjectId.isValid(orderId) || !Number.isInteger(messageId) || messageId <= 0) {
      return;
    }
    await this.orderModel
      .updateOne({ _id: new Types.ObjectId(orderId) }, { $set: { customerMessageId: messageId } })
      .exec();
  }

  /** Reads the latest tracked Customer Bot message ID for an order. */
  async getCustomerMessageId(orderId: string): Promise<number | null> {
    if (!Types.ObjectId.isValid(orderId)) {
      return null;
    }
    const doc = await this.orderModel
      .findById(orderId)
      .select('customerMessageId')
      .lean()
      .exec();
    return typeof doc?.customerMessageId === 'number' ? doc.customerMessageId : null;
  }

  async listAssignableStaff(): Promise<Array<{ id: string; name: string; role: StaffRole }>> {
    const staff = await this.staffService.findAll();
    return staff
      .filter((item) => item.isActive && item.telegramUserId && [StaffRole.OPERATOR, StaffRole.MANAGER, StaffRole.SUPER_ADMIN].includes(item.role))
      .map(({ id, name, role }) => ({ id, name, role }));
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

  private decryptDeliveryData(doc: OrderDocument): string[] {
    if (!doc.deliveryDataEncrypted) {
      return [];
    }
    const raw = this.aesGcmService.decrypt(doc.deliveryDataEncrypted);
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      throw new Error('Invalid decrypted delivery payload');
    }
    return parsed.map((item) => String(item));
  }

  private async loadRelatedMaps(docs: OrderDocument[]): Promise<RelatedLookupMaps> {
    if (docs.length === 0) {
      return {
        users: new Map(),
        products: new Map(),
        packages: new Map(),
      };
    }

    const userIds = Array.from(new Set(docs.map((d) => d.userId.toString()))).map(
      (id) => new Types.ObjectId(id),
    );
    const productIds = Array.from(new Set(docs.map((d) => d.productId.toString()))).map(
      (id) => new Types.ObjectId(id),
    );
    const packageIds = Array.from(new Set(docs.map((d) => d.packageId.toString()))).map(
      (id) => new Types.ObjectId(id),
    );

    const [userDocs, productDocs, packageDocs] = await Promise.all([
      this.userModel.find({ _id: { $in: userIds } }).select('telegramId username').lean(),
      this.productModel.find({ _id: { $in: productIds } }).select('name slug').lean(),
      this.packageModel.find({ _id: { $in: packageIds } }).select('name').lean(),
    ]);

    return {
      users: new Map(
        userDocs.map((u) => [
          u._id.toString(),
          { telegramId: u.telegramId, username: u.username ?? null },
        ]),
      ),
      products: new Map(
        productDocs.map((p) => [p._id.toString(), { name: p.name, slug: p.slug }]),
      ),
      packages: new Map(packageDocs.map((p) => [p._id.toString(), { name: p.name }])),
    };
  }

  private toSummaryView(doc: OrderDocument, maps: RelatedLookupMaps): OrderSummaryView {
    const userMeta = maps.users.get(doc.userId.toString());
    const prodMeta = maps.products.get(doc.productId.toString());
    const pkgMeta = maps.packages.get(doc.packageId.toString());

    return {
      id: doc._id.toString(),
      orderCode: doc.orderCode,
      idempotencyKey: doc.idempotencyKey,
      userId: doc.userId.toString(),
      userTelegramId: userMeta?.telegramId ?? null,
      userUsername: userMeta?.username ?? null,
      productId: doc.productId.toString(),
      productName: prodMeta?.name ?? null,
      productSlug: prodMeta?.slug ?? null,
      invoiceEligible: isInvoiceEligibleProduct(prodMeta?.slug),
      packageId: doc.packageId.toString(),
      packageName: pkgMeta?.name ?? null,
      quantity: doc.quantity,
      unitPrice: fromDecimal128(doc.unitPrice),
      unitCostPrice: fromDecimal128(doc.unitCostPrice),
      totalAmount: fromDecimal128(doc.totalAmount),
      refundedAmount: fromDecimal128(doc.refundedAmount),
      refundedQuantity: doc.refundedQuantity,
      fulfillmentMode: doc.fulfillmentMode,
      status: doc.status,
      assignedGroupId: doc.assignedGroupId ? doc.assignedGroupId.toString() : null,
      assignedOrderBotId: doc.assignedOrderBotId ? doc.assignedOrderBotId.toString() : null,
      claimedByOperatorTelegramId: doc.claimedByOperatorTelegramId ?? null,
      claimedByStaffId: doc.claimedByStaffId ?? null,
      claimedAt: doc.claimedAt ?? null,
      failureReason: doc.failureReason ?? null,
      referralCommissionPaid: doc.referralCommissionPaid,
      referralCommissionStatus:
        doc.referralCommissionStatus &&
        doc.referralCommissionStatus !== ReferralCommissionStatus.NONE
          ? doc.referralCommissionStatus
          : doc.referralCommissionClawedBack
            ? ReferralCommissionStatus.CLAWED_BACK
            : doc.referralCommissionPaid
              ? ReferralCommissionStatus.PAID
              : ReferralCommissionStatus.NONE,
      referralCommissionPaidAt: doc.referralCommissionPaidAt ?? null,
      referralCommissionRatePct: doc.referralCommissionRatePct ?? 0,
      referralCommissionAmount: fromDecimal128(doc.referralCommissionAmount),
      referralCommissionClawedBack: doc.referralCommissionClawedBack,
      customerInputsPurgedAt: doc.customerInputsPurgedAt ?? null,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  private async toDetailView(doc: OrderDocument): Promise<OrderDetailView> {
    const [maps, stockResult] = await Promise.all([
      this.loadRelatedMaps([doc]),
      this.stockService.listItems({ orderId: doc._id.toString(), page: 1, limit: 100 }),
    ]);

    return {
      ...this.toSummaryView(doc, maps),
      customerInputsPlain: (doc.customerInputsPlain ?? {}) as Record<string, string>,
      hasSensitiveInputs: Boolean(doc.customerInputsEncrypted),
      awaitingCustomerInfo: doc.awaitingCustomerInfo,
      customerInfoRequestedAt: doc.customerInfoRequestedAt ?? null,
      customerInfoPromptType: doc.customerInfoPromptType ?? null,
      slaPausedDurationMs: doc.slaPausedDurationMs,
      slaWarnedAt: doc.slaWarnedAt ?? null,
      externalApiRef: doc.externalApiRef ?? null,
      fulfillmentMeta: (doc.fulfillmentMeta ?? null) as OrderFulfillmentMeta | null,
      statusTimeline: mapTimeline(doc.statusTimeline),
      stockItems: stockResult.items.map((item) => ({
        id: item.id,
        maskedPreview: item.maskedPreview,
        status: item.status,
        assignedAt: item.assignedAt,
      })),
    };
  }

  private toCustomerOrderView(
    doc: OrderDocument,
    names: { productName: string | null; productSlug?: string | null; packageName: string | null },
  ): CustomerOrderView {
    return {
      id: doc._id.toString(),
      orderCode: doc.orderCode,
      idempotencyKey: doc.idempotencyKey,
      userId: doc.userId.toString(),
      productId: doc.productId.toString(),
      productName: names.productName,
      productSlug: names.productSlug ?? null,
      invoiceEligible: isInvoiceEligibleProduct(names.productSlug),
      packageId: doc.packageId.toString(),
      packageName: names.packageName,
      quantity: doc.quantity,
      unitPrice: fromDecimal128(doc.unitPrice),
      totalAmount: fromDecimal128(doc.totalAmount),
      refundedAmount: fromDecimal128(doc.refundedAmount),
      refundedQuantity: doc.refundedQuantity,
      fulfillmentMode: doc.fulfillmentMode,
      status: doc.status,
      awaitingCustomerInfo: Boolean(doc.awaitingCustomerInfo),
      customerInputsPlain: (doc.customerInputsPlain ?? {}) as Record<string, string>,
      hasSensitiveInputs: Boolean(doc.customerInputsEncrypted),
      customerInputsPurgedAt: doc.customerInputsPurgedAt ?? null,
      deliveredItems: this.decryptDeliveryData(doc),
      failureReason: doc.failureReason ?? null,
      statusTimeline: mapTimeline(doc.statusTimeline),
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  private validateAndSplitCustomerInputs(
    schema: InputSchemaFieldDto[],
    customerInputs: Record<string, string>,
  ): { plain: Record<string, string>; encrypted: string | null } {
    const sorted = [...schema].sort((a, b) => a.stepOrder - b.stepOrder);
    const plain: Record<string, string> = {};
    const sensitive: Record<string, string> = {};

    for (const field of sorted) {
      const raw = customerInputs[field.key];
      const val = typeof raw === 'string' ? raw.trim() : '';

      if (field.required && val.length === 0) {
        throw new BadRequestException(`Missing required input field: ${field.label}`);
      }
      if (val.length === 0) {
        continue;
      }

      if (field.type === InputFieldType.SELECT) {
        if (!Array.isArray(field.options) || !field.options.includes(val)) {
          throw new BadRequestException(`Invalid option for field: ${field.label}`);
        }
      } else if (field.type === InputFieldType.NUMBER && !/^-?\d+(\.\d+)?$/.test(val)) {
        throw new BadRequestException(`Field ${field.label} must be a valid number`);
      } else if (field.type === InputFieldType.EMAIL && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
        throw new BadRequestException(`Field ${field.label} must be a valid email`);
      }

      if (field.validationRegex) {
        const regex = new RegExp(field.validationRegex);
        if (!regex.test(val)) {
          throw new BadRequestException(`Invalid format for field: ${field.label}`);
        }
      }

      if (field.isSensitive) {
        sensitive[field.key] = val;
      } else {
        plain[field.key] = val;
      }
    }

    const encrypted =
      Object.keys(sensitive).length > 0
        ? this.aesGcmService.encrypt(JSON.stringify(sensitive))
        : null;

    return { plain, encrypted };
  }

  private async allocateOrderNumbers(
    productId: string,
    now: Date,
  ): Promise<{ globalOrderNumber: number; productDailyOrderNumber: number }> {
    const counters = this.orderModel.db.collection<{ _id: string; seq: number }>('order_counters');
    const dateKey = now.toISOString().slice(0, 10);
    const [globalRes, productRes] = await Promise.all([
      counters.findOneAndUpdate(
        { _id: 'global_order_number' },
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: 'after' },
      ),
      counters.findOneAndUpdate(
        { _id: `product_daily:${productId}:${dateKey}` },
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: 'after' },
      ),
    ]);
    return {
      globalOrderNumber: typeof globalRes?.seq === 'number' ? globalRes.seq : 1,
      productDailyOrderNumber: typeof productRes?.seq === 'number' ? productRes.seq : 1,
    };
  }

  private assertMatchingIdempotentOrder(
    existing: OrderDocument,
    userId: string,
    packageId: string,
    quantity: number,
  ): void {
    if (existing.userId.toString() !== userId) {
      throw new ConflictException('Idempotency key already belongs to a different user');
    }
    if (existing.packageId.toString() !== packageId || existing.quantity !== quantity) {
      throw new ConflictException('Idempotency key already used for a different order');
    }
  }

  /** Creates wallet-first orders for all fulfillment modes while preserving the AUTO_STOCK path. */
  async createOrder(input: {
    userId: string;
    dto: CreateOrderCheckoutDto;
    notifyCustomerReceipt?: boolean;
    customerMessageId?: number | null;
  }): Promise<{ order: CustomerOrderView; deliveredItems: string[]; duplicateReplay: boolean }> {
    const parsed = createOrderCheckoutSchema.safeParse(input.dto);
    if (!parsed.success) {
      throw new BadRequestException({ message: 'Validation failed', errors: parsed.error.flatten() });
    }
    const dto = parsed.data;
    const existing = await this.orderModel.findOne({ idempotencyKey: dto.idempotencyKey }).exec();
    if (existing) {
      this.assertMatchingIdempotentOrder(existing, input.userId, dto.packageId, dto.quantity);
      const maps = await this.loadRelatedMaps([existing]);
      const prodMeta = maps.products.get(existing.productId.toString());
      const order = this.toCustomerOrderView(existing, {
        productName: prodMeta?.name ?? null,
        productSlug: prodMeta?.slug ?? null,
        packageName: maps.packages.get(existing.packageId.toString())?.name ?? null,
      });
      return { order, deliveredItems: order.deliveredItems, duplicateReplay: true };
    }

    if (!Types.ObjectId.isValid(input.userId)) throw new BadRequestException('Invalid userId');
    const settings = await this.settingsService.getSettings();
    if (settings.maintenanceMode) {
      throw new ServiceUnavailableException(settings.maintenanceMessage || 'Store is currently under maintenance');
    }
    const user = await this.userModel.findById(input.userId).exec();
    if (!user) throw new NotFoundException('User not found');
    if (user.status === UserStatus.RESTRICTED || user.status === UserStatus.BLOCKED) {
      throw new ForbiddenException(`Account is ${user.status} and cannot place orders`);
    }
    const pkg = await this.packageModel.findById(dto.packageId).exec();
    if (!pkg || !pkg.isActive) throw new BadRequestException('Package is missing or inactive');
    const product = await this.productModel.findById(pkg.productId).exec();
    if (!product || !product.isActive) throw new BadRequestException('Product is missing or inactive');
    if (dto.quantity < pkg.minQuantity || dto.quantity > pkg.maxQuantity) {
      throw new BadRequestException(`Quantity must be between ${pkg.minQuantity} and ${pkg.maxQuantity}`);
    }
    if (product.fulfillmentMode === FulfillmentMode.AUTO_STOCK) {
      return this.createAutoStockOrder(input);
    }
    if (product.fulfillmentMode === FulfillmentMode.AUTO_API && dto.quantity !== 1) {
      throw new BadRequestException(`${product.fulfillmentMode} orders require quantity 1`);
    }

    let routing: { groupId: string; botId: string } | undefined;
    if (product.fulfillmentMode === FulfillmentMode.MANUAL_GROUP) {
      if (!this.fulfillmentGroups) throw new ServiceUnavailableException('Manual fulfillment routing is unavailable');
      const category = await this.productModel.db.model('Category').findById(product.categoryId).exec();
      const resolved = await this.fulfillmentGroups.resolveGroupAndBotForProduct(product, category);
      routing = { groupId: resolved.group.id, botId: resolved.bot.id };
    } else if (product.fulfillmentMode === FulfillmentMode.AUTO_API) {
      const providerKey = product.apiProviderConfig?.providerKey;
      if (!this.topupProviders?.hasProvider(providerKey)) {
        throw new BadRequestException(`AUTO_API provider is unavailable: ${providerKey ?? 'missing providerKey'}`);
      }
    } else {
      throw new BadRequestException(`Unsupported fulfillment mode: ${product.fulfillmentMode}`);
    }

    const { plain: customerInputsPlain, encrypted: customerInputsEncrypted } =
      this.validateAndSplitCustomerInputs(product.inputSchema ?? [], dto.customerInputs);
    const unitPrice = fromDecimal128(pkg.price);
    const totalAmount = multiplyUsdt(unitPrice, dto.quantity);
    const status = product.fulfillmentMode === FulfillmentMode.AUTO_API
      ? OrderStatus.PROCESSING_API
      : OrderStatus.QUEUED_MANUAL;
    const now = new Date();
    const orderNumbers = await this.allocateOrderNumbers(product._id.toString(), now);

    const created = await this.executeTransactionWithRetry(async (session) => {
      const duplicate = await this.orderModel.findOne({ idempotencyKey: dto.idempotencyKey }).session(session).exec();
      if (duplicate) {
        this.assertMatchingIdempotentOrder(duplicate, input.userId, dto.packageId, dto.quantity);
        return { document: duplicate, duplicateReplay: true };
      }
      const orderId = new Types.ObjectId();
      const orderCode = generateOrderCode();
      await this.walletService.debitForPurchase({
        userId: input.userId,
        amount: totalAmount,
        referenceId: orderId.toString(),
        idempotencyKey: `ord_pay:${orderId.toString()}`,
        note: `Order ${orderCode} (${product.name} - ${pkg.name}${dto.quantity > 1 ? ` x${dto.quantity}` : ''})`,
      }, session);
      const [document] = await this.orderModel.create([{
        _id: orderId,
        orderCode,
        globalOrderNumber: orderNumbers.globalOrderNumber,
        productDailyOrderNumber: orderNumbers.productDailyOrderNumber,
        idempotencyKey: dto.idempotencyKey,
        userId: new Types.ObjectId(input.userId),
        productId: product._id,
        packageId: pkg._id,
        quantity: dto.quantity,
        unitPrice: toDecimal128(unitPrice),
        unitCostPrice: pkg.costPrice,
        totalAmount: toDecimal128(totalAmount),
        refundedAmount: toDecimal128('0.0000'),
        refundedQuantity: 0,
        customerInputsPlain,
        customerInputsEncrypted,
        fulfillmentMode: product.fulfillmentMode,
        status,
        assignedGroupId: routing?.groupId ? new Types.ObjectId(routing.groupId) : null,
        assignedOrderBotId: routing?.botId ? new Types.ObjectId(routing.botId) : null,
        customerMessageId:
          typeof input.customerMessageId === 'number' ? input.customerMessageId : null,
        statusTimeline: [
          { status: OrderStatus.PAID, actor: `user:${input.userId}`, note: 'Wallet debited for checkout', at: now },
          { status, actor: `system:${product.fulfillmentMode.toLowerCase()}`, note: 'Order queued for fulfillment', at: now },
        ],
      }], { session });
      if (!document) throw new Error('Failed to create order document');
      return { document, duplicateReplay: false };
    });

    const orderView = this.toCustomerOrderView(created.document, {
      productName: product.name,
      productSlug: product.slug,
      packageName: pkg.name,
    });
    if (!created.duplicateReplay) {
      if (product.fulfillmentMode === FulfillmentMode.AUTO_API) await this.fulfillmentQueue?.enqueueApiDispatch(orderView.id);
      else await this.fulfillmentQueue?.enqueueManualDispatch(orderView.id);
      if (this.notificationsService && input.notifyCustomerReceipt !== false) {
        const html = product.fulfillmentMode === FulfillmentMode.AUTO_API
          ? CUSTOMER_COPY.orderProcessing({ orderCode: orderView.orderCode, productName: product.name, packageName: pkg.name })
          : CUSTOMER_COPY.orderQueuedManual({ orderCode: orderView.orderCode, productName: product.name, packageName: pkg.name });
        await this.enqueuePostCommitNotification(`order:${orderView.id}`, () => this.notificationsService!.enqueueCustomerMessage({
          chatId: user.telegramId,
          html,
          trackOrderCustomerMessage: true,
          jobId: `ord_queued_${orderView.id}`,
          metadata: { kind: 'ORDER_QUEUED', orderId: orderView.id, userId: input.userId },
        }));
      }
    }
    return { order: orderView, deliveredItems: [], duplicateReplay: created.duplicateReplay };
  }

  /** Executes an atomic multi-quantity AUTO_STOCK checkout inside a MongoDB ACID transaction. */
  async createAutoStockOrder(input: {
    userId: string;
    dto: CreateOrderCheckoutDto;
    notifyCustomerReceipt?: boolean;
    customerMessageId?: number | null;
  }): Promise<{ order: CustomerOrderView; deliveredItems: string[]; duplicateReplay: boolean }> {
    if (!Types.ObjectId.isValid(input.userId)) {
      throw new BadRequestException('Invalid userId');
    }

    const parsed = createOrderCheckoutSchema.safeParse(input.dto);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        errors: parsed.error.flatten(),
      });
    }
    const dto = parsed.data;

    const settings = await this.settingsService.getSettings();
    if (settings.maintenanceMode) {
      throw new ServiceUnavailableException(
        settings.maintenanceMessage || 'Store is currently under maintenance',
      );
    }

    const preExisting = await this.orderModel
      .findOne({ idempotencyKey: dto.idempotencyKey })
      .exec();
    if (preExisting) {
      this.assertMatchingIdempotentOrder(preExisting, input.userId, dto.packageId, dto.quantity);
      const maps = await this.loadRelatedMaps([preExisting]);
      const prodMeta = maps.products.get(preExisting.productId.toString());
      const orderView = this.toCustomerOrderView(preExisting, {
        productName: prodMeta?.name ?? null,
        productSlug: prodMeta?.slug ?? null,
        packageName: maps.packages.get(preExisting.packageId.toString())?.name ?? null,
      });
      return {
        order: orderView,
        deliveredItems: orderView.deliveredItems,
        duplicateReplay: true,
      };
    }

    const user = await this.userModel.findById(input.userId).exec();
    if (!user) {
      throw new NotFoundException('User not found');
    }
    if (user.status === UserStatus.RESTRICTED || user.status === UserStatus.BLOCKED) {
      throw new ForbiddenException(`Account is ${user.status} and cannot place orders`);
    }

    const pkg = await this.packageModel.findById(dto.packageId).exec();
    if (!pkg) {
      throw new NotFoundException('Package not found');
    }
    if (!pkg.isActive) {
      throw new BadRequestException('Package is inactive');
    }

    const product = await this.productModel.findById(pkg.productId).exec();
    if (!product) {
      throw new NotFoundException('Product not found');
    }
    if (!product.isActive) {
      throw new BadRequestException('Product is inactive');
    }
    if (product.fulfillmentMode !== FulfillmentMode.AUTO_STOCK) {
      throw new BadRequestException(
        `Fulfillment mode ${product.fulfillmentMode} is not supported by AUTO_STOCK checkout`,
      );
    }
    if (dto.quantity < pkg.minQuantity || dto.quantity > pkg.maxQuantity) {
      throw new BadRequestException(
        `Quantity must be between ${pkg.minQuantity} and ${pkg.maxQuantity}`,
      );
    }

    const { plain: customerInputsPlain, encrypted: customerInputsEncrypted } =
      this.validateAndSplitCustomerInputs(product.inputSchema ?? [], dto.customerInputs);

    const unitPriceStr = fromDecimal128(pkg.price);
    const totalAmountStr = multiplyUsdt(unitPriceStr, dto.quantity);
    const names = { productName: product.name, productSlug: product.slug, packageName: pkg.name };
    const orderNumbers = await this.allocateOrderNumbers(product._id.toString(), new Date());

    try {
      const txResult = await this.executeTransactionWithRetry(async (session) => {
        const existingInTx = await this.orderModel
          .findOne({ idempotencyKey: dto.idempotencyKey })
          .session(session)
          .exec();
        if (existingInTx) {
          this.assertMatchingIdempotentOrder(
            existingInTx,
            input.userId,
            dto.packageId,
            dto.quantity,
          );
          const orderView = this.toCustomerOrderView(existingInTx, names);
          return {
            order: orderView,
            deliveredItems: orderView.deliveredItems,
            duplicateReplay: true,
          };
        }

        const orderId = new Types.ObjectId();
        const orderCode = generateOrderCode();
        const now = new Date();

        await this.walletService.debitForPurchase(
          {
            userId: input.userId,
            amount: totalAmountStr,
            referenceId: orderId.toString(),
            idempotencyKey: `ord_pay:${orderId.toString()}`,
            note: `Order ${orderCode} (${product.name} - ${pkg.name} x${dto.quantity})`,
          },
          session,
        );

        const claimedItems = await this.stockService.claimAvailableForOrder(
          {
            packageId: pkg._id.toString(),
            quantity: dto.quantity,
            orderId,
          },
          session,
        );
        const deliveredItems = claimedItems.map((item) => item.plaintext);
        const deliveryDataEncrypted = this.aesGcmService.encrypt(JSON.stringify(deliveredItems));

        const orderCostAmount = multiplyUsdt(fromDecimal128(pkg.costPrice), dto.quantity);
        const comm = await this.referralsService.creditCommissionForCompletedOrder(
          {
            orderId: orderId.toString(),
            buyerUserId: input.userId,
            orderTotalAmount: totalAmountStr,
            orderCostAmount,
            referralCommissionEnabled: product.referralCommissionEnabled,
          },
          session,
        );

        const hasPendingCommission =
          comm.referrerId !== null &&
          comm.status === ReferralCommissionStatus.PENDING &&
          compareUsdt(comm.commissionAmount, '0.0000') > 0;

        const [createdOrder] = await this.orderModel.create(
          [
            {
              _id: orderId,
              orderCode,
              globalOrderNumber: orderNumbers.globalOrderNumber,
              productDailyOrderNumber: orderNumbers.productDailyOrderNumber,
              idempotencyKey: dto.idempotencyKey,
              userId: new Types.ObjectId(input.userId),
              productId: product._id,
              packageId: pkg._id,
              quantity: dto.quantity,
              unitPrice: toDecimal128(unitPriceStr),
              unitCostPrice: pkg.costPrice,
              totalAmount: toDecimal128(totalAmountStr),
              refundedAmount: toDecimal128('0.0000'),
              refundedQuantity: 0,
              customerInputsPlain,
              customerInputsEncrypted,
              customerInputsPurgedAt: null,
              fulfillmentMode: FulfillmentMode.AUTO_STOCK,
              status: OrderStatus.COMPLETED,
              assignedGroupId: null,
              assignedOrderBotId: null,
              groupMessageId: null,
              customerMessageId:
                typeof input.customerMessageId === 'number' ? input.customerMessageId : null,
              claimedByOperatorTelegramId: null,
              claimedByStaffId: null,
              claimedAt: null,
              awaitingCustomerInfo: false,
              customerInfoRequestedAt: null,
              customerInfoPromptType: null,
              slaPausedDurationMs: 0,
              slaWarnedAt: null,
              deliveryDataEncrypted,
              failureReason: null,
              referralCommissionPaid: false,
              referralCommissionStatus: hasPendingCommission
                ? ReferralCommissionStatus.PENDING
                : ReferralCommissionStatus.NONE,
              referralReferrerId: hasPendingCommission ? new Types.ObjectId(comm.referrerId!) : null,
              referralCommissionPaidAt: null,
              referralCommissionRatePct: hasPendingCommission ? comm.ratePct : 0,
              referralCommissionAmount: toDecimal128(
                hasPendingCommission ? comm.commissionAmount : '0.0000',
              ),
              referralCommissionClawedBack: false,
              statusTimeline: [
                {
                  status: OrderStatus.PAID,
                  actor: `user:${input.userId}`,
                  note: 'Wallet debited for checkout',
                  at: now,
                },
                {
                  status: OrderStatus.COMPLETED,
                  actor: 'system:auto_stock',
                  note: `Delivered ${dto.quantity} stock item(s)`,
                  at: now,
                },
              ],
            },
          ],
          { session },
        );

        if (!createdOrder) {
          throw new Error('Failed to create order document');
        }

        const orderView = this.toCustomerOrderView(createdOrder, names);
        return {
          order: orderView,
          deliveredItems,
          duplicateReplay: false,
          referralCommission: comm,
        };
      });

      if (!txResult.duplicateReplay && this.notificationsService) {
        const notifications = this.notificationsService;
        const shouldNotifyReceipt = input.notifyCustomerReceipt !== false;
        await this.enqueuePostCommitNotification(`order:${txResult.order.id}`, async () => {
          if (shouldNotifyReceipt) {
            await notifications.enqueueCustomerMessage({
              chatId: user.telegramId,
              html: CUSTOMER_COPY.orderReceiptDelivered({
                orderCode: txResult.order.orderCode,
                productName: product.name,
                packageName: pkg.name,
                quantity: dto.quantity,
                totalAmount: txResult.order.totalAmount,
                deliveredItems: txResult.deliveredItems,
              }),
              extra: {
                reply_markup: {
                  inline_keyboard: [
                    ...(isInvoiceEligibleProduct(product.slug)
                      ? [[{ text: 'Send Screenshot', callback_data: `ord:invoice:${txResult.order.id}` }]]
                      : []),
                    [
                      { text: 'My Orders', callback_data: 'orders:1' },
                      { text: 'Home', callback_data: 'nav:home' },
                    ],
                  ],
                },
              },
              trackOrderCustomerMessage: true,
              jobId: `ord_deliv_${txResult.order.id}`,
              metadata: {
                kind: 'ORDER_DELIVERED',
                orderId: txResult.order.id,
                userId: input.userId,
              },
            });
          }

          const comm = txResult.referralCommission;
          if (comm?.referrerId && compareUsdt(comm.commissionAmount, '0.0000') > 0) {
            const referrer = await this.userModel
              .findById(comm.referrerId)
              .select('telegramId referralStats')
              .lean()
              .exec();
            if (referrer?.telegramId) {
              await notifications.enqueueCustomerMessage({
                chatId: referrer.telegramId,
                html: CUSTOMER_COPY.referralCommissionPending({
                  orderCode: txResult.order.orderCode,
                  commissionAmount: comm.commissionAmount,
                  ratePct: comm.ratePct,
                  tierName: comm.tierName,
                  pendingTotal: fromDecimal128(referrer.referralStats?.pendingEarned),
                }),
                jobId: `ref_comm_pending_${txResult.order.id}`,
                metadata: {
                  kind: 'REFERRAL_COMMISSION_PENDING',
                  orderId: txResult.order.id,
                  userId: comm.referrerId,
                },
              });
            }
          }
        });
      }

      return {
        order: txResult.order,
        deliveredItems: txResult.deliveredItems,
        duplicateReplay: txResult.duplicateReplay,
      };
    } catch (err: unknown) {
      if (isInsufficientStockError(err)) {
        await this.stockService.syncPackageStockCount(pkg._id.toString());
        throw err;
      }

      if (isDuplicateKeyError(err)) {
        const raceOrder = await this.orderModel
          .findOne({ idempotencyKey: dto.idempotencyKey })
          .exec();
        if (raceOrder) {
          this.assertMatchingIdempotentOrder(raceOrder, input.userId, dto.packageId, dto.quantity);
          const orderView = this.toCustomerOrderView(raceOrder, names);
          return {
            order: orderView,
            deliveredItems: orderView.deliveredItems,
            duplicateReplay: true,
          };
        }
      }

      throw err;
    }
  }

  /** Processes a full or item-level partial ACID refund with cap checks and 1% referral clawback. */
  async refundOrder(
    orderId: string,
    dto: RefundOrderDto,
    actor: AuditActorMeta,
  ): Promise<OrderDetailView> {
    if (!Types.ObjectId.isValid(orderId)) {
      throw new BadRequestException('Invalid order id');
    }
    const parsed = refundOrderSchema.safeParse(dto);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        errors: parsed.error.flatten(),
      });
    }
    const validatedDto = parsed.data;

    const staff = await this.staffService.findById(actor.staffId);
    if (!staff || !staff.isActive) {
      throw new ForbiddenException('Staff account is inactive or not found');
    }

    const txResult = await this.executeTransactionWithRetry(async (session) => {
      const order = await this.orderModel.findById(orderId).session(session).exec();
      if (!order) {
        throw new NotFoundException('Order not found');
      }
      if (!REFUNDABLE_STATUSES.has(order.status)) {
        throw new BadRequestException(`Order in status ${order.status} cannot be refunded`);
      }

      if (
        validatedDto.mode === 'PARTIAL_ITEMS' &&
        order.fulfillmentMode !== FulfillmentMode.AUTO_STOCK
      ) {
        throw new BadRequestException(
          'Item-level partial refund is only supported for AUTO_STOCK orders',
        );
      }

      const remainingQty = order.quantity - order.refundedQuantity;
      const totalAmountStr = fromDecimal128(order.totalAmount);
      const prevRefundedAmountStr = fromDecimal128(order.refundedAmount);
      const remainingAmountStr = subUsdt(totalAmountStr, prevRefundedAmountStr);

      if (remainingQty <= 0 || compareUsdt(remainingAmountStr, '0.0000') <= 0) {
        throw new BadRequestException('Order has no remaining refundable balance');
      }

      let refundQty = 0;
      let refundAmount = '0.0000';
      let affectedStockIds: string[] = [];

      if (validatedDto.mode === 'FULL') {
        if (order.fulfillmentMode === FulfillmentMode.AUTO_STOCK) {
          const stockRes = await this.stockService.handleRefundedStockItems(
            {
              orderId: order._id,
              restockItems: validatedDto.restockItems,
            },
            session,
          );
          if (
            order.status !== OrderStatus.FAILED_PENDING_REFUND &&
            stockRes.refundedQuantity !== remainingQty
          ) {
            throw new BadRequestException(
              'Expected remaining SOLD stock items not found for FULL refund',
            );
          }
          affectedStockIds = stockRes.affectedIds;
        }
        refundQty = remainingQty;
        refundAmount = remainingAmountStr;
      } else {
        const requestedIds = validatedDto.stockItemIds ?? [];
        if (requestedIds.length > remainingQty) {
          throw new BadRequestException(
            `Cannot refund ${requestedIds.length} item(s); only ${remainingQty} remaining`,
          );
        }

        const stockRes = await this.stockService.handleRefundedStockItems(
          {
            orderId: order._id,
            stockItemIds: requestedIds,
            restockItems: validatedDto.restockItems,
          },
          session,
        );
        affectedStockIds = stockRes.affectedIds;
        refundQty = stockRes.refundedQuantity;
        refundAmount =
          refundQty === remainingQty
            ? remainingAmountStr
            : multiplyUsdt(fromDecimal128(order.unitPrice), refundQty);
      }

      const newRefundedQty = order.refundedQuantity + refundQty;
      const newRefundedAmount = addUsdt(prevRefundedAmountStr, refundAmount);

      if (staff.role === StaffRole.OPERATOR) {
        const capStr =
          staff.operatorAutoRefundCap === null || staff.operatorAutoRefundCap === undefined
            ? null
            : fromDecimal128(staff.operatorAutoRefundCap);
        if (
          capStr === null ||
          compareUsdt(capStr, '0.0000') <= 0 ||
          compareUsdt(newRefundedAmount, capStr) > 0
        ) {
          throw new ForbiddenException(
            `Refunded amount ${newRefundedAmount} USDT exceeds operator auto-refund cap`,
          );
        }
      }

      const isFullyRefunded =
        newRefundedQty >= order.quantity || compareUsdt(newRefundedAmount, totalAmountStr) >= 0;
      const nextStatus = isFullyRefunded ? OrderStatus.REFUNDED : OrderStatus.PARTIALLY_REFUNDED;
      const refundSeq = String(newRefundedQty);

      const refundCreditRes = await this.walletService.credit(
        {
          userId: order.userId.toString(),
          type: WalletTxType.REFUND_CREDIT,
          amount: refundAmount,
          referenceType: WalletReferenceType.ORDER,
          referenceId: order._id.toString(),
          idempotencyKey: `ord_refund:${order._id.toString()}:${refundSeq}`,
          note: `Refund for order ${order.orderCode}: ${validatedDto.reason}`,
          performedByStaffId: actor.staffId,
        },
        session,
      );

      const refundCostAmount = multiplyUsdt(fromDecimal128(order.unitCostPrice), refundQty);
      const currentCommissionAmt = fromDecimal128(order.referralCommissionAmount);
      const clawbackRes = await this.referralsService.clawbackForRefundedOrder(
        {
          orderId: order._id.toString(),
          buyerUserId: order.userId.toString(),
          refundAmount,
          refundCostAmount,
          ratePct: order.referralCommissionRatePct > 0 ? order.referralCommissionRatePct : 1,
          refundSeq,
          alreadyPaid: order.referralCommissionPaid,
          commissionStatus: order.referralCommissionStatus,
          pendingCommissionAmount: currentCommissionAmt,
          isFullRefund: nextStatus === OrderStatus.REFUNDED,
          referrerId: order.referralReferrerId?.toString() ?? null,
        },
        session,
      );

      const clawedBack =
        order.referralCommissionClawedBack ||
        compareUsdt(clawbackRes.clawbackAmount, '0.0000') > 0;

      const commissionUpdateFields: Record<string, unknown> = {
        referralCommissionClawedBack: clawedBack,
      };
      if (compareUsdt(clawbackRes.pendingReducedAmount, '0.0000') > 0) {
        const rawRem = subUsdt(currentCommissionAmt, clawbackRes.pendingReducedAmount);
        const clampedRem = compareUsdt(rawRem, '0.0000') > 0 ? rawRem : '0.0000';
        commissionUpdateFields.referralCommissionAmount = toDecimal128(clampedRem);
        if (compareUsdt(clampedRem, '0.0000') <= 0) {
          commissionUpdateFields.referralCommissionStatus = ReferralCommissionStatus.CANCELLED;
        }
      } else if (clawedBack) {
        commissionUpdateFields.referralCommissionStatus = ReferralCommissionStatus.CLAWED_BACK;
      }

      const updated = await this.orderModel
        .findOneAndUpdate(
          {
            _id: order._id,
            status: order.status,
            refundedQuantity: order.refundedQuantity,
          },
          {
            $set: {
              status: nextStatus,
              refundedAmount: toDecimal128(newRefundedAmount),
              refundedQuantity: newRefundedQty,
              failureReason: validatedDto.reason,
              ...commissionUpdateFields,
            },
            $push: {
              statusTimeline: {
                status: nextStatus,
                actor: `staff:${actor.staffId}`,
                note: `${validatedDto.mode} refund (${refundAmount} USDT): ${validatedDto.reason}`,
                at: new Date(),
              },
            },
          },
          { new: true, session },
        )
        .exec();

      if (!updated) {
        throw new ConflictException('Concurrent order refund conflict');
      }

      await this.auditService.record(
        {
          ...actor,
          action: 'ORDER_REFUNDED',
          module: 'orders',
          targetId: order._id.toString(),
          beforeSnapshot: {
            status: order.status,
            refundedAmount: prevRefundedAmountStr,
            refundedQuantity: order.refundedQuantity,
          },
          afterSnapshot: {
            status: updated.status,
            refundedAmount: newRefundedAmount,
            refundedQuantity: newRefundedQty,
            refundAmount,
            refundedQty: refundQty,
            mode: validatedDto.mode,
            restockItems: validatedDto.restockItems,
            stockItemIds: affectedStockIds,
            clawbackAmount: clawbackRes.clawbackAmount,
            reason: validatedDto.reason,
          },
        },
        session,
      );

      return {
        updated,
        refundAmount,
        buyerNewBalance: refundCreditRes.balanceAfter,
        refundSeq,
        clawbackAmount: clawbackRes.clawbackAmount,
        referrerId: clawbackRes.referrerId,
        isPartial: !isFullyRefunded,
      };
    });

    if (this.notificationsService) {
      const notifications = this.notificationsService;
      const orderIdStr = txResult.updated._id.toString();
      await this.enqueuePostCommitNotification(`refund:${orderIdStr}`, async () => {
        const buyer = await this.userModel
          .findById(txResult.updated.userId)
          .select('telegramId')
          .lean()
          .exec();
        if (buyer?.telegramId) {
          await notifications.enqueueCustomerMessage({
            chatId: buyer.telegramId,
            html: CUSTOMER_COPY.orderRefunded({
              orderCode: txResult.updated.orderCode,
              refundAmount: txResult.refundAmount,
              newBalance: txResult.buyerNewBalance,
              reason: validatedDto.reason,
              isPartial: txResult.isPartial,
            }),
            replaceMessageId: txResult.updated.customerMessageId ?? undefined,
            trackOrderCustomerMessage: true,
            jobId: `ord_refund_${orderIdStr}_${txResult.refundSeq}`,
            metadata: {
              kind: 'ORDER_REFUNDED',
              orderId: orderIdStr,
              userId: txResult.updated.userId.toString(),
            },
          });
        }

        if (txResult.referrerId && compareUsdt(txResult.clawbackAmount, '0.0000') > 0) {
          const referrer = await this.userModel
            .findById(txResult.referrerId)
            .select('telegramId walletBalance')
            .lean()
            .exec();
          if (referrer?.telegramId) {
            await notifications.enqueueCustomerMessage({
              chatId: referrer.telegramId,
              html: CUSTOMER_COPY.referralCommissionClawedBack({
                orderCode: txResult.updated.orderCode,
                clawbackAmount: txResult.clawbackAmount,
                newBalance: fromDecimal128(referrer.walletBalance),
              }),
              jobId: `ref_clawback_${orderIdStr}_${txResult.refundSeq}`,
              metadata: {
                kind: 'REFERRAL_CLAWBACK',
                orderId: orderIdStr,
                userId: txResult.referrerId,
              },
            });
          }
        }
      });
    }

    await this.syncOrderGroupCard(
      txResult.updated._id.toString(),
      `Failed & refunded — Reason: ${validatedDto.reason}`,
    );

    return this.toDetailView(txResult.updated);
  }

  async completeOrderAtomically(input: {
    orderId: string;
    actor: string;
    deliveryData?: string[];
    externalApiRef?: string;
    fulfillmentMeta?: Partial<OrderFulfillmentMeta>;
    allowFailedPendingCompletion?: boolean;
    note: string;
  }): Promise<OrderDetailView> {
    if (!Types.ObjectId.isValid(input.orderId)) throw new BadRequestException('Invalid order id');
    const completion = await this.executeTransactionWithRetry(async (session) => {
      const order = await this.orderModel.findById(input.orderId).session(session).exec();
      if (!order) throw new NotFoundException('Order not found');
      if (order.status === OrderStatus.COMPLETED) return { order, commission: null };
      const allowedStatuses: OrderStatus[] = [
        OrderStatus.PROCESSING_API,
        OrderStatus.QUEUED_MANUAL,
        OrderStatus.IN_PROGRESS_MANUAL,
        ...(input.allowFailedPendingCompletion ? [OrderStatus.FAILED_PENDING_REFUND] : []),
      ];
      if (!allowedStatuses.includes(order.status)) {
        throw new BadRequestException(`Order in status ${order.status} cannot be completed`);
      }
      const product = await this.productModel.findById(order.productId).session(session).exec();
      const orderCostAmount = multiplyUsdt(fromDecimal128(order.unitCostPrice), order.quantity);
      const commission = await this.referralsService.creditCommissionForCompletedOrder({
        orderId: order.id,
        buyerUserId: order.userId.toString(),
        orderTotalAmount: fromDecimal128(order.totalAmount),
        orderCostAmount,
        referralCommissionEnabled: product?.referralCommissionEnabled ?? false,
      }, session);
      const hasPendingCommission = Boolean(
        commission.referrerId &&
          commission.status === ReferralCommissionStatus.PENDING &&
          compareUsdt(commission.commissionAmount, '0.0000') > 0,
      );
      const mergedMeta = input.fulfillmentMeta
        ? { ...(order.fulfillmentMeta ?? {}), ...input.fulfillmentMeta }
        : order.fulfillmentMeta;
      const updated = await this.orderModel.findOneAndUpdate(
        { _id: order._id, status: order.status },
        {
          $set: {
            status: OrderStatus.COMPLETED,
            ...(input.deliveryData ? { deliveryDataEncrypted: this.aesGcmService.encrypt(JSON.stringify(input.deliveryData)) } : {}),
            ...(input.externalApiRef ? { externalApiRef: input.externalApiRef } : {}),
            ...(input.fulfillmentMeta ? { fulfillmentMeta: mergedMeta } : {}),
            referralCommissionPaid: false,
            referralCommissionStatus: hasPendingCommission
              ? ReferralCommissionStatus.PENDING
              : ReferralCommissionStatus.NONE,
            referralReferrerId: hasPendingCommission
              ? new Types.ObjectId(commission.referrerId!)
              : null,
            referralCommissionPaidAt: null,
            referralCommissionRatePct: hasPendingCommission ? commission.ratePct : 0,
            referralCommissionAmount: toDecimal128(
              hasPendingCommission ? commission.commissionAmount : '0.0000',
            ),
          },
          $push: { statusTimeline: { status: OrderStatus.COMPLETED, actor: input.actor, note: input.note, at: new Date() } },
        },
        { new: true, session },
      ).exec();
      if (!updated) throw new ConflictException('Concurrent order completion conflict');
      return { order: updated, commission };
    });
    if (completion.commission && this.notificationsService) {
      const [buyer, product, pkg] = await Promise.all([
        this.userModel.findById(completion.order.userId).select('telegramId').lean().exec(),
        this.productModel.findById(completion.order.productId).select('name slug').lean().exec(),
        this.packageModel.findById(completion.order.packageId).select('name').lean().exec(),
      ]);
      const deliveredItems = input.deliveryData ?? [];
      const plainInputs = (completion.order.customerInputsPlain ?? {}) as Record<string, string>;
      const isAutoApi = completion.order.fulfillmentMode === FulfillmentMode.AUTO_API;
      const playerUidEntry = isAutoApi
        ? Object.entries(plainInputs).find(([key, val]) => /player|account|uid|id/i.test(key) && Boolean(val?.trim()))
        : undefined;
      const playerUid = playerUidEntry?.[1]?.trim() ?? null;
      const playerName = isAutoApi
        ? (completion.order.fulfillmentMeta?.characName?.trim() || null)
        : null;
      if (buyer?.telegramId) {
        await this.enqueuePostCommitNotification(`complete:${completion.order.id}`, () => this.notificationsService!.enqueueCustomerMessage({
          chatId: buyer.telegramId,
          html: CUSTOMER_COPY.orderReceiptDelivered({
            orderCode: completion.order.orderCode,
            productName: product?.name ?? 'Product',
            packageName: pkg?.name ?? 'Package',
            quantity: completion.order.quantity,
            totalAmount: fromDecimal128(completion.order.totalAmount),
            deliveredItems,
            playerUid,
            playerName,
          }),
          extra: {
            reply_markup: {
              inline_keyboard: [
                ...(isInvoiceEligibleProduct(product?.slug)
                  ? [[{ text: 'Send Screenshot', callback_data: `ord:invoice:${completion.order.id}` }]]
                  : []),
                [
                  { text: 'My Orders', callback_data: 'orders:1' },
                  { text: 'Home', callback_data: 'nav:home' },
                ],
              ],
            },
          },
          replaceMessageId: completion.order.customerMessageId ?? undefined,
          trackOrderCustomerMessage: true,
          jobId: `ord_complete_${completion.order.id}`,
          metadata: { kind: 'ORDER_DELIVERED', orderId: completion.order.id, userId: completion.order.userId.toString() },
        }));
      }
      if (completion.commission.referrerId && compareUsdt(completion.commission.commissionAmount, '0.0000') > 0) {
        const referrer = await this.userModel.findById(completion.commission.referrerId).select('telegramId referralStats').lean().exec();
        if (referrer?.telegramId) {
          await this.enqueuePostCommitNotification(`referral:${completion.order.id}`, () => this.notificationsService!.enqueueCustomerMessage({
            chatId: referrer.telegramId,
            html: CUSTOMER_COPY.referralCommissionPending({
              orderCode: completion.order.orderCode,
              commissionAmount: completion.commission!.commissionAmount,
              ratePct: completion.commission!.ratePct,
              tierName: completion.commission!.tierName,
              pendingTotal: fromDecimal128(referrer.referralStats?.pendingEarned),
            }),
            jobId: `ref_comm_pending_${completion.order.id}`,
            metadata: { kind: 'REFERRAL_COMMISSION_PENDING', orderId: completion.order.id, userId: completion.commission!.referrerId! },
          }));
        }
      }
    }
    return this.toDetailView(completion.order);
  }

  async manualCompleteOrder(orderId: string, deliveredNote: string | undefined, note: string, actor: AuditActorMeta): Promise<OrderDetailView> {
    const staff = await this.staffService.findById(actor.staffId);
    if (!staff || !staff.isActive || ![StaffRole.SUPER_ADMIN, StaffRole.MANAGER, StaffRole.OPERATOR].includes(staff.role)) {
      throw new ForbiddenException('Staff cannot complete manual fulfillment orders');
    }
    const order = await this.orderModel.findById(orderId).exec();
    if (!order) throw new NotFoundException('Order not found');
    if (staff.role === StaffRole.OPERATOR && order.claimedByStaffId !== actor.staffId) {
      throw new ForbiddenException('Only the claiming operator may complete this order');
    }
    const deliveryData = deliveredNote?.trim() ? [deliveredNote.trim()] : undefined;
    const completed = await this.completeOrderAtomically({
      orderId,
      actor: `staff:${actor.staffId}`,
      deliveryData,
      allowFailedPendingCompletion: order.status === OrderStatus.FAILED_PENDING_REFUND,
      note,
    });
    await this.syncOrderGroupCard(orderId, `Completed by ${staff.name}`);
    return completed;
  }

  async forceReassignOrder(orderId: string, targetStaffId: string, reason: string, actor: AuditActorMeta): Promise<OrderDetailView> {
    const target = await this.staffService.findById(targetStaffId);
    if (!target || !target.isActive || !target.telegramUserId || ![StaffRole.OPERATOR, StaffRole.MANAGER, StaffRole.SUPER_ADMIN].includes(target.role)) {
      throw new BadRequestException('Target staff must be active, whitelisted, and eligible for fulfillment');
    }
    const order = await this.orderModel.findById(orderId).exec();
    if (!order) throw new NotFoundException('Order not found');
    if (![OrderStatus.QUEUED_MANUAL, OrderStatus.IN_PROGRESS_MANUAL].includes(order.status)) {
      throw new BadRequestException('Only open manual fulfillment orders can be reassigned');
    }
    const before = { status: order.status, claimedByStaffId: order.claimedByStaffId, claimedByOperatorTelegramId: order.claimedByOperatorTelegramId };
    order.status = OrderStatus.IN_PROGRESS_MANUAL;
    order.claimedByStaffId = targetStaffId;
    order.claimedByOperatorTelegramId = target.telegramUserId;
    order.claimedByActorLabel = target.name;
    order.claimedAt = new Date();
    order.awaitingCustomerInfo = false;
    order.customerInfoRequestedAt = null;
    order.customerInfoPromptType = null;
    order.slaPausedDurationMs = 0;
    order.slaWarnedAt = null;
    order.statusTimeline.push({ status: OrderStatus.IN_PROGRESS_MANUAL, actor: `staff:${actor.staffId}`, note: `Reassigned to ${target.name}: ${reason}`, at: new Date() } as OrderTimelineEntry);
    await order.save();
    await this.auditService.record({ ...actor, action: 'ORDER_FORCE_REASSIGNED', module: 'orders', targetId: order.id, beforeSnapshot: before, afterSnapshot: { claimedByStaffId: targetStaffId, claimedByOperatorTelegramId: target.telegramUserId, reason } });
    await this.syncOrderGroupCard(order.id, `Order reassigned to ${target.name}.`);
    return this.toDetailView(order);
  }

  async recordApiJobStarted(
    orderId: string,
    externalApiRef: string,
    meta: Partial<OrderFulfillmentMeta>,
  ): Promise<boolean> {
    if (!Types.ObjectId.isValid(orderId)) return false;
    const existing = await this.orderModel.findById(orderId).exec();
    if (!existing || existing.status !== OrderStatus.PROCESSING_API) return false;
    if (existing.externalApiRef) return false;

    const mergedMeta: OrderFulfillmentMeta = {
      ...(existing.fulfillmentMeta ?? {}),
      ...meta,
      sparkJobId: meta.sparkJobId ?? externalApiRef,
      apiJobStartedAt: meta.apiJobStartedAt ?? new Date().toISOString(),
    };

    const updated = await this.orderModel
      .findOneAndUpdate(
        {
          _id: existing._id,
          status: OrderStatus.PROCESSING_API,
          $or: [{ externalApiRef: { $exists: false } }, { externalApiRef: null }, { externalApiRef: '' }],
        },
        {
          $set: {
            externalApiRef,
            fulfillmentMeta: mergedMeta,
          },
          $push: {
            statusTimeline: {
              status: OrderStatus.PROCESSING_API,
              actor: 'system:auto_api',
              note: `Submitted provider job ${externalApiRef}`,
              at: new Date(),
            },
          },
        },
        { new: true },
      )
      .exec();
    return Boolean(updated);
  }

  async escalateApiOrderToAdmin(
    orderId: string,
    input: {
      reason: string;
      externalApiRef?: string;
      fulfillmentMeta?: Partial<OrderFulfillmentMeta>;
    },
  ): Promise<OrderDetailView> {
    const order = await this.orderModel.findById(orderId).exec();
    if (!order) throw new NotFoundException('Order not found');
    if (order.status === OrderStatus.FAILED_PENDING_REFUND) return this.toDetailView(order);
    if (order.status !== OrderStatus.PROCESSING_API) return this.toDetailView(order);

    const mergedMeta: OrderFulfillmentMeta = {
      ...(order.fulfillmentMeta ?? {}),
      ...(input.fulfillmentMeta ?? {}),
      ...(input.externalApiRef ? { sparkJobId: input.externalApiRef } : {}),
      fallbackReason: input.reason,
    };

    const updated = await this.orderModel
      .findOneAndUpdate(
        { _id: order._id, status: OrderStatus.PROCESSING_API },
        {
          $set: {
            status: OrderStatus.FAILED_PENDING_REFUND,
            failureReason: input.reason,
            fulfillmentMeta: mergedMeta,
            ...(input.externalApiRef ? { externalApiRef: input.externalApiRef } : {}),
          },
          $push: {
            statusTimeline: {
              status: OrderStatus.FAILED_PENDING_REFUND,
              actor: 'system:auto_api',
              note: input.reason,
              at: new Date(),
            },
          },
        },
        { new: true },
      )
      .exec();
    if (!updated) throw new ConflictException('Concurrent AUTO_API escalation conflict');

    if (this.opsAlerts) {
      const isPartial =
        typeof mergedMeta.creditedUc === 'number' &&
        mergedMeta.creditedUc > 0 &&
        typeof mergedMeta.remainingUc === 'number' &&
        mergedMeta.remainingUc > 0;
      const alertLines = [
        `Order: ${updated.orderCode}`,
        `Reason: ${input.reason}`,
        ...(isPartial
          ? [
              `Credited UC: ${mergedMeta.creditedUc} UC`,
              `Remaining UC: ${mergedMeta.remainingUc} UC`,
            ]
          : []),
        ...(input.externalApiRef ? [`Spark Job: ${input.externalApiRef}`] : []),
        'Action: Review in Admin Panel (Complete Manually or Refund).',
      ];
      await this.opsAlerts
        .sendAlert({
          dedupKey: `auto_api_admin_fallback:${updated.id}`,
          title: isPartial
            ? 'PUBG Auto-Redeem Partial Credit (Admin Action Required)'
            : 'PUBG Auto-Redeem Fallback (Admin Action Required)',
          detail: alertLines.join('\n'),
          severity: isPartial ? 'critical' : 'warning',
          cooldownSeconds: 300,
        })
        .catch(() => undefined);
    }

    return this.toDetailView(updated);
  }

  async markApiOrderFailed(orderId: string, reason: string, externalApiRef?: string): Promise<OrderDetailView> {
    const order = await this.orderModel.findById(orderId).exec();
    if (!order) throw new NotFoundException('Order not found');
    if (order.status === OrderStatus.FAILED_PENDING_REFUND) return this.toDetailView(order);
    if (order.status !== OrderStatus.PROCESSING_API) return this.toDetailView(order);
    const updated = await this.orderModel.findOneAndUpdate(
      { _id: order._id, status: OrderStatus.PROCESSING_API },
      {
        $set: { status: OrderStatus.FAILED_PENDING_REFUND, failureReason: reason, ...(externalApiRef ? { externalApiRef } : {}) },
        $push: { statusTimeline: { status: OrderStatus.FAILED_PENDING_REFUND, actor: 'system:auto_api', note: reason, at: new Date() } },
      },
      { new: true },
    ).exec();
    if (!updated) throw new ConflictException('Concurrent AUTO_API status update conflict');
    return this.toDetailView(updated);
  }

  async autoRefundApiOrder(orderId: string, reason: string): Promise<OrderDetailView> {
    const updated = await this.executeTransactionWithRetry(async (session) => {
      const order = await this.orderModel.findById(orderId).session(session).exec();
      if (!order) throw new NotFoundException('Order not found');
      if (order.status === OrderStatus.REFUNDED) return order;
      if (order.status !== OrderStatus.PROCESSING_API) throw new BadRequestException('AUTO_API order is no longer awaiting a provider result');
      const amount = fromDecimal128(order.totalAmount);
      await this.walletService.credit({
        userId: order.userId.toString(),
        type: WalletTxType.REFUND_CREDIT,
        amount,
        referenceType: WalletReferenceType.ORDER,
        referenceId: order.id,
        idempotencyKey: `ord_api_refund:${order.id}`,
        note: `AUTO_API rejection refund: ${reason}`,
      }, session);
      const result = await this.orderModel.findOneAndUpdate(
        { _id: order._id, status: OrderStatus.PROCESSING_API },
        {
          $set: { status: OrderStatus.REFUNDED, refundedAmount: order.totalAmount, refundedQuantity: order.quantity, failureReason: reason },
          $push: { statusTimeline: { status: OrderStatus.REFUNDED, actor: 'system:auto_api', note: reason, at: new Date() } },
        },
        { new: true, session },
      ).exec();
      if (!result) throw new ConflictException('Concurrent AUTO_API refund conflict');
      return result;
    });
    if (this.notificationsService) {
      const buyer = await this.userModel.findById(updated.userId).select('telegramId').lean().exec();
      if (buyer?.telegramId) {
        await this.enqueuePostCommitNotification(`api-refund:${updated.id}`, () => this.notificationsService!.enqueueCustomerMessage({
          chatId: buyer.telegramId,
          html: CUSTOMER_COPY.orderApiFailedRefunded({ orderCode: updated.orderCode, reason }),
          replaceMessageId: updated.customerMessageId ?? undefined,
          trackOrderCustomerMessage: true,
          jobId: `ord_api_refund_notice_${updated.id}`,
          metadata: { kind: 'ORDER_REFUNDED', orderId: updated.id, userId: updated.userId.toString() },
        }));
      }
    }
    return this.toDetailView(updated);
  }

  /** Transitions an eligible non-refunded order to REJECTED_NO_REFUND (FINANCE / MANAGER / SUPER_ADMIN only). */
  async rejectOrderNoRefund(
    orderId: string,
    dto: RejectOrderNoRefundDto,
    actor: AuditActorMeta,
  ): Promise<OrderDetailView> {
    if (!Types.ObjectId.isValid(orderId)) {
      throw new BadRequestException('Invalid order id');
    }
    const parsed = rejectOrderNoRefundSchema.safeParse(dto);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        errors: parsed.error.flatten(),
      });
    }
    const reason = parsed.data.reason;

    const staff = await this.staffService.findById(actor.staffId);
    if (!staff || !staff.isActive || !REJECT_NO_REFUND_ROLES.has(staff.role)) {
      throw new ForbiddenException(
        'Only SUPER_ADMIN, MANAGER, or FINANCE can reject an order without refund',
      );
    }

    const updatedOrder = await this.executeTransactionWithRetry(async (session) => {
      const order = await this.orderModel.findById(orderId).session(session).exec();
      if (!order) {
        throw new NotFoundException('Order not found');
      }
      if (NON_REJECTABLE_STATUSES.has(order.status)) {
        throw new BadRequestException(
          `Order in status ${order.status} cannot be rejected without refund`,
        );
      }

      const updated = await this.orderModel
        .findOneAndUpdate(
          {
            _id: order._id,
            status: order.status,
          },
          {
            $set: {
              status: OrderStatus.REJECTED_NO_REFUND,
              failureReason: reason,
            },
            $push: {
              statusTimeline: {
                status: OrderStatus.REJECTED_NO_REFUND,
                actor: `staff:${actor.staffId}`,
                note: reason,
                at: new Date(),
              },
            },
          },
          { new: true, session },
        )
        .exec();

      if (!updated) {
        throw new ConflictException('Concurrent order status update conflict');
      }

      await this.auditService.record(
        {
          ...actor,
          action: 'ORDER_REJECTED_NO_REFUND',
          module: 'orders',
          targetId: order._id.toString(),
          beforeSnapshot: {
            status: order.status,
            failureReason: order.failureReason ?? null,
          },
          afterSnapshot: {
            status: updated.status,
            failureReason: reason,
          },
        },
        session,
      );

      return updated;
    });

    if (this.notificationsService) {
      const notifications = this.notificationsService;
      const orderIdStr = updatedOrder._id.toString();
      await this.enqueuePostCommitNotification(`reject:${orderIdStr}`, async () => {
        const buyer = await this.userModel
          .findById(updatedOrder.userId)
          .select('telegramId')
          .lean()
          .exec();
        if (buyer?.telegramId) {
          await notifications.enqueueCustomerMessage({
            chatId: buyer.telegramId,
            html: CUSTOMER_COPY.orderRejectedNoRefund({
              orderCode: updatedOrder.orderCode,
              reason,
            }),
            replaceMessageId: updatedOrder.customerMessageId ?? undefined,
            trackOrderCustomerMessage: true,
            jobId: `ord_reject_${orderIdStr}`,
            metadata: {
              kind: 'ORDER_REJECTED_NO_REFUND',
              orderId: orderIdStr,
              userId: updatedOrder.userId.toString(),
            },
          });
        }
      });
    }

    await this.syncOrderGroupCard(
      updatedOrder._id.toString(),
      `Order rejected (no refund) — Reason: ${reason}`,
    );

    return this.toDetailView(updatedOrder);
  }

  /** Searches and paginates orders for the Admin console without exposing stock secrets. */
  async findAll(query: OrdersListQuery): Promise<OrdersPageResult> {
    const page = Math.max(1, Math.trunc(Number.isFinite(query.page) ? (query.page as number) : 1));
    const limit = Math.min(
      100,
      Math.max(1, Math.trunc(Number.isFinite(query.limit) ? (query.limit as number) : 25)),
    );

    const filter: FilterQuery<OrderDocument> = {};
    if (query.status) {
      filter.status = query.status;
    }
    if (query.fulfillmentMode) {
      filter.fulfillmentMode = query.fulfillmentMode;
    }
    if (query.userId?.trim()) {
      const uid = query.userId.trim();
      if (!Types.ObjectId.isValid(uid)) {
        throw new BadRequestException('Invalid userId filter');
      }
      filter.userId = new Types.ObjectId(uid);
    }
    if (query.assignedOrderBotId?.trim()) {
      const botId = query.assignedOrderBotId.trim();
      if (!Types.ObjectId.isValid(botId)) {
        throw new BadRequestException('Invalid assignedOrderBotId filter');
      }
      filter.assignedOrderBotId = new Types.ObjectId(botId);
    }

    const search = query.search?.trim();
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      const [matchingUsers, matchingProducts] = await Promise.all([
        this.userModel
          .find({
            $or: [
              { telegramId: regex },
              { username: regex },
              { firstName: regex },
              { lastName: regex },
            ],
          })
          .select('_id')
          .limit(200)
          .lean(),
        this.productModel.find({ name: regex }).select('_id').limit(200).lean(),
      ]);

      const orClauses: FilterQuery<OrderDocument>[] = [{ orderCode: regex }];
      if (matchingUsers.length > 0) {
        orClauses.push({ userId: { $in: matchingUsers.map((u) => u._id) } });
      }
      if (matchingProducts.length > 0) {
        orClauses.push({ productId: { $in: matchingProducts.map((p) => p._id) } });
      }
      if (Types.ObjectId.isValid(search)) {
        orClauses.push({ _id: new Types.ObjectId(search) });
      }
      filter.$or = orClauses;
    }

    const [docs, total] = await Promise.all([
      this.orderModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.orderModel.countDocuments(filter),
    ]);

    const maps = await this.loadRelatedMaps(docs);
    return {
      items: docs.map((doc) => this.toSummaryView(doc, maps)),
      total,
      page,
      limit,
    };
  }

  /** Generates an Order Details invoice screenshot PNG for a completed order. */
  async generateOrderInvoicePng(
    orderId: string,
    requesterUserId?: string,
  ): Promise<{ orderCode: string; buffer: Buffer; hasDeliveredItems: boolean }> {
    if (!Types.ObjectId.isValid(orderId)) {
      throw new BadRequestException('Invalid order id');
    }
    const order = await this.orderModel.findById(orderId).exec();
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    if (requesterUserId && order.userId.toString() !== requesterUserId) {
      throw new ForbiddenException('Order does not belong to this customer');
    }
    if (
      order.status !== OrderStatus.COMPLETED &&
      order.status !== OrderStatus.PARTIALLY_REFUNDED
    ) {
      throw new BadRequestException('Invoice screenshot is only available for completed orders');
    }

    const [product, pkg, user] = await Promise.all([
      this.productModel.findById(order.productId).select('name slug').lean().exec(),
      this.packageModel.findById(order.packageId).select('name').lean().exec(),
      this.userModel
        .findById(order.userId)
        .select('username firstName telegramId')
        .lean()
        .exec(),
    ]);

    if (!isInvoiceEligibleProduct(product?.slug)) {
      throw new BadRequestException(
        'Invoice screenshot is only available for PUBG Auto Top-Up, PUBG CN Web / Razer, PUBG Via Card, and PUBG Subscription orders',
      );
    }

    const completedEntry = [...(order.statusTimeline ?? [])]
      .reverse()
      .find((entry) => entry.status === OrderStatus.COMPLETED);

    const customerLabel = user?.username
      ? `@${user.username.replace(/^@/, '')}`
      : user?.firstName?.trim() || (user?.telegramId ? `TG ${user.telegramId}` : null);

    const buffer = renderOrderInvoicePng({
      productSlug: product?.slug ?? null,
      orderCode: order.orderCode,
      createdAt: order.createdAt,
      completedAt: completedEntry?.at ?? order.updatedAt ?? order.createdAt,
      status: order.status,
      productName: product?.name ?? 'Digital Product',
      packageName: pkg?.name ?? 'Package',
      quantity: order.quantity,
      totalAmount: fromDecimal128(order.totalAmount),
      customerLabel,
      customerInputsPlain: (order.customerInputsPlain ?? {}) as Record<string, string>,
      characName: order.fulfillmentMeta?.characName ?? null,
      midasbuyOrderNumber: order.fulfillmentMeta?.midasbuyOrderNumbers?.[0] ?? null,
    });

    return {
      orderCode: order.orderCode,
      buffer,
      hasDeliveredItems: Boolean(order.deliveryDataEncrypted),
    };
  }

  /** Generates and sends the invoice screenshot PNG to the customer via Telegram from Admin Panel. */
  async sendOrderInvoiceToCustomer(
    orderId: string,
    actor: AuditActorMeta,
  ): Promise<{ orderCode: string; sent: boolean }> {
    const { orderCode, buffer } = await this.generateOrderInvoicePng(orderId);
    const order = await this.orderModel.findById(orderId).select('userId').lean().exec();
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    const buyer = await this.userModel
      .findById(order.userId)
      .select('telegramId')
      .lean()
      .exec();
    if (!buyer?.telegramId) {
      throw new BadRequestException('Customer Telegram account is unavailable');
    }
    if (!this.notificationsService) {
      throw new ServiceUnavailableException('Notification service is unavailable');
    }

    await this.notificationsService.enqueueCustomerMessage({
      chatId: buyer.telegramId,
      action: 'sendPhoto',
      photoBase64: buffer.toString('base64'),
      photoFilename: `invoice-${orderCode}.png`,
      html: `<b>ORDER DETAILS</b>\nOrder: <code>${escapeHtml(orderCode)}</code>`,
      extra: {
        reply_markup: {
          inline_keyboard: [
            [
              { text: 'My Orders', callback_data: 'orders:1' },
              { text: 'Home', callback_data: 'nav:home' },
            ],
          ],
        },
      },
      jobId: `ord_invoice_${orderId}_${Date.now()}`,
      metadata: {
        kind: 'ORDER_INVOICE_SCREENSHOT',
        orderId,
        userId: order.userId.toString(),
      },
    });

    await this.auditService.record({
      ...actor,
      action: 'ORDER_INVOICE_SENT',
      module: 'orders',
      targetId: orderId,
      afterSnapshot: { orderCode, chatId: buyer.telegramId },
    });

    return { orderCode, sent: true };
  }

  /** Fetches full Admin detail view for an order, including timeline and masked stock item picker rows. */
  async findById(id: string): Promise<OrderDetailView> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid order id');
    }
    const doc = await this.orderModel.findById(id).exec();
    if (!doc) {
      throw new NotFoundException('Order not found');
    }
    return this.toDetailView(doc);
  }

  /** Lists paginated customer-facing order views including decrypted delivered items for My Orders. */
  async listByUser(
    userId: string,
    page = 1,
    limit = 25,
  ): Promise<{ items: CustomerOrderView[]; total: number; page: number; limit: number }> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid userId');
    }

    const normalizedPage = Math.max(1, Math.trunc(Number.isFinite(page) ? page : 1));
    const normalizedLimit = Math.min(
      100,
      Math.max(1, Math.trunc(Number.isFinite(limit) ? limit : 25)),
    );

    const filter: FilterQuery<OrderDocument> = { userId: new Types.ObjectId(userId) };
    const [docs, total] = await Promise.all([
      this.orderModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((normalizedPage - 1) * normalizedLimit)
        .limit(normalizedLimit)
        .exec(),
      this.orderModel.countDocuments(filter),
    ]);

    const maps = await this.loadRelatedMaps(docs);
    return {
      items: docs.map((doc) => {
        const prodMeta = maps.products.get(doc.productId.toString());
        return this.toCustomerOrderView(doc, {
          productName: prodMeta?.name ?? null,
          productSlug: prodMeta?.slug ?? null,
          packageName: maps.packages.get(doc.packageId.toString())?.name ?? null,
        });
      }),
      total,
      page: normalizedPage,
      limit: normalizedLimit,
    };
  }

  /** Lists paginated referred users for a referrer along with per-user completed orders and commission earned. */
  async listReferralsWithCommission(
    referrerUserId: string,
    page = 1,
    limit = 8,
  ): Promise<ReferredUsersPageResult> {
    if (!Types.ObjectId.isValid(referrerUserId)) {
      throw new BadRequestException('Invalid referrerUserId');
    }

    const normalizedPage = Math.max(1, Math.trunc(Number.isFinite(page) ? page : 1));
    const normalizedLimit = Math.min(
      50,
      Math.max(1, Math.trunc(Number.isFinite(limit) ? limit : 8)),
    );

    const referrerObjectId = new Types.ObjectId(referrerUserId);
    const [referrerDoc, referredUsers, total] = await Promise.all([
      this.userModel.findById(referrerObjectId).select('referralStats').lean().exec(),
      this.userModel
        .find({ referredBy: referrerObjectId })
        .select('telegramId username firstName referralQualifiedAt createdAt')
        .sort({ createdAt: -1, _id: -1 })
        .skip((normalizedPage - 1) * normalizedLimit)
        .limit(normalizedLimit)
        .lean()
        .exec(),
      this.userModel.countDocuments({ referredBy: referrerObjectId }),
    ]);

    const referredIds = referredUsers.map((u) => u._id);
    const statsByUserId = new Map<
      string,
      { completedOrders: number; commissionEarned: string; commissionPending: string }
    >();

    if (referredIds.length > 0) {
      const commissionOrders = await this.orderModel
        .find({
          userId: { $in: referredIds },
          status: { $in: [OrderStatus.COMPLETED, OrderStatus.PARTIALLY_REFUNDED] },
        })
        .select(
          'userId referralCommissionPaid referralCommissionStatus referralCommissionAmount referralCommissionClawedBack',
        )
        .lean()
        .exec();

      for (const ord of commissionOrders) {
        const uid = ord.userId.toString();
        const entry = statsByUserId.get(uid) ?? {
          completedOrders: 0,
          commissionEarned: '0.0000',
          commissionPending: '0.0000',
        };
        entry.completedOrders += 1;
        const amt = fromDecimal128(ord.referralCommissionAmount);
        if (compareUsdt(amt, '0.0000') > 0) {
          if (
            ord.referralCommissionStatus === ReferralCommissionStatus.PENDING &&
            !ord.referralCommissionPaid
          ) {
            entry.commissionPending = addUsdt(entry.commissionPending, amt);
          } else if (ord.referralCommissionPaid && !ord.referralCommissionClawedBack) {
            entry.commissionEarned = addUsdt(entry.commissionEarned, amt);
          }
        }
        statsByUserId.set(uid, entry);
      }
    }

    const totalCommissionEarned = referrerDoc?.referralStats?.totalEarned
      ? fromDecimal128(referrerDoc.referralStats.totalEarned)
      : '0.0000';
    const totalCommissionPending = referrerDoc?.referralStats?.pendingEarned
      ? fromDecimal128(referrerDoc.referralStats.pendingEarned)
      : '0.0000';

    return {
      items: referredUsers.map((u) => {
        const uid = u._id.toString();
        const stats = statsByUserId.get(uid) ?? {
          completedOrders: 0,
          commissionEarned: '0.0000',
          commissionPending: '0.0000',
        };
        return {
          userId: uid,
          username: u.username ?? null,
          firstName: u.firstName ?? null,
          telegramId: u.telegramId,
          isQualified: Boolean(u.referralQualifiedAt),
          completedOrders: stats.completedOrders,
          commissionEarned: stats.commissionEarned,
          commissionPending: stats.commissionPending,
          joinedAt: u.createdAt,
        };
      }),
      total,
      page: normalizedPage,
      limit: normalizedLimit,
      totalCommissionEarned,
      totalCommissionPending,
    };
  }
}
