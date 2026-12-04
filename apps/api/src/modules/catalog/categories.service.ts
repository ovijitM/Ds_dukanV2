import { CreateCategoryDto, UpdateCategoryDto } from '@dsdukan/shared';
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
import { Product, ProductDocument } from './schemas/product.schema';

export interface CategoryView {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
  customEmojiId: string | null;
  fallbackEmoji: string;
  sortOrder: number;
  defaultFulfillmentGroupId: string | null;
  isActive: boolean;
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

@Injectable()
export class CategoriesService {
  constructor(
    @InjectModel(Category.name) private readonly categoryModel: Model<CategoryDocument>,
    @InjectModel(Product.name) private readonly productModel: Model<ProductDocument>,
    private readonly auditService: AuditService,
  ) {}

  toView(doc: CategoryDocument): CategoryView {
    return {
      id: doc._id.toString(),
      parentId: doc.parentId ? doc.parentId.toString() : null,
      name: doc.name,
      slug: doc.slug,
      customEmojiId: doc.customEmojiId ?? null,
      fallbackEmoji: doc.fallbackEmoji,
      sortOrder: doc.sortOrder,
      defaultFulfillmentGroupId: doc.defaultFulfillmentGroupId
        ? doc.defaultFulfillmentGroupId.toString()
        : null,
      isActive: doc.isActive,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  async findAll(): Promise<CategoryView[]> {
    const docs = await this.categoryModel.find().sort({ sortOrder: 1, name: 1 }).exec();
    return docs.map((d) => this.toView(d));
  }

  private async assertValidParent(categoryId: string | null, parentId: string): Promise<void> {
    if (!Types.ObjectId.isValid(parentId)) {
      throw new BadRequestException('Invalid parentId');
    }
    if (categoryId && parentId === categoryId) {
      throw new BadRequestException('Circular category hierarchy detected');
    }

    const visited = new Set<string>();
    let currentId: string | null = parentId;

    while (currentId) {
      if (visited.has(currentId)) {
        throw new BadRequestException('Circular category hierarchy detected');
      }
      visited.add(currentId);

      const node: { _id: Types.ObjectId; parentId?: Types.ObjectId | null } | null =
        await this.categoryModel.findById(currentId).select('_id parentId').lean();
      if (!node) {
        throw new NotFoundException('Parent category not found');
      }
      const nextParent: string | null = node.parentId ? node.parentId.toString() : null;
      if (categoryId && nextParent === categoryId) {
        throw new BadRequestException('Circular category hierarchy detected');
      }
      currentId = nextParent;
    }
  }

  async create(dto: CreateCategoryDto, actor: AuditActorMeta): Promise<CategoryView> {
    if (dto.parentId) {
      await this.assertValidParent(null, dto.parentId);
    }

    try {
      const doc = await this.categoryModel.create({
        parentId: dto.parentId ? new Types.ObjectId(dto.parentId) : null,
        name: dto.name,
        slug: dto.slug.toLowerCase(),
        customEmojiId: dto.customEmojiId ?? null,
        fallbackEmoji: dto.fallbackEmoji,
        sortOrder: dto.sortOrder ?? 0,
        defaultFulfillmentGroupId: dto.defaultFulfillmentGroupId
          ? new Types.ObjectId(dto.defaultFulfillmentGroupId)
          : null,
        isActive: dto.isActive ?? true,
      });

      const view = this.toView(doc);
      await this.auditService.record({
        ...actor,
        action: 'CATEGORY_CREATED',
        module: 'catalog',
        targetId: view.id,
        afterSnapshot: view,
      });
      return view;
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new ConflictException(`Category slug "${dto.slug}" already exists`);
      }
      throw err;
    }
  }

  async update(id: string, dto: UpdateCategoryDto, actor: AuditActorMeta): Promise<CategoryView> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid category id');
    }
    const existing = await this.categoryModel.findById(id).exec();
    if (!existing) {
      throw new NotFoundException('Category not found');
    }

    if (dto.parentId !== undefined && dto.parentId !== null) {
      await this.assertValidParent(id, dto.parentId);
    }

    const before = this.toView(existing);
    const setPayload: Record<string, unknown> = {};

    if (dto.parentId !== undefined) {
      setPayload.parentId = dto.parentId ? new Types.ObjectId(dto.parentId) : null;
    }
    if (dto.name !== undefined) setPayload.name = dto.name;
    if (dto.slug !== undefined) setPayload.slug = dto.slug.toLowerCase();
    if (dto.customEmojiId !== undefined) setPayload.customEmojiId = dto.customEmojiId;
    if (dto.fallbackEmoji !== undefined) setPayload.fallbackEmoji = dto.fallbackEmoji;
    if (dto.sortOrder !== undefined) setPayload.sortOrder = dto.sortOrder;
    if (dto.defaultFulfillmentGroupId !== undefined) {
      setPayload.defaultFulfillmentGroupId = dto.defaultFulfillmentGroupId
        ? new Types.ObjectId(dto.defaultFulfillmentGroupId)
        : null;
    }
    if (dto.isActive !== undefined) setPayload.isActive = dto.isActive;

    try {
      const updated =
        Object.keys(setPayload).length > 0
          ? await this.categoryModel.findByIdAndUpdate(id, { $set: setPayload }, { new: true }).exec()
          : existing;
      if (!updated) {
        throw new NotFoundException('Category not found');
      }

      const after = this.toView(updated);
      await this.auditService.record({
        ...actor,
        action: 'CATEGORY_UPDATED',
        module: 'catalog',
        targetId: after.id,
        beforeSnapshot: before,
        afterSnapshot: after,
      });
      return after;
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new ConflictException(`Category slug "${dto.slug}" already exists`);
      }
      throw err;
    }
  }

  async remove(id: string, actor: AuditActorMeta): Promise<{ deleted: true; id: string }> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid category id');
    }
    const existing = await this.categoryModel.findById(id).exec();
    if (!existing) {
      throw new NotFoundException('Category not found');
    }

    const objectId = new Types.ObjectId(id);
    const [childCount, productCount] = await Promise.all([
      this.categoryModel.countDocuments({ parentId: objectId }),
      this.productModel.countDocuments({ categoryId: objectId }),
    ]);

    if (childCount > 0 || productCount > 0) {
      throw new ConflictException('Cannot delete category with existing subcategories or products');
    }

    const before = this.toView(existing);
    await this.categoryModel.deleteOne({ _id: objectId }).exec();
    await this.auditService.record({
      ...actor,
      action: 'CATEGORY_DELETED',
      module: 'catalog',
      targetId: id,
      beforeSnapshot: before,
    });
    return { deleted: true, id };
  }
}
