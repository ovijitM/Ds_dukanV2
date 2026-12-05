import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AuditActorMeta, AuditService } from '../../audit/audit.service';
import { Category, CategoryDocument } from '../../catalog/schemas/category.schema';
import { Product, ProductDocument } from '../../catalog/schemas/product.schema';
import { Order, OrderDocument } from '../../orders/schemas/order.schema';
import { CreateFulfillmentGroupDto, UpdateFulfillmentGroupDto } from '@dsdukan/shared';
import { OrderBotRegistryService } from './order-bot-registry.service';
import { FulfillmentGroup, FulfillmentGroupDocument } from './schemas/fulfillment-group.schema';
import { OrderBot, OrderBotDocument } from './schemas/order-bot.schema';

export interface FulfillmentGroupView {
  id: string;
  name: string;
  orderBotId: string;
  orderBotName: string | null;
  telegramChatId: string;
  messageThreadId: number | null;
  assignedCategoryIds: string[];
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
    @InjectModel(Order.name) private readonly orderModel: Model<OrderDocument>,
    private readonly registry: OrderBotRegistryService,
    private readonly auditService: AuditService,
  ) {}

  async listGroups(): Promise<FulfillmentGroupView[]> {
    const groups = await this.groupModel.find().sort({ name: 1 }).exec();
    const botIds = [...new Set(groups.map((group) => group.orderBotId.toString()))];
    const bots = await this.botModel.find({ _id: { $in: botIds } }).select('_id name').lean();
    const names = new Map(bots.map((bot) => [bot._id.toString(), bot.name]));
    return groups.map((group) => this.toView(group, names.get(group.orderBotId.toString()) ?? null));
  }

  async getGroupById(id: string): Promise<FulfillmentGroupView> {
    const doc = await this.groupModel.findById(id).exec();
    if (!doc) throw new NotFoundException('Fulfillment Group not found');
    const bot = await this.botModel.findById(doc.orderBotId).select('name').lean();
    return this.toView(doc, bot?.name ?? null);
  }

  async createGroup(dto: CreateFulfillmentGroupDto, actor: AuditActorMeta): Promise<FulfillmentGroupView> {
    await this.validateBindings(dto.orderBotId, dto.assignedCategoryIds ?? [], dto.isActive ?? true);
    let group: FulfillmentGroupDocument;
    try {
      group = await this.groupModel.create({
        ...dto,
        messageThreadId: dto.messageThreadId ?? null,
        assignedCategoryIds: (dto.assignedCategoryIds ?? []).map((id) => new Types.ObjectId(id)),
      });
    } catch (error) {
      if (this.isDuplicateKey(error)) throw new ConflictException('A fulfillment group already uses this chat and topic');
      throw error;
    }
    const view = this.toView(group, null);
    await this.auditService.record({ ...actor, action: 'FULFILLMENT_GROUP_CREATED', module: 'fulfillment_groups', targetId: view.id, afterSnapshot: view });
    return this.getGroupById(view.id);
  }

  async updateGroup(id: string, dto: UpdateFulfillmentGroupDto, actor: AuditActorMeta): Promise<FulfillmentGroupView> {
    const group = await this.groupModel.findById(id).exec();
    if (!group) throw new NotFoundException('Fulfillment Group not found');
    const before = await this.getGroupById(id);
    const orderBotId = dto.orderBotId ?? group.orderBotId.toString();
    const categoryIds = dto.assignedCategoryIds ?? group.assignedCategoryIds.map((value) => value.toString());
    await this.validateBindings(orderBotId, categoryIds, dto.isActive ?? group.isActive);
    if (dto.name !== undefined) group.name = dto.name.trim();
    if (dto.orderBotId !== undefined) group.orderBotId = new Types.ObjectId(dto.orderBotId);
    if (dto.telegramChatId !== undefined) group.telegramChatId = dto.telegramChatId;
    if (dto.messageThreadId !== undefined) group.messageThreadId = dto.messageThreadId;
    if (dto.assignedCategoryIds !== undefined) group.assignedCategoryIds = dto.assignedCategoryIds.map((value) => new Types.ObjectId(value));
    if (dto.isActive !== undefined) group.isActive = dto.isActive;
    try {
      await group.save();
    } catch (error) {
      if (this.isDuplicateKey(error)) throw new ConflictException('A fulfillment group already uses this chat and topic');
      throw error;
    }
    const after = await this.getGroupById(id);
    await this.auditService.record({ ...actor, action: 'FULFILLMENT_GROUP_UPDATED', module: 'fulfillment_groups', targetId: id, beforeSnapshot: before, afterSnapshot: after });
    return after;
  }

  async testGroupPost(id: string, actor: AuditActorMeta): Promise<{ sent: true }> {
    const group = await this.groupModel.findById(id).exec();
    if (!group) throw new NotFoundException('Fulfillment Group not found');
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
    let group: FulfillmentGroupDocument | null = null;
    if (product.fulfillmentGroupId) group = await this.groupModel.findOne({ _id: product.fulfillmentGroupId, isActive: true }).exec();
    if (!group && category?.defaultFulfillmentGroupId) {
      group = await this.groupModel.findOne({ _id: category.defaultFulfillmentGroupId, isActive: true }).exec();
    }
    if (!group) {
      group = await this.groupModel.findOne({ assignedCategoryIds: product.categoryId, isActive: true }).sort({ name: 1 }).exec();
    }
    if (!group) {
      const activeGroups = await this.groupModel.find({ isActive: true }).limit(2).exec();
      if (activeGroups.length === 1) group = activeGroups[0];
    }
    if (!group) throw new BadRequestException('No active Fulfillment Group is configured for this product');
    const bot = await this.botModel.findOne({ _id: group.orderBotId, status: 'ACTIVE' }).exec();
    if (!bot) throw new BadRequestException('The assigned Order Bot is not active');
    return { group, bot };
  }

  private async validateBindings(botId: string, categoryIds: string[], isActive: boolean): Promise<void> {
    const bot = await this.botModel.findById(botId).exec();
    if (!bot) throw new BadRequestException('Order Bot does not exist');
    if (isActive && bot.status !== 'ACTIVE') throw new BadRequestException('An active group requires an active Order Bot');
    if (categoryIds.length) {
      const count = await this.categoryModel.countDocuments({ _id: { $in: categoryIds } });
      if (count !== new Set(categoryIds).size) throw new BadRequestException('One or more categories do not exist');
    }
  }

  private toView(doc: FulfillmentGroupDocument, botName: string | null): FulfillmentGroupView {
    return {
      id: doc.id,
      name: doc.name,
      orderBotId: doc.orderBotId.toString(),
      orderBotName: botName,
      telegramChatId: doc.telegramChatId,
      messageThreadId: doc.messageThreadId,
      assignedCategoryIds: doc.assignedCategoryIds.map((id) => id.toString()),
      isActive: doc.isActive,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  private isDuplicateKey(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
  }
}
