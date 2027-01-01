import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  BulkToggleFulfillmentGroupsDto,
  CreateFulfillmentGroupDto,
  FulfillmentMode,
  OrderStatus,
  StaffRole,
  ToggleManualFulfillmentDto,
  UpdateFulfillmentGroupDto,
} from '@dsdukan/shared';
import { AuditActorMeta, AuditService } from '../../audit/audit.service';
import { Category, CategoryDocument } from '../../catalog/schemas/category.schema';
import { Product, ProductDocument } from '../../catalog/schemas/product.schema';
import { escapeHtml } from '../../notifications/telegram-html.util';
import { Order, OrderDocument } from '../../orders/schemas/order.schema';
import { SettingsService } from '../../settings/settings.service';
import { StaffUser, StaffUserDocument } from '../../staff/schemas/staff-user.schema';
import {
  DEFAULT_GROUP_ROUTING_RULES,
  matchGroupRoutingRule,
  normalizeGroupTitle,
  RETIRED_GROUP_CATEGORY_SLUGS,
} from './group-routing-rules';
import { OrderBotRegistryService } from './order-bot-registry.service';
import { FulfillmentGroup, FulfillmentGroupDocument } from './schemas/fulfillment-group.schema';
import { OrderBot, OrderBotDocument } from './schemas/order-bot.schema';

const PENDING_CHAT_PREFIX = 'pending:';
const DEFAULT_MANUAL_OFFLINE_MESSAGE =
  'Manual fulfillment is temporarily offline while our team is away. Auto-delivery products remain available 24/7. Please check back shortly.';

/** Orders in these statuses need nothing more from their fulfillment group. */
const CLOSED_ORDER_STATUSES = [
  OrderStatus.COMPLETED,
  OrderStatus.PARTIALLY_REFUNDED,
  OrderStatus.REFUNDED,
  OrderStatus.REJECTED_NO_REFUND,
];

export interface SeedDefaultGroupsResult {
  created: number;
  existing: number;
  total: number;
  /** Names of groups removed because their category no longer uses manual fulfillment. */
  removed: string[];
  /** Groups that should be removed but are still in use. */
  kept: Array<{ name: string; reason: string }>;
}

export interface ManualFulfillmentStatusView {
  manualFulfillmentEnabled: boolean;
  manualFulfillmentOfflineMessage: string;
}

export interface BulkToggleFulfillmentGroupsResult {
  updatedCount: number;
  skippedCount: number;
  updatedIds: string[];
  skippedNames: string[];
  isActive: boolean;
}

export interface FulfillmentGroupView {
  id: string;
  name: string;
  presetKey: string | null;
  orderBotId: string | null;
  orderBotName: string | null;
  telegramChatId: string;
  isTelegramBound: boolean;
  messageThreadId: number | null;
  assignedCategoryIds: string[];
  assignedProductIds: string[];
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class FulfillmentGroupsService {
  constructor(
    @InjectModel(FulfillmentGroup.name)
    private readonly groupModel: Model<FulfillmentGroupDocument>,
    @InjectModel(OrderBot.name) private readonly botModel: Model<OrderBotDocument>,
    @InjectModel(Category.name) private readonly categoryModel: Model<CategoryDocument>,
    @InjectModel(Product.name) private readonly productModel: Model<ProductDocument>,
    @InjectModel(Order.name) private readonly orderModel: Model<OrderDocument>,
    @InjectModel(StaffUser.name) private readonly staffModel: Model<StaffUserDocument>,
    private readonly registry: OrderBotRegistryService,
    private readonly auditService: AuditService,
    @Optional() private readonly settingsService?: SettingsService,
  ) {}

  async getManualFulfillmentStatus(): Promise<ManualFulfillmentStatusView> {
    if (!this.settingsService) {
      return {
        manualFulfillmentEnabled: true,
        manualFulfillmentOfflineMessage: DEFAULT_MANUAL_OFFLINE_MESSAGE,
      };
    }
    const settings = await this.settingsService.getFreshSettings();
    return {
      manualFulfillmentEnabled: settings.manualFulfillmentEnabled,
      manualFulfillmentOfflineMessage:
        settings.manualFulfillmentOfflineMessage || DEFAULT_MANUAL_OFFLINE_MESSAGE,
    };
  }

  async setManualFulfillmentStatus(
    dto: ToggleManualFulfillmentDto,
    actor: AuditActorMeta,
  ): Promise<ManualFulfillmentStatusView> {
    if (!this.settingsService) {
      throw new ServiceUnavailableException('Settings service is unavailable');
    }
    const before = await this.getManualFulfillmentStatus();
    const updated = await this.settingsService.updateSettings(
      {
        manualFulfillmentEnabled: dto.enabled,
        ...(dto.offlineMessage !== undefined
          ? { manualFulfillmentOfflineMessage: dto.offlineMessage }
          : {}),
      },
      actor,
    );
    const after: ManualFulfillmentStatusView = {
      manualFulfillmentEnabled: updated.manualFulfillmentEnabled,
      manualFulfillmentOfflineMessage:
        updated.manualFulfillmentOfflineMessage || DEFAULT_MANUAL_OFFLINE_MESSAGE,
    };
    await this.auditService.record({
      ...actor,
      action: 'MANUAL_FULFILLMENT_TOGGLED',
      module: 'fulfillment_groups',
      targetId: 'global-manual-fulfillment',
      beforeSnapshot: before,
      afterSnapshot: after,
    });
    return after;
  }

  async bulkSetActive(
    dto: BulkToggleFulfillmentGroupsDto,
    actor: AuditActorMeta,
  ): Promise<BulkToggleFulfillmentGroupsResult> {
    const uniqueIds = [...new Set(dto.groupIds)];
    const groups = await this.groupModel.find({ _id: { $in: uniqueIds } }).exec();
    if (groups.length === 0) {
      throw new NotFoundException('No matching fulfillment groups found');
    }

    const activeBotIds = new Set<string>();
    if (dto.isActive) {
      const botIds = [
        ...new Set(
          groups
            .map((g) => g.orderBotId?.toString())
            .filter((id): id is string => Boolean(id)),
        ),
      ];
      if (botIds.length > 0) {
        const activeBots = await this.botModel
          .find({ _id: { $in: botIds }, status: 'ACTIVE' })
          .select('_id')
          .lean();
        for (const bot of activeBots) {
          activeBotIds.add(bot._id.toString());
        }
      }
    }

    const eligibleIds: Types.ObjectId[] = [];
    const skippedNames: string[] = [];

    for (const group of groups) {
      if (!dto.isActive) {
        eligibleIds.push(group._id);
        continue;
      }
      const isBound = !group.telegramChatId.startsWith(PENDING_CHAT_PREFIX);
      const botId = group.orderBotId?.toString() ?? null;
      if (isBound && botId && activeBotIds.has(botId)) {
        eligibleIds.push(group._id);
      } else {
        skippedNames.push(group.name);
      }
    }

    if (eligibleIds.length > 0) {
      await this.groupModel
        .updateMany({ _id: { $in: eligibleIds } }, { $set: { isActive: dto.isActive } })
        .exec();
    }

    const result: BulkToggleFulfillmentGroupsResult = {
      updatedCount: eligibleIds.length,
      skippedCount: skippedNames.length,
      updatedIds: eligibleIds.map((id) => id.toString()),
      skippedNames,
      isActive: dto.isActive,
    };

    await this.auditService.record({
      ...actor,
      action: 'FULFILLMENT_GROUPS_BULK_TOGGLED',
      module: 'fulfillment_groups',
      targetId: `bulk:${dto.isActive ? 'on' : 'off'}`,
      afterSnapshot: result,
    });

    return result;
  }

  async listGroups(): Promise<FulfillmentGroupView[]> {
    const groups = await this.groupModel.find({ archivedAt: null }).sort({ name: 1 }).exec();
    const botIds = [
      ...new Set(groups.map((group) => group.orderBotId?.toString()).filter((id): id is string => Boolean(id))),
    ];
    const groupIds = groups.map((group) => group._id);
    const [bots, boundProducts] = await Promise.all([
      botIds.length > 0
        ? this.botModel.find({ _id: { $in: botIds } }).select('_id name').lean()
        : Promise.resolve([]),
      groupIds.length > 0
        ? this.productModel
            .find({ fulfillmentGroupId: { $in: groupIds } })
            .select('_id fulfillmentGroupId')
            .lean()
        : Promise.resolve([]),
    ]);
    const names = new Map(bots.map((bot) => [bot._id.toString(), bot.name]));
    const productsByGroup = new Map<string, string[]>();
    for (const prod of boundProducts) {
      const gid = prod.fulfillmentGroupId?.toString();
      if (!gid) continue;
      const list = productsByGroup.get(gid) ?? [];
      list.push(prod._id.toString());
      productsByGroup.set(gid, list);
    }
    return groups.map((group) =>
      this.toView(
        group,
        group.orderBotId ? (names.get(group.orderBotId.toString()) ?? null) : null,
        productsByGroup.get(group._id.toString()) ?? [],
      ),
    );
  }

  async getGroupById(id: string): Promise<FulfillmentGroupView> {
    const doc = await this.groupModel.findById(id).exec();
    if (!doc) throw new NotFoundException('Fulfillment Group not found');
    const [bot, boundProducts] = await Promise.all([
      doc.orderBotId ? this.botModel.findById(doc.orderBotId).select('name').lean() : Promise.resolve(null),
      this.productModel.find({ fulfillmentGroupId: doc._id }).select('_id').lean(),
    ]);
    return this.toView(
      doc,
      bot?.name ?? null,
      boundProducts.map((p) => p._id.toString()),
    );
  }

  async findActiveGroupByBotAndChatId(
    orderBotId: string,
    telegramChatId: string,
    messageThreadId?: number | null,
  ): Promise<{ id: string; name: string; telegramChatId: string } | null> {
    if (typeof messageThreadId === 'number') {
      const topicDoc = await this.groupModel
        .findOne({
          orderBotId,
          telegramChatId: String(telegramChatId),
          messageThreadId,
          isActive: true,
        })
        .select('_id name telegramChatId')
        .lean();
      if (topicDoc) {
        return {
          id: topicDoc._id.toString(),
          name: topicDoc.name,
          telegramChatId: topicDoc.telegramChatId,
        };
      }
    }
    const doc = await this.groupModel
      .findOne({ orderBotId, telegramChatId: String(telegramChatId), isActive: true })
      .select('_id name telegramChatId')
      .lean();
    if (!doc) return null;
    return { id: doc._id.toString(), name: doc.name, telegramChatId: doc.telegramChatId };
  }

  async seedDefaultGroups(actor: AuditActorMeta): Promise<SeedDefaultGroupsResult> {
    let created = 0;
    let existing = 0;

    for (const rule of DEFAULT_GROUP_ROUTING_RULES) {
      let targetCatId: Types.ObjectId | null = null;
      let targetProdId: Types.ObjectId | null = null;
      let existingGroupId: Types.ObjectId | null = null;

      if (rule.targetKind === 'product') {
        const prod = await this.productModel
          .findOne({ slug: rule.targetSlug })
          .select('_id fulfillmentGroupId')
          .lean()
          .exec();
        if (!prod) continue;
        targetProdId = prod._id;
        existingGroupId = prod.fulfillmentGroupId ?? null;
      } else {
        const cat = await this.categoryModel
          .findOne({ slug: rule.targetSlug })
          .select('_id defaultFulfillmentGroupId')
          .lean()
          .exec();
        if (!cat) continue;
        targetCatId = cat._id;
        existingGroupId = cat.defaultFulfillmentGroupId ?? null;
      }

      const byPreset = await this.groupModel.findOne({ presetKey: rule.targetSlug }).exec();
      const existingGroup =
        byPreset ??
        (existingGroupId ? await this.groupModel.findById(existingGroupId).exec() : null) ??
        (targetCatId ? await this.groupModel.findOne({ assignedCategoryIds: targetCatId }).exec() : null);

      if (existingGroup) {
        if (!existingGroup.presetKey) {
          existingGroup.presetKey = rule.targetSlug;
          await existingGroup.save();
        }
        existing += 1;
        continue;
      }

      const group = await this.groupModel.create({
        name: rule.displayName,
        presetKey: rule.targetSlug,
        orderBotId: null,
        telegramChatId: `${PENDING_CHAT_PREFIX}${rule.targetSlug}`,
        messageThreadId: null,
        assignedCategoryIds: targetCatId ? [targetCatId] : [],
        isActive: false,
      });

      if (targetCatId) {
        await this.categoryModel
          .updateOne({ _id: targetCatId }, { $set: { defaultFulfillmentGroupId: group._id } })
          .exec();
      } else if (targetProdId) {
        await this.productModel
          .updateOne({ _id: targetProdId }, { $set: { fulfillmentGroupId: group._id } })
          .exec();
      }
      created += 1;
    }

    const retired = await this.removeRetiredGroups();
    const result = { created, existing, total: created + existing, ...retired };
    await this.auditService.record({
      ...actor,
      action: 'FULFILLMENT_GROUPS_SEEDED',
      module: 'fulfillment_groups',
      targetId: 'default-groups',
      afterSnapshot: result,
    });
    return result;
  }

  /**
   * Archives groups of categories that moved fully to automatic fulfillment. A group is kept while it
   * still has open orders or active manual products, and only unlinked if it also serves other targets.
   */
  private async removeRetiredGroups(): Promise<Pick<SeedDefaultGroupsResult, 'removed' | 'kept'>> {
    const removed: string[] = [];
    const kept: Array<{ name: string; reason: string }> = [];

    for (const slug of RETIRED_GROUP_CATEGORY_SLUGS) {
      const category = await this.categoryModel
        .findOne({ slug })
        .select('_id defaultFulfillmentGroupId')
        .lean()
        .exec();
      if (!category) continue;

      const groups = await this.groupModel
        .find({
          archivedAt: null,
          $or: [
            { presetKey: slug },
            { assignedCategoryIds: category._id },
            ...(category.defaultFulfillmentGroupId
              ? [{ _id: category.defaultFulfillmentGroupId }]
              : []),
          ],
        })
        .exec();
      if (groups.length === 0) continue;

      const manualProducts = await this.productModel
        .countDocuments({
          categoryId: category._id,
          fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
          isActive: true,
        })
        .exec();

      for (const group of groups) {
        if (manualProducts > 0) {
          kept.push({ name: group.name, reason: `${manualProducts} active manual product(s)` });
          continue;
        }
        const [openOrders, otherProducts, otherCategories] = await Promise.all([
          this.orderModel
            .countDocuments({ assignedGroupId: group._id, status: { $nin: CLOSED_ORDER_STATUSES } })
            .exec(),
          this.productModel
            .countDocuments({ fulfillmentGroupId: group._id, categoryId: { $ne: category._id } })
            .exec(),
          this.categoryModel
            .countDocuments({
              _id: { $ne: category._id },
              $or: [
                { defaultFulfillmentGroupId: group._id },
                { _id: { $in: group.assignedCategoryIds } },
              ],
            })
            .exec(),
        ]);
        const servesOthers = otherProducts > 0 || otherCategories > 0;
        if (!servesOthers && openOrders > 0) {
          kept.push({ name: group.name, reason: `${openOrders} open order(s)` });
          continue;
        }

        await this.productModel
          .updateMany(
            { fulfillmentGroupId: group._id, categoryId: category._id },
            { $set: { fulfillmentGroupId: null } },
          )
          .exec();
        await this.categoryModel
          .updateOne(
            { _id: category._id, defaultFulfillmentGroupId: group._id },
            { $set: { defaultFulfillmentGroupId: null } },
          )
          .exec();
        group.assignedCategoryIds = group.assignedCategoryIds.filter((id) => !id.equals(category._id));
        if (group.presetKey === slug) group.presetKey = null;
        if (!servesOthers) {
          // Free the Order Bot and the Telegram chat so both can be used by another group
          group.orderBotId = null;
          group.telegramChatId = `${PENDING_CHAT_PREFIX}archived-${group.id}`;
          group.messageThreadId = null;
          group.isActive = false;
          group.archivedAt = new Date();
          removed.push(group.name);
        }
        await group.save();
      }
    }

    return { removed, kept };
  }

  async createGroup(dto: CreateFulfillmentGroupDto, actor: AuditActorMeta): Promise<FulfillmentGroupView> {
    const categoryIds = [...new Set(dto.assignedCategoryIds ?? [])];
    const productIds = [...new Set(dto.assignedProductIds ?? [])];
    await this.validateBindings(dto.orderBotId, categoryIds, productIds, dto.isActive ?? true);
    let group: FulfillmentGroupDocument;
    try {
      group = await this.groupModel.create({
        name: dto.name,
        orderBotId: dto.orderBotId,
        telegramChatId: dto.telegramChatId,
        messageThreadId: dto.messageThreadId ?? null,
        assignedCategoryIds: categoryIds.map((id) => new Types.ObjectId(id)),
        isActive: dto.isActive ?? true,
      });
    } catch (error) {
      if (this.isDuplicateKey(error)) throw new ConflictException('A fulfillment group already uses this chat and topic');
      throw error;
    }
    if (categoryIds.length > 0) {
      await this.categoryModel
        .updateMany(
          { _id: { $in: categoryIds.map((id) => new Types.ObjectId(id)) } },
          { $set: { defaultFulfillmentGroupId: group._id } },
        )
        .exec();
    }
    if (productIds.length > 0) {
      await this.productModel
        .updateMany(
          { _id: { $in: productIds.map((id) => new Types.ObjectId(id)) } },
          { $set: { fulfillmentGroupId: group._id } },
        )
        .exec();
    }
    const created = await this.getGroupById(group.id);
    await this.auditService.record({
      ...actor,
      action: 'FULFILLMENT_GROUP_CREATED',
      module: 'fulfillment_groups',
      targetId: created.id,
      afterSnapshot: created,
    });
    return created;
  }

  async updateGroup(id: string, dto: UpdateFulfillmentGroupDto, actor: AuditActorMeta): Promise<FulfillmentGroupView> {
    const group = await this.groupModel.findById(id).exec();
    if (!group) throw new NotFoundException('Fulfillment Group not found');
    const before = await this.getGroupById(id);
    const nextOrderBotId =
      dto.orderBotId !== undefined ? dto.orderBotId : (group.orderBotId?.toString() ?? null);
    const nextChatId = dto.telegramChatId ?? group.telegramChatId;
    const isPendingBind = nextChatId.startsWith(PENDING_CHAT_PREFIX);
    const nextIsActive =
      dto.isActive !== undefined ? dto.isActive : (isPendingBind || !nextOrderBotId ? false : group.isActive);
    if (nextIsActive && isPendingBind) {
      throw new BadRequestException('Bind this group in Telegram (/bind) before activating it');
    }
    if (nextIsActive && !nextOrderBotId) {
      throw new BadRequestException('Assign an Order Bot before activating this group');
    }
    const categoryIds = [
      ...new Set(dto.assignedCategoryIds ?? group.assignedCategoryIds.map((value) => value.toString())),
    ];
    const productIds = dto.assignedProductIds !== undefined ? [...new Set(dto.assignedProductIds)] : undefined;
    await this.validateBindings(nextOrderBotId, categoryIds, productIds ?? [], nextIsActive);
    if (dto.name !== undefined) group.name = dto.name.trim();
    if (dto.orderBotId !== undefined) {
      group.orderBotId = dto.orderBotId ? new Types.ObjectId(dto.orderBotId) : null;
    }
    if (dto.telegramChatId !== undefined) group.telegramChatId = dto.telegramChatId;
    if (dto.messageThreadId !== undefined) group.messageThreadId = dto.messageThreadId;
    if (dto.assignedCategoryIds !== undefined) {
      group.assignedCategoryIds = categoryIds.map((value) => new Types.ObjectId(value));
    }
    group.isActive = nextIsActive;
    try {
      await group.save();
    } catch (error) {
      if (this.isDuplicateKey(error)) throw new ConflictException('A fulfillment group already uses this chat and topic');
      throw error;
    }
    if (dto.assignedCategoryIds !== undefined) {
      const catObjIds = categoryIds.map((value) => new Types.ObjectId(value));
      await this.categoryModel
        .updateMany(
          { defaultFulfillmentGroupId: group._id, _id: { $nin: catObjIds } },
          { $set: { defaultFulfillmentGroupId: null } },
        )
        .exec();
      if (catObjIds.length > 0) {
        await this.categoryModel
          .updateMany({ _id: { $in: catObjIds } }, { $set: { defaultFulfillmentGroupId: group._id } })
          .exec();
      }
    }
    if (productIds !== undefined) {
      const prodObjIds = productIds.map((value) => new Types.ObjectId(value));
      await this.productModel
        .updateMany(
          { fulfillmentGroupId: group._id, _id: { $nin: prodObjIds } },
          { $set: { fulfillmentGroupId: null } },
        )
        .exec();
      if (prodObjIds.length > 0) {
        await this.productModel
          .updateMany({ _id: { $in: prodObjIds } }, { $set: { fulfillmentGroupId: group._id } })
          .exec();
      }
    }
    const after = await this.getGroupById(id);
    await this.auditService.record({ ...actor, action: 'FULFILLMENT_GROUP_UPDATED', module: 'fulfillment_groups', targetId: id, beforeSnapshot: before, afterSnapshot: after });
    return after;
  }

  async testGroupPost(id: string, actor: AuditActorMeta): Promise<{ sent: true }> {
    const group = await this.groupModel.findById(id).exec();
    if (!group) throw new NotFoundException('Fulfillment Group not found');
    if (!group.orderBotId || group.telegramChatId.startsWith(PENDING_CHAT_PREFIX)) {
      throw new BadRequestException('Assign an Order Bot and bind this group in Telegram (/bind) first');
    }
    await this.registry.sendTestMessage(
      group.orderBotId.toString(), group.telegramChatId,
      '<b>Order Bot connection test</b>\nThis fulfillment group is ready.', group.messageThreadId,
    );
    await this.auditService.record({ ...actor, action: 'FULFILLMENT_GROUP_TEST_POST', module: 'fulfillment_groups', targetId: id, afterSnapshot: { sent: true } });
    return { sent: true };
  }

  async getSlaStats(id: string): Promise<{ avgClaimMs: number | null; avgCompleteMs: number | null; openCount: number }> {
    if (!(await this.groupModel.exists({ _id: id }))) throw new NotFoundException('Fulfillment Group not found');
    const orders = await this.orderModel.find({ assignedGroupId: id }).select('status claimedAt createdAt updatedAt').lean();
    const claimed = orders.filter((order) => order.claimedAt);
    const completed = claimed.filter((order) => order.status === 'COMPLETED');
    const average = (values: number[]) => values.length ? Math.round(values.reduce((sum, n) => sum + n, 0) / values.length) : null;
    return {
      avgClaimMs: average(claimed.map((order) => order.claimedAt!.getTime() - order.createdAt.getTime())),
      avgCompleteMs: average(completed.map((order) => order.updatedAt.getTime() - order.claimedAt!.getTime())),
      openCount: orders.filter((order) => ['QUEUED_MANUAL', 'IN_PROGRESS_MANUAL'].includes(order.status)).length,
    };
  }

  async resolveGroupAndBotForProduct(
    product: Product,
    category?: Category | null,
  ): Promise<{ group: FulfillmentGroupDocument; bot: OrderBotDocument }> {
    const manualStatus = await this.getManualFulfillmentStatus();
    if (!manualStatus.manualFulfillmentEnabled) {
      throw new ServiceUnavailableException(manualStatus.manualFulfillmentOfflineMessage);
    }

    let group: FulfillmentGroupDocument | null = null;
    let offlineAssignedGroup: FulfillmentGroupDocument | null = null;

    if (product.fulfillmentGroupId) {
      const assigned = await this.groupModel.findById(product.fulfillmentGroupId).exec();
      if (assigned) {
        if (assigned.isActive) {
          group = assigned;
        } else {
          offlineAssignedGroup = assigned;
        }
      }
    }

    if (!group && !offlineAssignedGroup && category?.defaultFulfillmentGroupId) {
      const assigned = await this.groupModel.findById(category.defaultFulfillmentGroupId).exec();
      if (assigned) {
        if (assigned.isActive) {
          group = assigned;
        } else {
          offlineAssignedGroup = assigned;
        }
      }
    }

    if (!group && !offlineAssignedGroup) {
      const assignedGroups = await this.groupModel
        .find({ assignedCategoryIds: product.categoryId })
        .sort({ name: 1 })
        .exec();
      if (assignedGroups.length > 0) {
        const activeMatch = assignedGroups.find((g) => g.isActive);
        if (activeMatch) {
          group = activeMatch;
        } else {
          offlineAssignedGroup = assignedGroups[0]!;
        }
      }
    }

    if (offlineAssignedGroup) {
      throw new ServiceUnavailableException(
        `${offlineAssignedGroup.name} is currently offline. Please check back shortly.`,
      );
    }

    if (!group) {
      const activeGroups = await this.groupModel.find({ isActive: true }).limit(2).exec();
      if (activeGroups.length === 1) group = activeGroups[0];
    }
    if (!group || !group.orderBotId || group.telegramChatId.startsWith(PENDING_CHAT_PREFIX)) {
      throw new BadRequestException('No active Fulfillment Group is configured for this product');
    }
    const bot = await this.botModel.findOne({ _id: group.orderBotId, status: 'ACTIVE' }).exec();
    if (!bot) throw new BadRequestException('The assigned Order Bot is not active');
    return { group, bot };
  }

  /**
   * Lightweight availability check used by the Customer Bot before checkout so customers see
   * immediately when all manual groups or a specific product's manual group is turned off.
   */
  async checkManualProductAvailability(
    productId: string,
  ): Promise<{ available: true } | { available: false; reason: string }> {
    if (!Types.ObjectId.isValid(productId)) {
      return { available: true };
    }
    const product = await this.productModel.findById(productId).exec();
    if (!product || product.fulfillmentMode !== FulfillmentMode.MANUAL_GROUP) {
      return { available: true };
    }
    const category = await this.categoryModel.findById(product.categoryId).exec();
    try {
      await this.resolveGroupAndBotForProduct(product, category);
      return { available: true };
    } catch (err) {
      if (err instanceof ServiceUnavailableException) {
        return { available: false, reason: err.message };
      }
      if (err instanceof BadRequestException) {
        // Group not yet configured/bound (not explicitly turned off); let normal browsing proceed
        // while final checkout still enforces routing.
        return { available: true };
      }
      throw err;
    }
  }

  /**
   * Automatically registers/updates a Telegram fulfillment group for the receiving Order Bot
   * (1 group = 1 Order Bot) and binds its matching Product or Category routing rule.
   */
  async bindTelegramGroup(params: {
    orderBotId: string;
    telegramChatId: string;
    messageThreadId: number | null;
    chatTitle: string;
    actorTelegramId: string;
    explicitSlug?: string | null;
    trigger: 'auto' | 'command';
  }): Promise<{ ok: boolean; html?: string }> {
    const staff = await this.staffModel
      .findOne({
        telegramUserId: params.actorTelegramId,
        isActive: true,
        role: { $in: [StaffRole.SUPER_ADMIN, StaffRole.MANAGER] },
      })
      .lean()
      .exec();

    if (!staff) {
      return params.trigger === 'command'
        ? { ok: false, html: 'Only active Super Admin or Manager staff can bind fulfillment groups.' }
        : { ok: false };
    }

    const bot = await this.botModel.findOne({ _id: params.orderBotId, status: 'ACTIVE' }).exec();
    if (!bot) {
      return params.trigger === 'command'
        ? { ok: false, html: 'This Order Bot is not active in the system.' }
        : { ok: false };
    }

    const threadId = params.messageThreadId ?? null;

    // Priority 1: If this Order Bot was already assigned to a pending preset group in Admin (1 group = 1 bot), bind it directly!
    if (!params.explicitSlug) {
      const preAssignedPending = await this.groupModel
        .find({ orderBotId: bot._id, telegramChatId: new RegExp(`^${PENDING_CHAT_PREFIX}`) })
        .exec();
      if (preAssignedPending.length === 1) {
        const slot = preAssignedPending[0]!;
        slot.telegramChatId = params.telegramChatId;
        slot.messageThreadId = threadId;
        slot.isActive = true;
        try {
          await slot.save();
        } catch (error) {
          if (this.isDuplicateKey(error)) {
            return {
              ok: false,
              html: 'This Telegram group/topic is already bound to another Fulfillment Group.',
            };
          }
          throw error;
        }
        await this.auditService.record({
          staffId: staff._id.toString(),
          staffEmail: staff.email,
          action: 'FULFILLMENT_GROUP_AUTO_BOUND',
          module: 'fulfillment_groups',
          targetId: slot.id,
          afterSnapshot: {
            groupId: slot.id,
            name: slot.name,
            presetKey: slot.presetKey,
            orderBotId: bot.id,
            botUsername: bot.botUsername,
            telegramChatId: slot.telegramChatId,
            messageThreadId: slot.messageThreadId,
            trigger: params.trigger,
            matchedBy: 'preassigned_bot',
          },
        });
        const topicLine = threadId ? `\nTopic ID: <code>${threadId}</code>` : '';
        return {
          ok: true,
          html: [
            '<b>Fulfillment Group Connected</b>',
            `Group: <b>${escapeHtml(slot.name)}</b>`,
            `Chat ID: <code>${escapeHtml(slot.telegramChatId)}</code>${topicLine}`,
            `Order Bot: <b>@${escapeHtml(bot.botUsername)}</b>`,
            'Status: <b>ACTIVE</b> (matched via pre-assigned Order Bot)',
          ].join('\n'),
        };
      }
    }

    const resolved = await this.resolveBindingTarget(params.chatTitle, params.explicitSlug ?? null);
    if (!resolved) {
      const topicLine = params.messageThreadId ? `\nTopic ID: <code>${params.messageThreadId}</code>` : '';
      return {
        ok: false,
        html: [
          '<b>Group detected — target not matched</b>',
          `Group: <b>${escapeHtml(params.chatTitle || 'Untitled')}</b>`,
          `Chat ID: <code>${escapeHtml(params.telegramChatId)}</code>${topicLine}`,
          '',
          'Assign this Order Bot to a group in Admin Panel, or run <code>/bind &lt;category-or-product-slug&gt;</code> (for example: <code>/bind free-fire-top-up</code> or <code>/bind pubg-cn-web</code>).',
        ].join('\n'),
      };
    }

    const displayName = resolved.displayName || params.chatTitle.trim() || resolved.targetName;

    let group =
      (await this.groupModel
        .findOne({ telegramChatId: params.telegramChatId, messageThreadId: threadId })
        .exec()) ??
      (await this.groupModel.findOne({ presetKey: resolved.targetSlug }).exec());

    if (!group) {
      group = await this.groupModel.create({
        name: displayName,
        presetKey: resolved.targetSlug,
        orderBotId: bot._id,
        telegramChatId: params.telegramChatId,
        messageThreadId: threadId,
        assignedCategoryIds: resolved.kind === 'category' ? [resolved.targetId] : [],
        isActive: true,
      });
    } else {
      group.name = displayName;
      group.presetKey = group.presetKey ?? resolved.targetSlug;
      group.orderBotId = bot._id;
      group.telegramChatId = params.telegramChatId;
      group.messageThreadId = threadId;
      group.isActive = true;
      if (
        resolved.kind === 'category' &&
        !group.assignedCategoryIds.some((id) => id.toString() === resolved.targetId.toString())
      ) {
        group.assignedCategoryIds.push(resolved.targetId);
      }
      await group.save();
    }

    if (resolved.kind === 'category') {
      await this.categoryModel
        .updateOne({ _id: resolved.targetId }, { $set: { defaultFulfillmentGroupId: group._id } })
        .exec();
    } else {
      await this.productModel
        .updateOne({ _id: resolved.targetId }, { $set: { fulfillmentGroupId: group._id } })
        .exec();
    }

    await this.auditService.record({
      staffId: staff._id.toString(),
      staffEmail: staff.email,
      action: 'FULFILLMENT_GROUP_AUTO_BOUND',
      module: 'fulfillment_groups',
      targetId: group.id,
      afterSnapshot: {
        groupId: group.id,
        name: group.name,
        orderBotId: bot.id,
        botUsername: bot.botUsername,
        telegramChatId: group.telegramChatId,
        messageThreadId: group.messageThreadId,
        targetKind: resolved.kind,
        targetSlug: resolved.targetSlug,
        trigger: params.trigger,
      },
    });

    const topicLine = threadId ? `\nTopic ID: <code>${threadId}</code>` : '';
    const targetLabel = resolved.kind === 'category' ? 'Category' : 'Product';
    return {
      ok: true,
      html: [
        '<b>Fulfillment Group Connected</b>',
        `Group: <b>${escapeHtml(group.name)}</b>`,
        `Chat ID: <code>${escapeHtml(group.telegramChatId)}</code>${topicLine}`,
        `Order Bot: <b>@${escapeHtml(bot.botUsername)}</b>`,
        `Routed ${targetLabel}: <b>${escapeHtml(resolved.targetName)}</b> (<code>${escapeHtml(resolved.targetSlug)}</code>)`,
      ].join('\n'),
    };
  }

  async describeTelegramGroup(params: {
    orderBotId: string;
    telegramChatId: string;
    messageThreadId: number | null;
    chatTitle: string;
    actorTelegramId: string;
  }): Promise<{ ok: boolean; html?: string }> {
    const staff = await this.staffModel
      .findOne({ telegramUserId: params.actorTelegramId, isActive: true })
      .lean()
      .exec();
    if (!staff) return { ok: false };

    const group = await this.groupModel
      .findOne({ telegramChatId: params.telegramChatId, messageThreadId: params.messageThreadId ?? null })
      .lean()
      .exec();
    const bot = await this.botModel.findById(params.orderBotId).select('botUsername').lean().exec();
    const topicLine = params.messageThreadId ? `\nTopic ID: <code>${params.messageThreadId}</code>` : '';

    if (!group) {
      return {
        ok: true,
        html: [
          '<b>Group Info (Not Bound Yet)</b>',
          `Title: <b>${escapeHtml(params.chatTitle || 'Untitled')}</b>`,
          `Chat ID: <code>${escapeHtml(params.telegramChatId)}</code>${topicLine}`,
          `Bot: <b>@${escapeHtml(bot?.botUsername ?? 'order-bot')}</b>`,
          'Send <code>/bind</code> to auto-bind this group.',
        ].join('\n'),
      };
    }

    const [boundProducts, boundCategories] = await Promise.all([
      this.productModel.find({ fulfillmentGroupId: group._id }).select('name slug').lean().exec(),
      this.categoryModel
        .find({
          $or: [{ defaultFulfillmentGroupId: group._id }, { _id: { $in: group.assignedCategoryIds } }],
        })
        .select('name slug')
        .lean()
        .exec(),
    ]);

    const routes: string[] = [
      ...boundCategories.map((c) => `Category: ${escapeHtml(c.name)} (<code>${escapeHtml(c.slug)}</code>)`),
      ...boundProducts.map((p) => `Product: ${escapeHtml(p.name)} (<code>${escapeHtml(p.slug)}</code>)`),
    ];

    return {
      ok: true,
      html: [
        '<b>Fulfillment Group Status</b>',
        `Name: <b>${escapeHtml(group.name)}</b> (${group.isActive ? 'ACTIVE' : 'INACTIVE'})`,
        `Chat ID: <code>${escapeHtml(group.telegramChatId)}</code>${topicLine}`,
        `Order Bot: <b>@${escapeHtml(bot?.botUsername ?? 'order-bot')}</b>`,
        routes.length > 0 ? `Routes:\n- ${routes.join('\n- ')}` : 'Routes: <i>None linked yet</i>',
      ].join('\n'),
    };
  }

  private async resolveBindingTarget(
    chatTitle: string,
    explicitSlug: string | null,
  ): Promise<{
    kind: 'product' | 'category';
    targetId: Types.ObjectId;
    targetSlug: string;
    targetName: string;
    displayName?: string;
  } | null> {
    if (explicitSlug) {
      const slug = explicitSlug.trim().toLowerCase();
      const prod = await this.productModel.findOne({ slug }).select('_id slug name').lean().exec();
      if (prod) return { kind: 'product', targetId: prod._id, targetSlug: prod.slug, targetName: prod.name };
      const cat = await this.categoryModel.findOne({ slug }).select('_id slug name').lean().exec();
      if (cat) return { kind: 'category', targetId: cat._id, targetSlug: cat.slug, targetName: cat.name };
      return null;
    }

    const rule = matchGroupRoutingRule(chatTitle);
    if (rule) {
      if (rule.targetKind === 'product') {
        const prod = await this.productModel.findOne({ slug: rule.targetSlug }).select('_id slug name').lean().exec();
        if (prod) {
          return {
            kind: 'product',
            targetId: prod._id,
            targetSlug: prod.slug,
            targetName: prod.name,
            displayName: rule.displayName,
          };
        }
      } else {
        const cat = await this.categoryModel.findOne({ slug: rule.targetSlug }).select('_id slug name').lean().exec();
        if (cat) {
          return {
            kind: 'category',
            targetId: cat._id,
            targetSlug: cat.slug,
            targetName: cat.name,
            displayName: rule.displayName,
          };
        }
      }
    }

    const normalizedTitle = normalizeGroupTitle(chatTitle);
    if (!normalizedTitle) return null;

    const [categories, products] = await Promise.all([
      this.categoryModel.find({ isActive: true }).select('_id slug name').lean().exec(),
      this.productModel.find({ isActive: true }).select('_id slug name').lean().exec(),
    ]);
    const catMatch = categories.find(
      (c) =>
        !RETIRED_GROUP_CATEGORY_SLUGS.includes(c.slug) &&
        (normalizeGroupTitle(c.name) === normalizedTitle || normalizeGroupTitle(c.slug) === normalizedTitle),
    );
    if (catMatch) {
      return { kind: 'category', targetId: catMatch._id, targetSlug: catMatch.slug, targetName: catMatch.name };
    }
    const prodMatch = products.find(
      (p) => normalizeGroupTitle(p.name) === normalizedTitle || normalizeGroupTitle(p.slug) === normalizedTitle,
    );
    if (prodMatch) {
      return { kind: 'product', targetId: prodMatch._id, targetSlug: prodMatch.slug, targetName: prodMatch.name };
    }
    return null;
  }

  private async validateBindings(
    botId: string | null,
    categoryIds: string[],
    productIds: string[],
    isActive: boolean,
  ): Promise<void> {
    if (botId) {
      const bot = await this.botModel.findById(botId).exec();
      if (!bot) throw new BadRequestException('Order Bot does not exist');
      if (isActive && bot.status !== 'ACTIVE') {
        throw new BadRequestException('An active group requires an active Order Bot');
      }
    } else if (isActive) {
      throw new BadRequestException('An active group requires an active Order Bot');
    }
    if (categoryIds.length) {
      const count = await this.categoryModel.countDocuments({ _id: { $in: categoryIds } });
      if (count !== new Set(categoryIds).size) throw new BadRequestException('One or more categories do not exist');
    }
    if (productIds.length) {
      const count = await this.productModel.countDocuments({ _id: { $in: productIds } });
      if (count !== new Set(productIds).size) throw new BadRequestException('One or more products do not exist');
    }
  }

  private toView(
    doc: FulfillmentGroupDocument,
    botName: string | null,
    assignedProductIds: string[] = [],
  ): FulfillmentGroupView {
    return {
      id: doc.id,
      name: doc.name,
      presetKey: doc.presetKey ?? null,
      orderBotId: doc.orderBotId ? doc.orderBotId.toString() : null,
      orderBotName: botName,
      telegramChatId: doc.telegramChatId,
      isTelegramBound: !doc.telegramChatId.startsWith(PENDING_CHAT_PREFIX),
      messageThreadId: doc.messageThreadId,
      assignedCategoryIds: doc.assignedCategoryIds.map((id) => id.toString()),
      assignedProductIds,
      isActive: doc.isActive,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  private isDuplicateKey(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
  }
}
