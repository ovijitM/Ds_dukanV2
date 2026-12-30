import {
  addUsdt,
  CreateStaffDto,
  FulfillmentMode,
  OrderStatus,
  StaffRole,
  subUsdt,
  UpdateStaffDto,
} from '@dsdukan/shared';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import * as argon2 from 'argon2';
import { Connection, Model, Types } from 'mongoose';
import { fromDecimal128, toDecimal128 } from '../../common/db/decimal128.util';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import { StaffUser, StaffUserDocument } from './schemas/staff-user.schema';

export interface PublicStaff {
  id: string;
  email: string;
  name: string;
  role: StaffRole;
  telegramUserId: string | null;
  operatorAutoRefundCap: string | null;
  customPermissions: string[];
  isTotpEnabled: boolean;
  isActive: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface StaffOrderSummaryStats {
  totalProcessedOrders: number;
  completedOrders: number;
  inProgressOrders: number;
  refundedOrders: number;
  rejectedOrders: number;
  grossProcessedValueUsdt: string;
  netProcessedValueUsdt: string;
  refundedValueUsdt: string;
}

export interface StaffProcessedOrderView {
  id: string;
  orderCode: string;
  productName: string;
  packageName: string;
  customerDisplay: string;
  customerTelegramId: string | null;
  quantity: number;
  totalAmountUsdt: string;
  refundedAmountUsdt: string;
  netAmountUsdt: string;
  status: OrderStatus;
  fulfillmentMode: FulfillmentMode;
  claimedAt: string | null;
  processedAt: string;
  createdAt: string;
}

export interface StaffDetailQuery {
  status?: OrderStatus;
  search?: string;
  page?: number;
  limit?: number;
}

export interface StaffDetailView {
  staff: PublicStaff;
  stats: StaffOrderSummaryStats;
  orders: {
    items: StaffProcessedOrderView[];
    total: number;
    page: number;
    limit: number;
  };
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
export class StaffService {
  constructor(
    @InjectModel(StaffUser.name)
    private readonly staffModel: Model<StaffUserDocument>,
    @InjectConnection()
    private readonly connection: Connection,
    private readonly auditService: AuditService,
  ) {}

  /** Converts a StaffUser Mongoose document into a secret-free DTO safe for responses and audit snapshots. */
  toPublicStaff(doc: StaffUserDocument): PublicStaff {
    return {
      id: doc._id.toString(),
      email: doc.email,
      name: doc.name,
      role: doc.role,
      telegramUserId: doc.telegramUserId ?? null,
      operatorAutoRefundCap:
        doc.operatorAutoRefundCap === null || doc.operatorAutoRefundCap === undefined
          ? null
          : fromDecimal128(doc.operatorAutoRefundCap),
      customPermissions: [...(doc.customPermissions ?? [])],
      isTotpEnabled: doc.isTotpEnabled,
      isActive: doc.isActive,
      lastLoginAt: doc.lastLoginAt ?? null,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  async countAll(): Promise<number> {
    return this.staffModel.countDocuments();
  }

  async findAll(): Promise<PublicStaff[]> {
    const docs = await this.staffModel.find().sort({ createdAt: -1 }).exec();
    return docs.map((d) => this.toPublicStaff(d));
  }

  async findById(id: string): Promise<StaffUserDocument | null> {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }
    return this.staffModel.findById(id).exec();
  }

  async findByEmail(email: string): Promise<StaffUserDocument | null> {
    return this.staffModel.findOne({ email: email.trim().toLowerCase() }).exec();
  }

  async findActiveByTelegramUserId(telegramUserId: string): Promise<PublicStaff | null> {
    const normalizedId = telegramUserId.trim();
    if (!normalizedId) return null;

    const staff = await this.staffModel
      .findOne({ telegramUserId: normalizedId, isActive: true })
      .exec();
    return staff ? this.toPublicStaff(staff) : null;
  }

  async findActiveByIds(ids: string[]): Promise<PublicStaff[]> {
    const validIds = ids.filter((id) => Types.ObjectId.isValid(id));
    if (validIds.length === 0) return [];

    const staff = await this.staffModel
      .find({ _id: { $in: validIds.map((id) => new Types.ObjectId(id)) }, isActive: true })
      .sort({ createdAt: -1 })
      .exec();
    return staff.map((doc) => this.toPublicStaff(doc));
  }

  /** Creates a new staff user with Argon2id password hash and immutable audit log entry. */
  async create(dto: CreateStaffDto, actor: AuditActorMeta): Promise<PublicStaff> {
    const passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });
    const normalizedTgId = dto.telegramUserId?.trim() || undefined;

    try {
      const created = await this.staffModel.create({
        email: dto.email.trim().toLowerCase(),
        name: dto.name.trim(),
        passwordHash,
        role: dto.role,
        ...(normalizedTgId ? { telegramUserId: normalizedTgId } : {}),
        operatorAutoRefundCap:
          dto.operatorAutoRefundCap !== undefined && dto.operatorAutoRefundCap !== null
            ? toDecimal128(dto.operatorAutoRefundCap)
            : null,
        customPermissions: dto.customPermissions ?? [],
        isActive: dto.isActive ?? true,
      });

      const snapshot = this.toPublicStaff(created);
      await this.auditService.record({
        ...actor,
        action: 'STAFF_CREATED',
        module: 'staff',
        targetId: snapshot.id,
        afterSnapshot: snapshot,
      });

      return snapshot;
    } catch (err: unknown) {
      if (isDuplicateKeyError(err)) {
        throw new ConflictException('Email or Telegram User ID already exists');
      }
      throw err;
    }
  }

  /** Updates staff attributes, handles sparse telegramUserId clearing, and records before/after audit diffs. */
  async update(id: string, dto: UpdateStaffDto, actor: AuditActorMeta): Promise<PublicStaff> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid staff id');
    }

    const existing = await this.staffModel.findById(id).exec();
    if (!existing) {
      throw new NotFoundException('Staff user not found');
    }

    const beforeSnapshot = this.toPublicStaff(existing);
    const setPayload: Record<string, unknown> = {};
    const unsetPayload: Record<string, 1> = {};

    if (dto.name !== undefined) setPayload.name = dto.name.trim();
    if (dto.role !== undefined) setPayload.role = dto.role;
    if (dto.customPermissions !== undefined) setPayload.customPermissions = dto.customPermissions;
    if (dto.isActive !== undefined) setPayload.isActive = dto.isActive;
    if (dto.password !== undefined) {
      setPayload.passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });
    }
    if (dto.operatorAutoRefundCap !== undefined) {
      setPayload.operatorAutoRefundCap =
        dto.operatorAutoRefundCap === null ? null : toDecimal128(dto.operatorAutoRefundCap);
    }
    if (dto.telegramUserId !== undefined) {
      const normalized = dto.telegramUserId?.trim();
      if (normalized) {
        setPayload.telegramUserId = normalized;
      } else {
        unsetPayload.telegramUserId = 1;
      }
    }

    const updateDoc: Record<string, unknown> = {};
    if (Object.keys(setPayload).length > 0) updateDoc.$set = setPayload;
    if (Object.keys(unsetPayload).length > 0) updateDoc.$unset = unsetPayload;

    try {
      const updated =
        Object.keys(updateDoc).length > 0
          ? await this.staffModel.findByIdAndUpdate(id, updateDoc, { new: true }).exec()
          : existing;
      if (!updated) {
        throw new NotFoundException('Staff user not found');
      }

      const afterSnapshot = this.toPublicStaff(updated);
      await this.auditService.record({
        ...actor,
        action: 'STAFF_UPDATED',
        module: 'staff',
        targetId: afterSnapshot.id,
        beforeSnapshot,
        afterSnapshot,
      });

      return afterSnapshot;
    } catch (err: unknown) {
      if (isDuplicateKeyError(err)) {
        throw new ConflictException('Telegram User ID already exists');
      }
      throw err;
    }
  }

  /** Saves encrypted TOTP secret and toggles 2FA flag. */
  async setTotpSecret(
    id: string,
    totpSecretEncrypted: string | null,
    isTotpEnabled: boolean,
  ): Promise<void> {
    await this.staffModel
      .findByIdAndUpdate(id, { $set: { totpSecretEncrypted, isTotpEnabled } })
      .exec();
  }

  async touchLastLogin(id: string): Promise<void> {
    await this.staffModel.findByIdAndUpdate(id, { $set: { lastLoginAt: new Date() } }).exec();
  }

  /** Clears a staff user's TOTP secret and records an immutable audit event. */
  async resetTotp(id: string, actor: AuditActorMeta): Promise<PublicStaff> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid staff id');
    }

    const existing = await this.staffModel.findById(id).exec();
    if (!existing) {
      throw new NotFoundException('Staff user not found');
    }

    const beforeSnapshot = this.toPublicStaff(existing);
    const updated = await this.staffModel
      .findByIdAndUpdate(
        id,
        { $set: { totpSecretEncrypted: null, isTotpEnabled: false } },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new NotFoundException('Staff user not found');
    }

    const afterSnapshot = this.toPublicStaff(updated);
    await this.auditService.record({
      ...actor,
      action: 'STAFF_TOTP_RESET',
      module: 'staff',
      targetId: afterSnapshot.id,
      beforeSnapshot,
      afterSnapshot,
    });

    return afterSnapshot;
  }

  /** Fetches a staff member's profile, total processed order value/stats, and paginated processed orders. */
  async getStaffDetails(id: string, query: StaffDetailQuery = {}): Promise<StaffDetailView> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid staff id');
    }

    const doc = await this.staffModel.findById(id).exec();
    if (!doc) {
      throw new NotFoundException('Staff user not found');
    }

    const staff = this.toPublicStaff(doc);
    const page = Math.max(1, Math.trunc(Number.isFinite(query.page) ? (query.page as number) : 1));
    const limit = Math.min(
      100,
      Math.max(1, Math.trunc(Number.isFinite(query.limit) ? (query.limit as number) : 15)),
    );

    const staffActor = `staff:${staff.id}`;
    const terminalStatuses: OrderStatus[] = [
      OrderStatus.COMPLETED,
      OrderStatus.PARTIALLY_REFUNDED,
      OrderStatus.REFUNDED,
      OrderStatus.REJECTED_NO_REFUND,
    ];
    const revenueStatuses = new Set<OrderStatus>([
      OrderStatus.COMPLETED,
      OrderStatus.PARTIALLY_REFUNDED,
      OrderStatus.REFUNDED,
    ]);

    const attributionOr: Record<string, unknown>[] = [
      { claimedByStaffId: staff.id },
      {
        statusTimeline: {
          $elemMatch: {
            actor: staffActor,
            status: { $in: terminalStatuses },
          },
        },
      },
    ];
    if (staff.telegramUserId) {
      attributionOr.push({ claimedByOperatorTelegramId: staff.telegramUserId });
    }

    const baseFilter: Record<string, unknown> = { $or: attributionOr };
    const listAndClauses: Record<string, unknown>[] = [baseFilter];
    if (query.status) {
      listAndClauses.push({ status: query.status });
    }
    const search = query.search?.trim();
    if (search) {
      listAndClauses.push({ orderCode: new RegExp(escapeRegex(search), 'i') });
    }
    const listFilter = listAndClauses.length === 1 ? baseFilter : { $and: listAndClauses };

    type RawOrderDoc = {
      _id: Types.ObjectId;
      orderCode: string;
      userId?: Types.ObjectId;
      productId?: Types.ObjectId;
      packageId?: Types.ObjectId;
      quantity?: number;
      totalAmount?: unknown;
      refundedAmount?: unknown;
      status: OrderStatus;
      fulfillmentMode: FulfillmentMode;
      claimedAt?: Date | null;
      statusTimeline?: Array<{ status?: OrderStatus; actor?: string; at?: Date }>;
      createdAt?: Date;
      updatedAt?: Date;
    };

    const ordersCol = this.connection.collection<RawOrderDoc>('orders');

    const [allAttributedOrders, pageOrders, totalFiltered] = await Promise.all([
      ordersCol
        .find(baseFilter, {
          projection: {
            status: 1,
            totalAmount: 1,
            refundedAmount: 1,
          },
        })
        .toArray(),
      ordersCol
        .find(listFilter, {
          projection: {
            orderCode: 1,
            userId: 1,
            productId: 1,
            packageId: 1,
            quantity: 1,
            totalAmount: 1,
            refundedAmount: 1,
            status: 1,
            fulfillmentMode: 1,
            claimedAt: 1,
            statusTimeline: 1,
            createdAt: 1,
            updatedAt: 1,
          },
        })
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      ordersCol.countDocuments(listFilter),
    ]);

    let completedOrders = 0;
    let inProgressOrders = 0;
    let refundedOrders = 0;
    let rejectedOrders = 0;
    let grossProcessedValueUsdt = '0.0000';
    let refundedValueUsdt = '0.0000';

    for (const ord of allAttributedOrders) {
      const totalStr = fromDecimal128(ord.totalAmount as never);
      const refundedStr = fromDecimal128(ord.refundedAmount as never);

      if (ord.status === OrderStatus.COMPLETED || ord.status === OrderStatus.PARTIALLY_REFUNDED) {
        completedOrders += 1;
      } else if (ord.status === OrderStatus.IN_PROGRESS_MANUAL) {
        inProgressOrders += 1;
      } else if (ord.status === OrderStatus.REFUNDED) {
        refundedOrders += 1;
      } else if (ord.status === OrderStatus.REJECTED_NO_REFUND) {
        rejectedOrders += 1;
      }

      if (revenueStatuses.has(ord.status)) {
        grossProcessedValueUsdt = addUsdt(grossProcessedValueUsdt, totalStr);
        refundedValueUsdt = addUsdt(refundedValueUsdt, refundedStr);
      }
    }

    const netProcessedValueUsdt = subUsdt(grossProcessedValueUsdt, refundedValueUsdt);

    const userIds = Array.from(
      new Set(pageOrders.filter((o) => o.userId).map((o) => o.userId!.toString())),
    ).map((oid) => new Types.ObjectId(oid));
    const productIds = Array.from(
      new Set(pageOrders.filter((o) => o.productId).map((o) => o.productId!.toString())),
    ).map((oid) => new Types.ObjectId(oid));
    const packageIds = Array.from(
      new Set(pageOrders.filter((o) => o.packageId).map((o) => o.packageId!.toString())),
    ).map((oid) => new Types.ObjectId(oid));

    const [users, products, packages] = await Promise.all([
      userIds.length > 0
        ? this.connection
            .collection<{
              _id: Types.ObjectId;
              telegramId?: string;
              username?: string | null;
              firstName?: string | null;
              lastName?: string | null;
            }>('users')
            .find(
              { _id: { $in: userIds } },
              { projection: { telegramId: 1, username: 1, firstName: 1, lastName: 1 } },
            )
            .toArray()
        : Promise.resolve([]),
      productIds.length > 0
        ? this.connection
            .collection<{ _id: Types.ObjectId; name?: string }>('products')
            .find({ _id: { $in: productIds } }, { projection: { name: 1 } })
            .toArray()
        : Promise.resolve([]),
      packageIds.length > 0
        ? this.connection
            .collection<{ _id: Types.ObjectId; name?: string }>('packages')
            .find({ _id: { $in: packageIds } }, { projection: { name: 1 } })
            .toArray()
        : Promise.resolve([]),
    ]);

    const userMap = new Map(users.map((u) => [u._id.toString(), u]));
    const productMap = new Map(products.map((p) => [p._id.toString(), p.name ?? 'Unknown Product']));
    const packageMap = new Map(packages.map((p) => [p._id.toString(), p.name ?? 'Unknown Package']));

    const items: StaffProcessedOrderView[] = pageOrders.map((ord) => {
      const user = ord.userId ? userMap.get(ord.userId.toString()) : undefined;
      const fullName = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
      const customerDisplay = fullName
        ? fullName
        : user?.username
          ? `@${user.username}`
          : user?.telegramId
            ? `TG ${user.telegramId}`
            : 'Unknown';

      const totalAmountUsdt = fromDecimal128(ord.totalAmount as never);
      const refundedAmountUsdt = fromDecimal128(ord.refundedAmount as never);
      const netAmountUsdt = subUsdt(totalAmountUsdt, refundedAmountUsdt);

      const staffTimelineEntries = (ord.statusTimeline ?? []).filter(
        (entry) => entry.actor === staffActor && entry.at,
      );
      const latestStaffActionAt =
        staffTimelineEntries.length > 0
          ? staffTimelineEntries[staffTimelineEntries.length - 1]!.at!
          : (ord.updatedAt ?? ord.createdAt ?? new Date());

      return {
        id: ord._id.toString(),
        orderCode: ord.orderCode,
        productName: ord.productId
          ? (productMap.get(ord.productId.toString()) ?? 'Unknown Product')
          : 'Unknown Product',
        packageName: ord.packageId
          ? (packageMap.get(ord.packageId.toString()) ?? 'Unknown Package')
          : 'Unknown Package',
        customerDisplay,
        customerTelegramId: user?.telegramId ?? null,
        quantity: ord.quantity ?? 1,
        totalAmountUsdt,
        refundedAmountUsdt,
        netAmountUsdt,
        status: ord.status,
        fulfillmentMode: ord.fulfillmentMode,
        claimedAt: ord.claimedAt ? new Date(ord.claimedAt).toISOString() : null,
        processedAt: new Date(latestStaffActionAt).toISOString(),
        createdAt: new Date(ord.createdAt ?? latestStaffActionAt).toISOString(),
      };
    });

    return {
      staff,
      stats: {
        totalProcessedOrders: allAttributedOrders.length,
        completedOrders,
        inProgressOrders,
        refundedOrders,
        rejectedOrders,
        grossProcessedValueUsdt,
        netProcessedValueUsdt,
        refundedValueUsdt,
      },
      orders: {
        items,
        total: totalFiltered,
        page,
        limit,
      },
    };
  }
}
