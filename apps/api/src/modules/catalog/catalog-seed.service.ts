import { FulfillmentMode } from '@dsdukan/shared';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { toDecimal128 } from '../../common/db/decimal128.util';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import { Category, CategoryDocument } from './schemas/category.schema';
import { Package, PackageDocument } from './schemas/package.schema';
import { Product, ProductDocument } from './schemas/product.schema';
import {
  LEGACY_CATEGORY_NAMES,
  LEGACY_CATEGORY_SLUGS,
  LEGACY_PRODUCT_NAMES,
  RETIRED_DEFAULT_PRODUCTS,
  SEED_CATEGORIES,
  SEED_PRODUCTS,
  VOUCHER_PRODUCTS,
} from './seeds';

const VOUCHER_SLUGS = new Set(VOUCHER_PRODUCTS.map((p) => p.slug));

export interface CatalogSeedSummary {
  categories: number;
  products: number;
  packages: number;
}

@Injectable()
export class CatalogSeedService {
  constructor(
    @InjectModel(Category.name) private readonly categoryModel: Model<CategoryDocument>,
    @InjectModel(Product.name) private readonly productModel: Model<ProductDocument>,
    @InjectModel(Package.name) private readonly packageModel: Model<PackageDocument>,
    private readonly auditService: AuditService,
  ) {}

  /**
   * Idempotently seeds the whole 4-step catalog (Discover -> Game -> Variant -> Packages), vouchers
   * included, and migrates legacy categories cleanly. Existing `syncPackages` products get their default
   * sell prices back; existing cost prices are only updated for vouchers.
   */
  async seedDefaultTaxonomy(actor?: AuditActorMeta): Promise<CatalogSeedSummary> {
    const legacyCategories = await this.categoryModel
      .find({ slug: { $in: [...LEGACY_CATEGORY_SLUGS] } })
      .select({ _id: 1, slug: 1 })
      .lean()
      .exec();
    const legacyCategoryIds = new Set(legacyCategories.map((c) => c._id.toString()));

    const categoryIdBySlug = new Map<string, Types.ObjectId>();
    const parentCategoryIdBySubSlug = new Map<string, Types.ObjectId>();

    for (const cat of SEED_CATEGORIES) {
      const parentId = cat.parentSlug ? (categoryIdBySlug.get(cat.parentSlug) ?? null) : null;
      const doc = await this.categoryModel
        .findOneAndUpdate(
          { slug: cat.slug },
          {
            $setOnInsert: {
              parentId,
              name: cat.name,
              slug: cat.slug,
              customEmojiId: cat.customEmojiId ?? null,
              fallbackEmoji: cat.fallbackEmoji,
              sortOrder: cat.sortOrder,
              isActive: true,
            },
          },
          { upsert: true, new: true },
        )
        .exec();

      const patch: Record<string, unknown> = {};
      // Fill missing custom emojis only, so IDs set in the admin panel survive a re-seed
      if (!doc.customEmojiId && cat.customEmojiId) {
        patch.customEmojiId = cat.customEmojiId;
      }
      if (parentId && !doc.parentId) {
        patch.parentId = parentId;
      }
      const legacyCategoryNames = LEGACY_CATEGORY_NAMES[cat.slug];
      if (legacyCategoryNames && legacyCategoryNames.includes(doc.name)) {
        patch.name = cat.name;
      }
      if (Object.keys(patch).length > 0) {
        await this.categoryModel.updateOne({ _id: doc._id }, { $set: patch }).exec();
      }
      categoryIdBySlug.set(cat.slug, doc._id);
      if (parentId) {
        parentCategoryIdBySubSlug.set(cat.slug, parentId);
      }
    }

    let pkgTotal = 0;
    for (const prod of SEED_PRODUCTS) {
      const categoryId = categoryIdBySlug.get(prod.categorySlug)!;
      const prodDoc = await this.productModel
        .findOneAndUpdate(
          { slug: prod.slug },
          {
            $setOnInsert: {
              categoryId,
              name: prod.name,
              slug: prod.slug,
              customEmojiId: prod.customEmojiId ?? null,
              fallbackEmoji: prod.fallbackEmoji,
              description: prod.description ?? '',
              productType: prod.productType,
              fulfillmentMode: prod.fulfillmentMode,
              apiProviderConfig: prod.apiProviderConfig ?? null,
              inputSchema: prod.inputSchema ?? [],
              referralCommissionEnabled: true,
              autoRefundOnApiReject: true,
              isActive: true,
              sortOrder: SEED_PRODUCTS.indexOf(prod) + 1,
            },
          },
          { upsert: true, new: true },
        )
        .exec();

      const prodPatch: Record<string, unknown> = {};
      if (!prodDoc.customEmojiId && prod.customEmojiId) {
        prodPatch.customEmojiId = prod.customEmojiId;
      }
      // Migrate existing seeded products off retired categories or old flat root categories into their 4-step sub-category
      const currentCategoryIdStr = prodDoc.categoryId?.toString();
      const expectedParentRootId = parentCategoryIdBySubSlug.get(prod.categorySlug);
      if (
        currentCategoryIdStr &&
        (legacyCategoryIds.has(currentCategoryIdStr) ||
          (expectedParentRootId && currentCategoryIdStr === expectedParentRootId.toString()))
      ) {
        prodPatch.categoryId = categoryId;
      }
      // Upgrade untouched legacy default names to the updated variant names
      const legacyNames = LEGACY_PRODUCT_NAMES[prod.slug];
      if (legacyNames && legacyNames.includes(prodDoc.name)) {
        prodPatch.name = prod.name;
      }
      if (prod.syncPackages) {
        if (prodDoc.fallbackEmoji !== prod.fallbackEmoji) {
          prodPatch.fallbackEmoji = prod.fallbackEmoji;
        }
        if (prod.description !== undefined && prodDoc.description !== prod.description) {
          prodPatch.description = prod.description;
        }
        if (prodDoc.productType !== prod.productType) {
          prodPatch.productType = prod.productType;
        }
        if (prodDoc.fulfillmentMode !== prod.fulfillmentMode) {
          prodPatch.fulfillmentMode = prod.fulfillmentMode;
          if (prod.fulfillmentMode === FulfillmentMode.AUTO_API) {
            prodPatch.fulfillmentGroupId = null;
            if (!prodDoc.isActive) {
              prodPatch.isActive = true;
            }
          }
        }
        if (
          prod.apiProviderConfig &&
          (!prodDoc.apiProviderConfig ||
            (prod.slug === 'pubg-auto-top-up' &&
              prodDoc.apiProviderConfig.providerKey === 'pubg_mock') ||
            (prod.apiProviderConfig.providerKey === 'gle_shop' &&
              (prodDoc.apiProviderConfig.providerKey === 'freefire_bd_mock' ||
                prodDoc.apiProviderConfig.providerKey !== 'gle_shop' ||
                prodDoc.apiProviderConfig.externalProductId !==
                  prod.apiProviderConfig.externalProductId)))
        ) {
          prodPatch.apiProviderConfig = prod.apiProviderConfig;
        }
        if (prod.inputSchema && prod.inputSchema.length > 0) {
          const existingSchemaSig = JSON.stringify(
            (prodDoc.inputSchema ?? []).map((f) => ({
              key: f.key,
              label: f.label,
              type: f.type,
              required: f.required,
              isSensitive: f.isSensitive,
              stepOrder: f.stepOrder,
            })),
          );
          const nextSchemaSig = JSON.stringify(
            prod.inputSchema.map((f) => ({
              key: f.key,
              label: f.label,
              type: f.type,
              required: f.required,
              isSensitive: f.isSensitive,
              stepOrder: f.stepOrder,
            })),
          );
          if (existingSchemaSig !== nextSchemaSig) {
            prodPatch.inputSchema = prod.inputSchema;
          }
        }
      }
      if (Object.keys(prodPatch).length > 0) {
        await this.productModel.updateOne({ _id: prodDoc._id }, { $set: prodPatch }).exec();
      }

      for (let j = 0; j < prod.packages.length; j += 1) {
        const pkg = prod.packages[j];
        const packageCustomEmojiId =
          pkg.customEmojiId ?? prod.packageCustomEmojiId ?? prod.customEmojiId;
        const pkgDoc = await this.packageModel
          .findOneAndUpdate(
            { productId: prodDoc._id, name: pkg.name },
            {
              $setOnInsert: {
                productId: prodDoc._id,
                name: pkg.name,
                customEmojiId: packageCustomEmojiId ?? null,
                fallbackEmoji: prod.fallbackEmoji,
                price: toDecimal128(pkg.price),
                costPrice: toDecimal128(pkg.costPrice),
                apiPackageCode: pkg.apiPackageCode ?? null,
                regionLabel: pkg.regionLabel ?? null,
                stockCountCached: 0,
                minQuantity: 1,
                maxQuantity:
                  prod.fulfillmentMode === FulfillmentMode.AUTO_STOCK
                    ? (pkg.maxQuantity ?? 10)
                    : 1,
                isActive: pkg.isActive ?? true,
                sortOrder: j + 1,
              },
            },
            { upsert: true, new: true },
          )
          .exec();

        const pkgPatch: Record<string, unknown> = {};
        if (!pkgDoc.customEmojiId && packageCustomEmojiId) {
          pkgPatch.customEmojiId = packageCustomEmojiId;
        }
        if (prod.syncPackages) {
          pkgPatch.price = toDecimal128(pkg.price);
          if (VOUCHER_SLUGS.has(prod.slug) || prod.apiProviderConfig?.providerKey === 'gle_shop') {
            pkgPatch.costPrice = toDecimal128(pkg.costPrice);
          }
          pkgPatch.fallbackEmoji = prod.fallbackEmoji;
          if (!pkgDoc.sortOrder || pkgDoc.sortOrder <= 0) {
            pkgPatch.sortOrder = j + 1;
          }
          pkgPatch.isActive = pkg.isActive ?? true;
          if (pkg.apiPackageCode !== undefined) {
            pkgPatch.apiPackageCode = pkg.apiPackageCode;
          }
          if (pkg.regionLabel !== undefined) {
            pkgPatch.regionLabel = pkg.regionLabel;
          }
          if (prod.fulfillmentMode === FulfillmentMode.AUTO_API && pkgDoc.maxQuantity !== 1) {
            pkgPatch.maxQuantity = 1;
          }
        }
        if (Object.keys(pkgPatch).length > 0) {
          await this.packageModel.updateOne({ _id: pkgDoc._id }, { $set: pkgPatch }).exec();
        }
        pkgTotal += 1;
      }

      if (prod.syncPackages) {
        const activeNames = prod.packages.map((pkg) => pkg.name);
        await this.packageModel
          .updateMany(
            { productId: prodDoc._id, name: { $nin: activeNames } },
            { $set: { isActive: false } },
          )
          .exec();
      }
    }

    // Safely remove retired default placeholders when they have no orders or stock; otherwise hide them
    for (const retired of RETIRED_DEFAULT_PRODUCTS) {
      if (typeof this.productModel.findOne !== 'function' || !this.productModel.db) {
        await this.productModel
          .updateOne({ slug: retired.slug, name: retired.name }, { $set: { isActive: false } })
          .exec();
        continue;
      }

      const retiredDoc = await this.productModel
        .findOne({ slug: retired.slug, name: retired.name })
        .select({ _id: 1 })
        .lean()
        .exec();
      if (!retiredDoc) continue;

      const pkgIds = await this.packageModel
        .find({ productId: retiredDoc._id })
        .distinct('_id')
        .exec();
      const [orderCount, stockCount] = await Promise.all([
        this.productModel.db.collection('orders').countDocuments({ productId: retiredDoc._id }),
        pkgIds.length > 0
          ? this.productModel.db
              .collection('stock_items')
              .countDocuments({ packageId: { $in: pkgIds } })
          : Promise.resolve(0),
      ]);

      if (orderCount === 0 && stockCount === 0) {
        if (pkgIds.length > 0) {
          await this.packageModel.deleteMany({ productId: retiredDoc._id }).exec();
        }
        await this.productModel.deleteOne({ _id: retiredDoc._id }).exec();
      } else {
        await this.productModel
          .updateOne(
            { _id: retiredDoc._id },
            { $set: { isActive: false, fulfillmentGroupId: null } },
          )
          .exec();
      }
    }

    // Remove retired categories only if no products or subcategories remain under them
    for (const legacyCat of legacyCategories) {
      const [prodCount, childCount] = await Promise.all([
        this.productModel.countDocuments({ categoryId: legacyCat._id }).exec(),
        this.categoryModel.countDocuments({ parentId: legacyCat._id }).exec(),
      ]);
      if (prodCount === 0 && childCount === 0) {
        await this.categoryModel.deleteOne({ _id: legacyCat._id }).exec();
      }
    }

    const summary = {
      categories: SEED_CATEGORIES.length,
      products: SEED_PRODUCTS.length,
      packages: pkgTotal,
    };

    if (actor) {
      await this.auditService.record({
        ...actor,
        action: 'CATALOG_SEEDED',
        module: 'catalog',
        targetId: 'default-taxonomy',
        afterSnapshot: summary,
      });
    }

    return summary;
  }
}
