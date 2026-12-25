import { createHash } from 'node:crypto';
import {
  BulkUploadStockDto,
  FulfillmentMode,
  StockItemStatus,
  UpdateStockStatusDto,
  maskLoadedAccountPayload,
  parseLoadedAccountLine,
  parseLoadedAccountPayload,
  resolveLoadedAccountKind,
  serializeLoadedAccountPayload,
} from '@dsdukan/shared';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, FilterQuery, Model, Types } from 'mongoose';
import { AesGcmService } from '../../common/crypto/aes-gcm.service';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import { PackagesService } from '../catalog/packages.service';
import { PackageDocument } from '../catalog/schemas/package.schema';
import { Product, ProductDocument } from '../catalog/schemas/product.schema';
import { StockItem, StockItemDocument } from './schemas/stock-item.schema';

export interface StockItemView {
  id: string;
  productId: string;
  packageId: string;
  maskedPreview: string;
  status: StockItemStatus;
  orderId: string | null;
  orderCode?: string;
  uploadedByStaffId: string;
  assignedAt: Date | null;
  createdAt: Date;
}

export interface StockItemPageResult {
  items: StockItemView[];
  total: number;
  page: number;
  limit: number;
}

export interface StockListQuery {
  productId?: string;
  packageId?: string;
  status?: StockItemStatus;
  orderId?: string;
  page?: number;
  limit?: number;
}

export interface BulkPreviewResult {
  totalLines: number;
  uniqueValidCount: number;
  duplicateInBatchCount: number;
  alreadyInVaultCount: number;
  duplicatesSample: string[];
}

export interface BulkUploadResult {
  insertedCount: number;
  skippedDuplicatesCount: number;
  stockCountCached: number;
}

interface PreparedBatchEntry {
  normalized: string;
  hash: string;
  masked: string;
}

interface PreparedBulkBatch {
  pkg: PackageDocument;
  totalLines: number;
  duplicateInBatchCount: number;
  alreadyInVaultCount: number;
  uniqueValidCount: number;
  newEntries: PreparedBatchEntry[];
  duplicatesSample: string[];
}

const MAX_DUPLICATES_SAMPLE = 10;

function extractDuplicateInsertCount(err: unknown): number | null {
  if (typeof err !== 'object' || err === null) {
    return null;
  }
  const maybeBulkErr = err as {
    code?: number;
    writeErrors?: Array<{ code?: number }>;
    insertedDocs?: unknown[];
    result?: { insertedCount?: number };
  };

  const isSingleDup = maybeBulkErr.code === 11000 && !maybeBulkErr.writeErrors;
  const isAllBulkDup =
    Array.isArray(maybeBulkErr.writeErrors) &&
    maybeBulkErr.writeErrors.length > 0 &&
    maybeBulkErr.writeErrors.every((we) => we.code === 11000);

  if (!isSingleDup && !isAllBulkDup) {
    return null;
  }

  if (Array.isArray(maybeBulkErr.insertedDocs)) {
    return maybeBulkErr.insertedDocs.length;
  }
  if (typeof maybeBulkErr.result?.insertedCount === 'number') {
    return maybeBulkErr.result.insertedCount;
  }
  return 0;
}

@Injectable()
export class StockService {
  constructor(
    @InjectModel(StockItem.name) private readonly stockItemModel: Model<StockItemDocument>,
    @InjectModel(Product.name) private readonly productModel: Model<ProductDocument>,
    private readonly packagesService: PackagesService,
    private readonly aesGcmService: AesGcmService,
    private readonly auditService: AuditService,
  ) {}

  /** Normalizes a raw stock line by trimming outer whitespace without altering case. */
  normalizePayload(raw: string): string {
    return raw.trim();
  }

  /** Computes the deterministic SHA-256 hex digest of a normalized stock payload. */
  hashPayload(normalized: string): string {
    return createHash('sha256').update(normalized, 'utf8').digest('hex');
  }

  /** Produces a non-reversible masked preview suitable for list tables and logs. */
  maskPayload(normalized: string): string {
    const loadedAccount = parseLoadedAccountPayload(normalized);
    if (loadedAccount) {
      return maskLoadedAccountPayload(loadedAccount);
    }
    if (normalized.length <= 4) {
      return '****';
    }
    if (normalized.length <= 8) {
      return `${normalized.slice(0, 1)}***${normalized.slice(-2)}`;
    }
    return `${normalized.slice(0, 3)}***${normalized.slice(-3)}`;
  }

  private toView(doc: StockItemDocument | (StockItem & { _id: Types.ObjectId })): StockItemView {
    return {
      id: doc._id.toString(),
      productId: doc.productId.toString(),
      packageId: doc.packageId.toString(),
      maskedPreview: doc.maskedPreview,
      status: doc.status,
      orderId: doc.orderId ? doc.orderId.toString() : null,
      uploadedByStaffId: doc.uploadedByStaffId,
      assignedAt: doc.assignedAt ?? null,
      createdAt: doc.createdAt,
    };
  }

  private async prepareBulkBatch(dto: BulkUploadStockDto): Promise<PreparedBulkBatch> {
    const pkg = await this.packagesService.findDocById(dto.packageId);
    if (!pkg) {
      throw new NotFoundException('Package not found');
    }

    const product = await this.productModel.findById(pkg.productId).exec();
    if (!product) {
      throw new NotFoundException('Parent product not found');
    }
    if (product.fulfillmentMode !== FulfillmentMode.AUTO_STOCK) {
      throw new BadRequestException(
        'Stock can only be uploaded to packages with AUTO_STOCK fulfillmentMode',
      );
    }

    const rawLines: string[] = [];
    if (typeof dto.rawText === 'string') {
      rawLines.push(...dto.rawText.split(/\r?\n/));
    }
    if (Array.isArray(dto.items)) {
      rawLines.push(...dto.items);
    }

    const rawNonEmpty = rawLines
      .map((line) => this.normalizePayload(line))
      .filter((line) => line.length > 0);

    if (rawNonEmpty.length === 0) {
      throw new BadRequestException('At least one non-empty stock line or item is required');
    }

    const loadedKind = resolveLoadedAccountKind({
      productType: product.productType,
      slug: product.slug,
      name: product.name,
    });

    const normalizedLines: string[] = [];
    for (let i = 0; i < rawNonEmpty.length; i += 1) {
      const line = rawNonEmpty[i]!;
      if (loadedKind) {
        const parsed = parseLoadedAccountLine(loadedKind, line);
        if (!parsed.ok) {
          throw new BadRequestException(`Line ${i + 1}: ${parsed.error}`);
        }
        normalizedLines.push(serializeLoadedAccountPayload(parsed.payload));
      } else {
        normalizedLines.push(line);
      }
    }

    const seenInBatch = new Map<string, PreparedBatchEntry>();
    const duplicatesSample: string[] = [];
    let duplicateInBatchCount = 0;

    for (const normalized of normalizedLines) {
      const hash = this.hashPayload(normalized);
      const masked = this.maskPayload(normalized);
      if (seenInBatch.has(hash)) {
        duplicateInBatchCount += 1;
        if (duplicatesSample.length < MAX_DUPLICATES_SAMPLE) {
          duplicatesSample.push(masked);
        }
        continue;
      }
      seenInBatch.set(hash, { normalized, hash, masked });
    }

    const uniqueHashes = Array.from(seenInBatch.keys());
    const existingDocs = await this.stockItemModel
      .find({ payloadHash: { $in: uniqueHashes } })
      .select('payloadHash')
      .lean();
    const existingHashes = new Set(existingDocs.map((d) => d.payloadHash));

    let alreadyInVaultCount = 0;
    const newEntries: PreparedBatchEntry[] = [];
    for (const entry of seenInBatch.values()) {
      if (existingHashes.has(entry.hash)) {
        alreadyInVaultCount += 1;
        if (duplicatesSample.length < MAX_DUPLICATES_SAMPLE) {
          duplicatesSample.push(entry.masked);
        }
      } else {
        newEntries.push(entry);
      }
    }

    return {
      pkg,
      totalLines: normalizedLines.length,
      duplicateInBatchCount,
      alreadyInVaultCount,
      uniqueValidCount: newEntries.length,
      newEntries,
      duplicatesSample,
    };
  }

  /** Dry-run validation and deduplication preview for a bulk stock upload. */
  async previewBulkUpload(dto: BulkUploadStockDto): Promise<BulkPreviewResult> {
    const batch = await this.prepareBulkBatch(dto);
    return {
      totalLines: batch.totalLines,
      uniqueValidCount: batch.uniqueValidCount,
      duplicateInBatchCount: batch.duplicateInBatchCount,
      alreadyInVaultCount: batch.alreadyInVaultCount,
      duplicatesSample: batch.duplicatesSample,
    };
  }

  /** Encrypts, deduplicates, and inserts stock items, then syncs cached package stock count. */
  async bulkUpload(dto: BulkUploadStockDto, actor: AuditActorMeta): Promise<BulkUploadResult> {
    const batch = await this.prepareBulkBatch(dto);

    let insertedCount = 0;
    if (batch.newEntries.length > 0) {
      // Omit orderId and assignedAt on unassigned creation so { orderId: 1 } sparse index stays sparse.
      const docs = batch.newEntries.map((entry) => ({
        productId: batch.pkg.productId,
        packageId: batch.pkg._id,
        payloadEncrypted: this.aesGcmService.encrypt(entry.normalized),
        payloadHash: entry.hash,
        maskedPreview: entry.masked,
        status: StockItemStatus.AVAILABLE,
        uploadedByStaffId: actor.staffId,
      }));

      try {
        const created = await this.stockItemModel.insertMany(docs, { ordered: false });
        insertedCount = created.length;
      } catch (err) {
        const partialCount = extractDuplicateInsertCount(err);
        if (partialCount === null) {
          throw err;
        }
        insertedCount = partialCount;
      }
    }

    const skippedDuplicatesCount = batch.totalLines - insertedCount;
    const stockCountCached = await this.syncPackageStockCount(batch.pkg._id.toString());

    await this.auditService.record({
      ...actor,
      action: 'STOCK_BULK_UPLOADED',
      module: 'stock',
      targetId: batch.pkg._id.toString(),
      afterSnapshot: {
        packageId: batch.pkg._id.toString(),
        productId: batch.pkg.productId.toString(),
        totalLines: batch.totalLines,
        insertedCount,
        skippedDuplicatesCount,
        stockCountCached,
      },
    });

    return {
      insertedCount,
      skippedDuplicatesCount,
      stockCountCached,
    };
  }

  /** Lists stock items with masked previews only (never returns encrypted payload or plaintext). */
  async listItems(query: StockListQuery): Promise<StockItemPageResult> {
    const page = Math.max(1, Math.trunc(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Math.trunc(query.limit ?? 25)));

    const filter: FilterQuery<StockItemDocument> = {};
    if (query.productId?.trim()) {
      const productId = query.productId.trim();
      if (!Types.ObjectId.isValid(productId)) {
        throw new BadRequestException('Invalid productId filter');
      }
      filter.productId = new Types.ObjectId(productId);
    }
    if (query.packageId?.trim()) {
      const packageId = query.packageId.trim();
      if (!Types.ObjectId.isValid(packageId)) {
        throw new BadRequestException('Invalid packageId filter');
      }
      filter.packageId = new Types.ObjectId(packageId);
    }
    if (query.orderId?.trim()) {
      const orderId = query.orderId.trim();
      if (!Types.ObjectId.isValid(orderId)) {
        throw new BadRequestException('Invalid orderId filter');
      }
      filter.orderId = new Types.ObjectId(orderId);
    }
    if (query.status) {
      filter.status = query.status;
    }

    const [docs, total] = await Promise.all([
      this.stockItemModel
        .find(filter)
        .select('-payloadEncrypted -payloadHash')
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      this.stockItemModel.countDocuments(filter),
    ]);

    return {
      items: docs.map((doc) => this.toView(doc as StockItem & { _id: Types.ObjectId })),
      total,
      page,
      limit,
    };
  }

  /** Decrypts and returns a single stock item secret while recording an immutable audit entry. */
  async revealSecret(
    stockItemId: string,
    actor: AuditActorMeta,
  ): Promise<{ id: string; plaintext: string }> {
    if (!Types.ObjectId.isValid(stockItemId)) {
      throw new BadRequestException('Invalid stock item id');
    }

    const doc = await this.stockItemModel.findById(stockItemId).exec();
    if (!doc) {
      throw new NotFoundException('Stock item not found');
    }

    const plaintext = this.aesGcmService.decrypt(doc.payloadEncrypted);

    await this.auditService.record({
      ...actor,
      action: 'STOCK_SECRET_REVEALED',
      module: 'stock',
      targetId: doc._id.toString(),
      afterSnapshot: {
        packageId: doc.packageId.toString(),
        productId: doc.productId.toString(),
        status: doc.status,
        maskedPreview: doc.maskedPreview,
      },
    });

    return {
      id: doc._id.toString(),
      plaintext,
    };
  }

  /** Toggles an unassigned stock item between AVAILABLE and INVALID and syncs package stock count. */
  async updateStatus(
    stockItemId: string,
    dto: UpdateStockStatusDto,
    actor: AuditActorMeta,
  ): Promise<StockItemView> {
    if (!Types.ObjectId.isValid(stockItemId)) {
      throw new BadRequestException('Invalid stock item id');
    }

    const existing = await this.stockItemModel.findById(stockItemId).exec();
    if (!existing) {
      throw new NotFoundException('Stock item not found');
    }
    if (existing.status === StockItemStatus.SOLD || existing.status === StockItemStatus.RESERVED) {
      throw new BadRequestException(`Cannot change status of ${existing.status} stock item`);
    }

    const beforeView = this.toView(existing);
    const updated = await this.stockItemModel
      .findOneAndUpdate(
        {
          _id: existing._id,
          status: { $in: [StockItemStatus.AVAILABLE, StockItemStatus.INVALID] },
        },
        { $set: { status: dto.status } },
        { new: true },
      )
      .exec();

    if (!updated) {
      throw new BadRequestException('Stock item status can no longer be changed');
    }

    await this.syncPackageStockCount(updated.packageId.toString());
    const afterView = this.toView(updated);

    await this.auditService.record({
      ...actor,
      action: 'STOCK_STATUS_UPDATED',
      module: 'stock',
      targetId: updated._id.toString(),
      beforeSnapshot: beforeView,
      afterSnapshot: dto.reason ? { ...afterView, reason: dto.reason } : afterView,
    });

    return afterView;
  }

  /** Atomically claims `quantity` AVAILABLE items FIFO within a MongoDB transaction session. */
  async claimAvailableForOrder(
    input: { packageId: string; quantity: number; orderId: Types.ObjectId },
    session: ClientSession,
  ): Promise<Array<{ id: string; plaintext: string }>> {
    if (!Types.ObjectId.isValid(input.packageId)) {
      throw new BadRequestException('Invalid packageId');
    }
    if (!Number.isInteger(input.quantity) || input.quantity < 1) {
      throw new BadRequestException('quantity must be a positive integer');
    }

    const packageObjectId = new Types.ObjectId(input.packageId);
    const claimedItems: Array<{ id: string; plaintext: string }> = [];

    for (let i = 0; i < input.quantity; i += 1) {
      const claimed = await this.stockItemModel
        .findOneAndUpdate(
          { packageId: packageObjectId, status: StockItemStatus.AVAILABLE },
          {
            $set: {
              status: StockItemStatus.SOLD,
              orderId: input.orderId,
              assignedAt: new Date(),
            },
          },
          { sort: { createdAt: 1, _id: 1 }, new: true, session },
        )
        .exec();

      if (!claimed) {
        throw new ConflictException({
          code: 'INSUFFICIENT_STOCK',
          message: `Insufficient stock available for package ${input.packageId}`,
        });
      }

      claimedItems.push({
        id: claimed._id.toString(),
        plaintext: this.aesGcmService.decrypt(claimed.payloadEncrypted),
      });
    }

    await this.syncPackageStockCount(input.packageId, session);
    return claimedItems;
  }

  /** Transitions SOLD items of a refunded order back to AVAILABLE (restocked) or INVALID. */
  async handleRefundedStockItems(
    input: { orderId: Types.ObjectId; stockItemIds?: string[]; restockItems: boolean },
    session: ClientSession,
  ): Promise<{ affectedIds: string[]; refundedQuantity: number; affectedPackageId: string }> {
    let docs: StockItemDocument[];

    if (input.stockItemIds !== undefined) {
      if (input.stockItemIds.length === 0) {
        throw new BadRequestException('stockItemIds must not be empty when provided');
      }
      for (const id of input.stockItemIds) {
        if (!Types.ObjectId.isValid(id)) {
          throw new BadRequestException('Invalid stockItemId');
        }
      }
      const uniqueIds = Array.from(new Set(input.stockItemIds));
      if (uniqueIds.length !== input.stockItemIds.length) {
        throw new BadRequestException('Duplicate stockItemIds provided');
      }

      docs = await this.stockItemModel
        .find({
          _id: { $in: uniqueIds.map((id) => new Types.ObjectId(id)) },
          orderId: input.orderId,
          status: StockItemStatus.SOLD,
        })
        .session(session)
        .exec();

      if (docs.length !== uniqueIds.length) {
        throw new BadRequestException(
          'One or more stockItemIds do not belong to this order or are not in SOLD status',
        );
      }
    } else {
      docs = await this.stockItemModel
        .find({
          orderId: input.orderId,
          status: StockItemStatus.SOLD,
        })
        .session(session)
        .exec();
    }

    if (docs.length === 0) {
      return { affectedIds: [], refundedQuantity: 0, affectedPackageId: '' };
    }

    const updateOp = input.restockItems
      ? {
          $set: { status: StockItemStatus.AVAILABLE },
          $unset: { orderId: 1, assignedAt: 1 },
        }
      : {
          $set: { status: StockItemStatus.INVALID },
        };

    await this.stockItemModel
      .updateMany(
        {
          _id: { $in: docs.map((d) => d._id) },
          orderId: input.orderId,
          status: StockItemStatus.SOLD,
        },
        updateOp,
        { session },
      )
      .exec();

    const distinctPackageIds = Array.from(new Set(docs.map((d) => d.packageId.toString())));
    for (const pkgId of distinctPackageIds) {
      await this.syncPackageStockCount(pkgId, session);
    }

    return {
      affectedIds: docs.map((d) => d._id.toString()),
      refundedQuantity: docs.length,
      affectedPackageId: distinctPackageIds[0]!,
    };
  }

  /** Recomputes AVAILABLE stock count from the vault and persists it on the Package document. */
  async syncPackageStockCount(packageId: string, session?: ClientSession): Promise<number> {
    if (!Types.ObjectId.isValid(packageId)) {
      throw new BadRequestException('Invalid packageId');
    }
    const countQuery = this.stockItemModel.countDocuments({
      packageId: new Types.ObjectId(packageId),
      status: StockItemStatus.AVAILABLE,
    });
    if (session) {
      countQuery.session(session);
    }
    const availableCount = await countQuery.exec();
    await this.packagesService.setStockCountCached(packageId, availableCount, session);
    return availableCount;
  }

  /** Permanently deletes an unallocated AVAILABLE or INVALID stock item and updates cached stock count. */
  async deleteItem(
    id: string,
    actor: AuditActorMeta,
  ): Promise<{ deleted: true; id: string; stockCountCached: number }> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid stock item id');
    }

    const existing = await this.stockItemModel.findById(id).exec();
    if (!existing) {
      throw new NotFoundException('Stock item not found');
    }

    if (
      existing.status !== StockItemStatus.AVAILABLE &&
      existing.status !== StockItemStatus.INVALID
    ) {
      throw new BadRequestException(
        `Cannot delete stock item in ${existing.status} status (only AVAILABLE or INVALID items can be deleted)`,
      );
    }

    const deleted = await this.stockItemModel
      .findOneAndDelete({
        _id: existing._id,
        status: { $in: [StockItemStatus.AVAILABLE, StockItemStatus.INVALID] },
      })
      .exec();

    if (!deleted) {
      throw new ConflictException(
        'Stock item status changed concurrently and could not be deleted',
      );
    }

    const packageId = deleted.packageId.toString();
    const stockCountCached = await this.syncPackageStockCount(packageId);

    await this.auditService.record({
      ...actor,
      action: 'STOCK_ITEM_DELETED',
      module: 'stock',
      targetId: deleted._id.toString(),
      beforeSnapshot: {
        productId: deleted.productId.toString(),
        packageId,
        maskedPreview: deleted.maskedPreview,
        status: deleted.status,
      },
      afterSnapshot: { deleted: true, stockCountCached },
    });

    return { deleted: true, id: deleted._id.toString(), stockCountCached };
  }
}
