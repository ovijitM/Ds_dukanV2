import { CreatePackageDto, FulfillmentMode, UpdatePackageDto } from '@dsdukan/shared';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { fromDecimal128, toDecimal128 } from '../../common/db/decimal128.util';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import { Package, PackageDocument } from './schemas/package.schema';
import { Product, ProductDocument } from './schemas/product.schema';

export interface PackageView {
  id: string;
  productId: string;
  name: string;
  customEmojiId: string | null;
  fallbackEmoji: string;
  price: string;
  costPrice: string;
  apiPackageCode: string | null;
  regionLabel: string | null;
  stockCountCached: number;
  minQuantity: number;
  maxQuantity: number;
  isActive: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class PackagesService {
  constructor(
    @InjectModel(Package.name) private readonly packageModel: Model<PackageDocument>,
    @InjectModel(Product.name) private readonly productModel: Model<ProductDocument>,
    private readonly auditService: AuditService,
  ) {}

  toView(doc: PackageDocument): PackageView {
    return {
      id: doc._id.toString(),
      productId: doc.productId.toString(),
      name: doc.name,
      customEmojiId: doc.customEmojiId ?? null,
      fallbackEmoji: doc.fallbackEmoji,
      price: fromDecimal128(doc.price),
      costPrice: fromDecimal128(doc.costPrice),
      apiPackageCode: doc.apiPackageCode ?? null,
      regionLabel: doc.regionLabel ?? null,
      stockCountCached: doc.stockCountCached,
      minQuantity: doc.minQuantity,
      maxQuantity: doc.maxQuantity,
      isActive: doc.isActive,
      sortOrder: doc.sortOrder,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  private assertQuantityRules(
    fulfillmentMode: FulfillmentMode,
    minQuantity: number,
    maxQuantity: number,
  ): void {
    if (minQuantity > maxQuantity) {
      throw new BadRequestException('minQuantity cannot exceed maxQuantity');
    }
    if (fulfillmentMode === FulfillmentMode.AUTO_API && maxQuantity > 1) {
      throw new BadRequestException(
        `Products with fulfillmentMode ${fulfillmentMode} require maxQuantity === 1`,
      );
    }
  }

  /** Finds a package document by ID, optionally within a MongoDB transaction session. */
  async findDocById(packageId: string, session?: ClientSession): Promise<PackageDocument | null> {
    if (!Types.ObjectId.isValid(packageId)) {
      return null;
    }
    const query = this.packageModel.findById(packageId);
    if (session) {
      query.session(session);
    }
    return query.exec();
  }

  /** Updates the cached available stock count on a package document. */
  async setStockCountCached(
    packageId: string,
    count: number,
    session?: ClientSession,
  ): Promise<void> {
    if (!Types.ObjectId.isValid(packageId)) {
      throw new BadRequestException('Invalid package id');
    }
    await this.packageModel
      .updateOne(
        { _id: new Types.ObjectId(packageId) },
        { $set: { stockCountCached: Math.max(0, Math.trunc(count)) } },
        session ? { session } : {},
      )
      .exec();
  }

  async findAll(productId?: string): Promise<PackageView[]> {
    const filter: Record<string, unknown> = {};
    if (productId) {
      if (!Types.ObjectId.isValid(productId)) {
        throw new BadRequestException('Invalid productId filter');
      }
      filter.productId = new Types.ObjectId(productId);
    }
    const docs = await this.packageModel.find(filter).sort({ sortOrder: 1, name: 1 }).exec();
    return docs.map((d) => this.toView(d));
  }

  async create(dto: CreatePackageDto, actor: AuditActorMeta): Promise<PackageView> {
    const product = await this.productModel.findById(dto.productId).exec();
    if (!product) {
      throw new NotFoundException('Parent product not found');
    }

    const minQuantity = dto.minQuantity ?? 1;
    const maxQuantity = dto.maxQuantity ?? 1;
    this.assertQuantityRules(product.fulfillmentMode, minQuantity, maxQuantity);

    let nextSortOrder = dto.sortOrder;
    if (nextSortOrder === undefined) {
      const last = await this.packageModel
        .findOne({ productId: new Types.ObjectId(dto.productId) })
        .sort({ sortOrder: -1 })
        .select('sortOrder')
        .lean()
        .exec();
      nextSortOrder = (last?.sortOrder ?? 0) + 1;
    }

    const resolvedCustomEmojiId =
      dto.customEmojiId?.trim() || product.customEmojiId?.trim() || null;

    const doc = await this.packageModel.create({
      productId: new Types.ObjectId(dto.productId),
      name: dto.name,
      customEmojiId: resolvedCustomEmojiId,
      fallbackEmoji: dto.fallbackEmoji,
      price: toDecimal128(dto.price),
      costPrice: toDecimal128(dto.costPrice),
      apiPackageCode: dto.apiPackageCode ?? null,
      regionLabel: dto.regionLabel ?? null,
      minQuantity,
      maxQuantity,
      isActive: dto.isActive ?? true,
      sortOrder: nextSortOrder,
    });

    const view = this.toView(doc);
    await this.auditService.record({
      ...actor,
      action: 'PACKAGE_CREATED',
      module: 'catalog',
      targetId: view.id,
      afterSnapshot: view,
    });
    return view;
  }

  async update(id: string, dto: UpdatePackageDto, actor: AuditActorMeta): Promise<PackageView> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid package id');
    }
    const existing = await this.packageModel.findById(id).exec();
    if (!existing) {
      throw new NotFoundException('Package not found');
    }

    const product = await this.productModel.findById(existing.productId).exec();
    if (!product) {
      throw new NotFoundException('Parent product not found');
    }

    const minQuantity = dto.minQuantity ?? existing.minQuantity;
    const maxQuantity = dto.maxQuantity ?? existing.maxQuantity;
    this.assertQuantityRules(product.fulfillmentMode, minQuantity, maxQuantity);

    const before = this.toView(existing);
    const setPayload: Record<string, unknown> = {};

    if (dto.name !== undefined) setPayload.name = dto.name;
    if (dto.customEmojiId !== undefined) setPayload.customEmojiId = dto.customEmojiId;
    if (dto.fallbackEmoji !== undefined) setPayload.fallbackEmoji = dto.fallbackEmoji;
    if (dto.price !== undefined) setPayload.price = toDecimal128(dto.price);
    if (dto.costPrice !== undefined) setPayload.costPrice = toDecimal128(dto.costPrice);
    if (dto.apiPackageCode !== undefined) setPayload.apiPackageCode = dto.apiPackageCode;
    if (dto.regionLabel !== undefined) setPayload.regionLabel = dto.regionLabel;
    if (dto.minQuantity !== undefined) setPayload.minQuantity = dto.minQuantity;
    if (dto.maxQuantity !== undefined) setPayload.maxQuantity = dto.maxQuantity;
    if (dto.isActive !== undefined) setPayload.isActive = dto.isActive;
    if (dto.sortOrder !== undefined) setPayload.sortOrder = dto.sortOrder;

    const updated =
      Object.keys(setPayload).length > 0
        ? await this.packageModel.findByIdAndUpdate(id, { $set: setPayload }, { new: true }).exec()
        : existing;
    if (!updated) {
      throw new NotFoundException('Package not found');
    }

    const after = this.toView(updated);
    await this.auditService.record({
      ...actor,
      action: 'PACKAGE_UPDATED',
      module: 'catalog',
      targetId: after.id,
      beforeSnapshot: before,
      afterSnapshot: after,
    });
    return after;
  }

  async reorder(
    productId: string,
    orderedPackageIds: string[],
    actor: AuditActorMeta,
  ): Promise<PackageView[]> {
    if (!Types.ObjectId.isValid(productId)) {
      throw new BadRequestException('Invalid productId');
    }
    if (!Array.isArray(orderedPackageIds) || orderedPackageIds.length === 0) {
      throw new BadRequestException('orderedPackageIds must be a non-empty array');
    }

    const uniqueIds = Array.from(new Set(orderedPackageIds.map((id) => String(id).trim())));
    if (uniqueIds.length !== orderedPackageIds.length) {
      throw new BadRequestException('Duplicate package IDs in reorder list');
    }
    for (const id of uniqueIds) {
      if (!Types.ObjectId.isValid(id)) {
        throw new BadRequestException(`Invalid package id: ${id}`);
      }
    }

    const productObjectId = new Types.ObjectId(productId);
    const existing = await this.packageModel
      .find({ productId: productObjectId })
      .sort({ sortOrder: 1, name: 1 })
      .exec();

    const existingIdSet = new Set(existing.map((doc) => doc._id.toString()));
    for (const id of uniqueIds) {
      if (!existingIdSet.has(id)) {
        throw new BadRequestException(`Package ${id} does not belong to product ${productId}`);
      }
    }

    // Preserve any packages not explicitly listed at the end in their previous relative order
    const remainingIds = existing
      .map((doc) => doc._id.toString())
      .filter((id) => !uniqueIds.includes(id));
    const finalOrder = [...uniqueIds, ...remainingIds];

    await this.packageModel.bulkWrite(
      finalOrder.map((id, idx) => ({
        updateOne: {
          filter: { _id: new Types.ObjectId(id), productId: productObjectId },
          update: { $set: { sortOrder: idx + 1 } },
        },
      })),
    );

    await this.auditService.record({
      ...actor,
      action: 'PACKAGES_REORDERED',
      module: 'catalog',
      targetId: productId,
      afterSnapshot: { orderedPackageIds: finalOrder },
    });

    return this.findAll(productId);
  }

  async remove(id: string, actor: AuditActorMeta): Promise<{ deleted: true; id: string }> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid package id');
    }
    const existing = await this.packageModel.findById(id).exec();
    if (!existing) {
      throw new NotFoundException('Package not found');
    }

    const before = this.toView(existing);
    await this.packageModel.deleteOne({ _id: existing._id }).exec();
    await this.auditService.record({
      ...actor,
      action: 'PACKAGE_DELETED',
      module: 'catalog',
      targetId: id,
      beforeSnapshot: before,
    });
    return { deleted: true, id };
  }
}
