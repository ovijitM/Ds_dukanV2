import {
  CreateProductDto,
  FulfillmentMode,
  InputSchemaFieldDto,
  ProductType,
  UpdateProductDto,
} from '@dsdukan/shared';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import { Category, CategoryDocument } from './schemas/category.schema';
import { Package, PackageDocument } from './schemas/package.schema';
import { ApiProviderConfigDoc, Product, ProductDocument } from './schemas/product.schema';

export interface ProductView {
  id: string;
  categoryId: string;
  name: string;
  slug: string;
  customEmojiId: string | null;
  fallbackEmoji: string;
  description: string;
  productType: ProductType;
  fulfillmentMode: FulfillmentMode;
  fulfillmentGroupId: string | null;
  apiProviderConfig: ApiProviderConfigDoc | null;
  inputSchema: InputSchemaFieldDto[];
  referralCommissionEnabled: boolean;
  autoRefundOnApiReject: boolean;
  isActive: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: number }).code === 11000
  );
}

function normalizeInputSchema(fields: InputSchemaFieldDto[]): InputSchemaFieldDto[] {
  for (const field of fields) {
    if (field.validationRegex) {
      try {
        new RegExp(field.validationRegex);
      } catch {
        throw new BadRequestException(`Invalid regex in inputSchema field "${field.key}"`);
      }
    }
  }
  return [...fields].sort((a, b) => a.stepOrder - b.stepOrder);
}

@Injectable()
export class ProductsService {
  constructor(
    @InjectModel(Product.name) private readonly productModel: Model<ProductDocument>,
    @InjectModel(Category.name) private readonly categoryModel: Model<CategoryDocument>,
    @InjectModel(Package.name) private readonly packageModel: Model<PackageDocument>,
    private readonly auditService: AuditService,
  ) {}

  toView(doc: ProductDocument): ProductView {
    return {
      id: doc._id.toString(),
      categoryId: doc.categoryId.toString(),
      name: doc.name,
      slug: doc.slug,
      customEmojiId: doc.customEmojiId ?? null,
      fallbackEmoji: doc.fallbackEmoji,
      description: doc.description,
      productType: doc.productType,
      fulfillmentMode: doc.fulfillmentMode,
      fulfillmentGroupId: doc.fulfillmentGroupId ? doc.fulfillmentGroupId.toString() : null,
      apiProviderConfig: doc.apiProviderConfig ?? null,
      inputSchema: doc.inputSchema ?? [],
      referralCommissionEnabled: doc.referralCommissionEnabled,
      autoRefundOnApiReject: doc.autoRefundOnApiReject,
      isActive: doc.isActive,
      sortOrder: doc.sortOrder,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  async findAll(categoryId?: string): Promise<ProductView[]> {
    const filter: Record<string, unknown> = {};
    if (categoryId) {
      if (!Types.ObjectId.isValid(categoryId)) {
        throw new BadRequestException('Invalid categoryId filter');
      }
      filter.categoryId = new Types.ObjectId(categoryId);
    }
    const docs = await this.productModel.find(filter).sort({ sortOrder: 1, name: 1 }).exec();
    return docs.map((d) => this.toView(d));
  }

  async create(dto: CreateProductDto, actor: AuditActorMeta): Promise<ProductView> {
    const catExists = await this.categoryModel.exists({ _id: dto.categoryId });
    if (!catExists) {
      throw new NotFoundException('Target category not found');
    }

    const inputSchema = normalizeInputSchema(dto.inputSchema ?? []);

    try {
      const doc = await this.productModel.create({
        categoryId: new Types.ObjectId(dto.categoryId),
        name: dto.name,
        slug: dto.slug.toLowerCase(),
        customEmojiId: dto.customEmojiId ?? null,
        fallbackEmoji: dto.fallbackEmoji,
        description: dto.description ?? '',
        productType: dto.productType,
        fulfillmentMode: dto.fulfillmentMode,
        fulfillmentGroupId: dto.fulfillmentGroupId
          ? new Types.ObjectId(dto.fulfillmentGroupId)
          : null,
        apiProviderConfig: dto.apiProviderConfig ?? null,
        inputSchema,
        referralCommissionEnabled: dto.referralCommissionEnabled ?? true,
        autoRefundOnApiReject: dto.autoRefundOnApiReject ?? true,
        isActive: dto.isActive ?? true,
        sortOrder: dto.sortOrder ?? 0,
      });

      const view = this.toView(doc);
      await this.auditService.record({
        ...actor,
        action: 'PRODUCT_CREATED',
        module: 'catalog',
        targetId: view.id,
        afterSnapshot: view,
      });
      return view;
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new ConflictException(`Product slug "${dto.slug}" already exists`);
      }
      throw err;
    }
  }

  async update(id: string, dto: UpdateProductDto, actor: AuditActorMeta): Promise<ProductView> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid product id');
    }
    const existing = await this.productModel.findById(id).exec();
    if (!existing) {
      throw new NotFoundException('Product not found');
    }

    if (dto.categoryId !== undefined) {
      const catExists = await this.categoryModel.exists({ _id: dto.categoryId });
      if (!catExists) {
        throw new NotFoundException('Target category not found');
      }
    }

    if (
      dto.fulfillmentMode !== undefined &&
      dto.fulfillmentMode !== FulfillmentMode.AUTO_STOCK
    ) {
      const multiQtyPackages = await this.packageModel.countDocuments({
        productId: new Types.ObjectId(id),
        maxQuantity: { $gt: 1 },
      });
      if (multiQtyPackages > 0) {
        throw new BadRequestException(
          'Cannot switch product fulfillmentMode to single-quantity while child packages have maxQuantity > 1',
        );
      }
    }

    const before = this.toView(existing);
    const setPayload: Record<string, unknown> = {};

    if (dto.categoryId !== undefined) setPayload.categoryId = new Types.ObjectId(dto.categoryId);
    if (dto.name !== undefined) setPayload.name = dto.name;
    if (dto.slug !== undefined) setPayload.slug = dto.slug.toLowerCase();
    if (dto.customEmojiId !== undefined) setPayload.customEmojiId = dto.customEmojiId;
    if (dto.fallbackEmoji !== undefined) setPayload.fallbackEmoji = dto.fallbackEmoji;
    if (dto.description !== undefined) setPayload.description = dto.description;
    if (dto.productType !== undefined) setPayload.productType = dto.productType;
    if (dto.fulfillmentMode !== undefined) setPayload.fulfillmentMode = dto.fulfillmentMode;
    if (dto.fulfillmentGroupId !== undefined) {
      setPayload.fulfillmentGroupId = dto.fulfillmentGroupId
        ? new Types.ObjectId(dto.fulfillmentGroupId)
        : null;
    }
    if (dto.apiProviderConfig !== undefined) setPayload.apiProviderConfig = dto.apiProviderConfig;
    if (dto.inputSchema !== undefined) {
      setPayload.inputSchema = normalizeInputSchema(dto.inputSchema);
    }
    if (dto.referralCommissionEnabled !== undefined) {
      setPayload.referralCommissionEnabled = dto.referralCommissionEnabled;
    }
    if (dto.autoRefundOnApiReject !== undefined) {
      setPayload.autoRefundOnApiReject = dto.autoRefundOnApiReject;
    }
    if (dto.isActive !== undefined) setPayload.isActive = dto.isActive;
    if (dto.sortOrder !== undefined) setPayload.sortOrder = dto.sortOrder;

    try {
      const updated =
        Object.keys(setPayload).length > 0
          ? await this.productModel.findByIdAndUpdate(id, { $set: setPayload }, { new: true }).exec()
          : existing;
      if (!updated) {
        throw new NotFoundException('Product not found');
      }

      const after = this.toView(updated);
      await this.auditService.record({
        ...actor,
        action: 'PRODUCT_UPDATED',
        module: 'catalog',
        targetId: after.id,
        beforeSnapshot: before,
        afterSnapshot: after,
      });
      return after;
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new ConflictException(`Product slug "${dto.slug}" already exists`);
      }
      throw err;
    }
  }

  async remove(id: string, actor: AuditActorMeta): Promise<{ deleted: true; id: string }> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid product id');
    }
    const existing = await this.productModel.findById(id).exec();
    if (!existing) {
      throw new NotFoundException('Product not found');
    }

    const objectId = new Types.ObjectId(id);
    const pkgCount = await this.packageModel.countDocuments({ productId: objectId });
    if (pkgCount > 0) {
      throw new ConflictException('Cannot delete product with existing packages');
    }

    const before = this.toView(existing);
    await this.productModel.deleteOne({ _id: objectId }).exec();
    await this.auditService.record({
      ...actor,
      action: 'PRODUCT_DELETED',
      module: 'catalog',
      targetId: id,
      beforeSnapshot: before,
    });
    return { deleted: true, id };
  }
}
