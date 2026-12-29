import {
  CustomerInfoPromptType,
  FulfillmentMode,
  OrderStatus,
  StaffRole,
  compareUsdt,
} from '@dsdukan/shared';
import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { InlineKeyboard, GrammyError } from 'grammy';
import Redis from 'ioredis';
import { Model } from 'mongoose';
import { AesGcmService } from '../../common/crypto/aes-gcm.service';
import { fromDecimal128 } from '../../common/db/decimal128.util';
import { REDIS_CLIENT } from '../../common/redis/redis.module';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import { FulfillmentGroupsService } from '../bots/order-bots/fulfillment-groups.service';
import {
  getGroupRoutingRuleBySlug,
  matchGroupRoutingRule,
  pubgMobileLoginQrGroup,
} from '../bots/order-bots/groups';
import type { GroupFailureAction, GroupRoutingRule } from '../bots/order-bots/groups/group-profile.types';
import { OrderBotRegistryService } from '../bots/order-bots/order-bot-registry.service';
import { CUSTOMER_COPY } from '../notifications/customer-copy';
import { NotificationsService } from '../notifications/notifications.service';
import { OrdersService } from '../orders/orders.service';
import { Order, OrderDocument } from '../orders/schemas/order.schema';
import { SettingsService } from '../settings/settings.service';
import { PublicStaff, StaffService } from '../staff/staff.service';
import { User, UserDocument } from '../users/schemas/user.schema';
import { FulfillmentQueueService } from './fulfillment-queue.service';
import {
  AuthorizedClaimerResult,
  CustomerInfoFulfillmentFlow,
  MANAGER_ROLES,
  ManualActionResult,
  OrderCardContext,
  QrLoginFulfillmentFlow,
  WHITELISTED_ROLES,
  buildActiveOrderKeyboard,
  buildClaimKeyboard,
  customPromptRedisKey,
  extractRegionFromProductName,
  failReasonRedisKey,
  isQrLoginProduct,
  orderDisplayNumber,
  parsePendingPrompt,
  qrUploadRedisKey,
  renderCredentialsHtml,
  renderOrderCardHtml,
} from './manual';

export type { ManualActionResult };

@Injectable()
export class ManualFulfillmentService {
  private readonly qrFlow: QrLoginFulfillmentFlow;
  private readonly infoFlow: CustomerInfoFulfillmentFlow;

  constructor(
    @InjectModel(Order.name) private readonly orderModel: Model<OrderDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly registry: OrderBotRegistryService,
    private readonly groups: FulfillmentGroupsService,
    private readonly orders: OrdersService,
    private readonly staff: StaffService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly queue: FulfillmentQueueService,
    private readonly audit: AuditService,
    private readonly aes: AesGcmService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {
    this.qrFlow = new QrLoginFulfillmentFlow({
      orderModel: this.orderModel,
      userModel: this.userModel,
      registry: this.registry,
      settings: this.settings,
      notifications: this.notifications,
      queue: this.queue,
      redis: this.redis,
      authorizeClaimer: (botId, staffTgId, orderId) =>
        this.authorizeClaimer(botId, staffTgId, orderId),
      clearPendingStaffInputKeys: (botId, staffTgId) =>
        this.clearPendingStaffInputKeys(botId, staffTgId),
      refreshGroupCard: (order, note, deepLink) => this.refreshGroupCard(order, note, deepLink),
      notifyAssignedOperatorDm: (order, html, kind) =>
        this.notifyAssignedOperatorDm(order, html, kind),
    });

    this.infoFlow = new CustomerInfoFulfillmentFlow({
      orderModel: this.orderModel,
      userModel: this.userModel,
      settings: this.settings,
      notifications: this.notifications,
      queue: this.queue,
      aes: this.aes,
      redis: this.redis,
      authorizeClaimer: (botId, staffTgId, orderId) =>
        this.authorizeClaimer(botId, staffTgId, orderId),
      clearPendingStaffInputKeys: (botId, staffTgId) =>
        this.clearPendingStaffInputKeys(botId, staffTgId),
      getSensitiveInputs: (order) => this.getSensitiveInputs(order),
      refreshGroupCard: (order, note, deepLink) => this.refreshGroupCard(order, note, deepLink),
    });
  }

  async dispatchManualOrder(orderId: string): Promise<void> {
    const order = await this.orderModel.findById(orderId).exec();
    if (
      !order ||
      order.status !== OrderStatus.QUEUED_MANUAL ||
      order.fulfillmentMode !== FulfillmentMode.MANUAL_GROUP
    ) {
      return;
    }
    const group = await this.groups.getGroupById(order.assignedGroupId?.toString() ?? '');
    const runtime = this.registry.getRuntimeBot(order.assignedOrderBotId?.toString() ?? '');
    if (!runtime) throw new Error('Assigned Order Bot runtime is unavailable');
    const cardContext = await this.loadCardContext(order, group.name);
    const html = renderOrderCardHtml(order, cardContext);
    const isReplyOnly = Boolean(cardContext.groupProfile?.replyOnlyActions);
    const message = await runtime.bot.api.sendMessage(group.telegramChatId, html, {
      parse_mode: 'HTML',
      ...(isReplyOnly ? {} : { reply_markup: buildClaimKeyboard(order.id) }),
      ...(group.messageThreadId ? { message_thread_id: group.messageThreadId } : {}),
    });
    await this.orderModel
      .updateOne(
        { _id: order._id, status: OrderStatus.QUEUED_MANUAL },
        { $set: { groupMessageId: message.message_id } },
      )
      .exec();
  }

  async handleClaimCallback(
    botId: string,
    staffTgId: string,
    actorLabel: string,
    orderId: string,
  ): Promise<ManualActionResult> {
    const staff = await this.staff.findActiveByTelegramUserId(staffTgId);
    if (!staff || !WHITELISTED_ROLES.has(staff.role)) {
      return { ok: false, alert: 'This Telegram account is not authorized.' };
    }

    // Enforce 1 active claimed order at a time per worker.
    const existingActive = await this.orderModel
      .findOne({
        claimedByOperatorTelegramId: staffTgId,
        status: OrderStatus.IN_PROGRESS_MANUAL,
        _id: { $ne: orderId },
      })
      .select('orderCode globalOrderNumber')
      .lean()
      .exec();
    if (existingActive) {
      const activeRef = existingActive.globalOrderNumber
        ? `#${existingActive.globalOrderNumber}`
        : existingActive.orderCode;
      return {
        ok: false,
        alert: `You already have an active claimed order (${activeRef}). Complete or release it before claiming another.`,
      };
    }

    const claimedAt = new Date();
    const resolvedActor = actorLabel.trim() || staff.name;
    const order = await this.orderModel
      .findOneAndUpdate(
        {
          _id: orderId,
          assignedOrderBotId: botId,
          status: OrderStatus.QUEUED_MANUAL,
          claimedByOperatorTelegramId: null,
        },
        {
          $set: {
            status: OrderStatus.IN_PROGRESS_MANUAL,
            claimedByOperatorTelegramId: staffTgId,
            claimedByStaffId: staff.id,
            claimedByActorLabel: resolvedActor,
            claimedAt,
            slaPausedDurationMs: 0,
          },
          $push: {
            statusTimeline: {
              status: OrderStatus.IN_PROGRESS_MANUAL,
              actor: `staff:${staff.id}`,
              note: `Claimed by ${resolvedActor} from Order Bot group`,
              at: claimedAt,
            },
          },
        },
        { new: true },
      )
      .exec();
    if (!order) return { ok: false, alert: 'Order is already claimed or belongs to another Order Bot.' };

    const options = await this.settings.getSettings();
    await this.queue.enqueueManualSlaWarning(
      order.id,
      options.manualSlaMinutes * 60_000,
      claimedAt.getTime(),
    );
    const groupName = order.assignedGroupId
      ? (await this.groups.getGroupById(order.assignedGroupId.toString())).name
      : '';
    const cardContext = await this.loadCardContext(order, groupName);
    const groupProfile = cardContext.groupProfile ?? null;

    await this.syncCustomerStatusCard(order, 'An operator has started processing your order.');

    // Individual group claim hook (e.g., TikTok Coin Login sends Admin-configured @username to customer)
    if (groupProfile?.buildCustomerClaimNotice) {
      const claimNoticeHtml = groupProfile.buildCustomerClaimNotice({
        orderCode: order.orderCode,
        productName: cardContext.productName,
        packageName: cardContext.packageName,
        operatorLabel: resolvedActor,
        tiktokContactUsername: options.tiktokContactUsername,
      });
      if (claimNoticeHtml) {
        const buyer = await this.userModel
          .findById(order.userId)
          .select('telegramId')
          .lean()
          .exec();
        if (buyer?.telegramId) {
          await this.notifications
            .enqueueCustomerMessage({
              chatId: buyer.telegramId,
              html: claimNoticeHtml,
              jobId: `ord_claim_notice_${order.id}_${claimedAt.getTime()}`,
              metadata: {
                kind: 'ORDER_CLAIM_CONTACT_NOTICE',
                orderId: order.id,
                userId: order.userId.toString(),
              },
            })
            .catch(() => undefined);
        }
      }
    }

    const credentials = this.getSensitiveInputs(order);
    if (!credentials) {
      await this.refreshGroupCard(order);
      return { ok: true, alert: 'Order claimed. Locked to you until completed or released.' };
    }
    const sent = await this.sendCredentials(order, staffTgId, credentials, groupProfile);
    if (sent.ok) {
      await this.refreshGroupCard(order, 'Private login credentials sent to operator DM.');
      return { ok: true, alert: 'Order claimed. Credentials sent privately.' };
    }
    await this.refreshGroupCard(
      order,
      `Open Order Bot DM to view private credentials for ${resolvedActor}.`,
      sent.deepLink,
    );
    return sent;
  }

  async handleCredentialDeepLinkStart(
    botId: string,
    userTgId: string,
    orderId: string,
  ): Promise<{ ok: boolean; html?: string; alert?: string }> {
    const order = await this.orderModel.findOne({ _id: orderId, assignedOrderBotId: botId }).exec();
    if (!order) return { ok: false, alert: 'Order not found.' };
    if (order.claimedByOperatorTelegramId !== userTgId) {
      return { ok: false, alert: 'This order is locked by another operator.' };
    }
    const credentials = this.getSensitiveInputs(order);
    if (!credentials) return { ok: false, alert: 'No private credentials are available.' };
    const groupName = order.assignedGroupId
      ? (await this.groups.getGroupById(order.assignedGroupId.toString())).name
      : '';
    const cardContext = await this.loadCardContext(order, groupName);
    return {
      ok: true,
      html: renderCredentialsHtml(order.orderCode, credentials, cardContext.groupProfile),
    };
  }

  async handleDirectOtpRequest(
    botId: string,
    staffTgId: string,
    orderId: string,
    isResend: boolean,
  ): Promise<ManualActionResult> {
    const auth = await this.authorizeClaimer(botId, staffTgId, orderId);
    if (!auth.ok || !auth.order) return auth;
    const groupName = auth.order.assignedGroupId
      ? (await this.groups.getGroupById(auth.order.assignedGroupId.toString())).name
      : '';
    const cardContext = await this.loadCardContext(auth.order, groupName);
    const profile = cardContext.groupProfile;
    const prompt = isResend
      ? (profile?.otpResendPrompt ??
        'Your previous OTP code expired. Please send a new OTP code to continue your order.')
      : (profile?.otpInitialPrompt ??
        'Please send your login OTP code to continue your order.');
    return this.infoFlow.handleRequestInfoPreset(
      botId,
      staffTgId,
      orderId,
      CustomerInfoPromptType.OTP,
      prompt,
    );
  }

  async handleGroupFailureAction(
    botId: string,
    staffTgId: string,
    orderId: string,
    action: GroupFailureAction,
  ): Promise<ManualActionResult> {
    const auth = await this.authorizeClaimer(botId, staffTgId, orderId);
    if (!auth.ok || !auth.order) return auth;
    const groupName = auth.order.assignedGroupId
      ? (await this.groups.getGroupById(auth.order.assignedGroupId.toString())).name
      : '';
    const cardContext = await this.loadCardContext(auth.order, groupName);
    const reason =
      cardContext.groupProfile?.resolveFailureReason(action) ??
      (action === 'wrong_input'
        ? 'Wrong UID / Account ID'
        : action === 'price_higher'
          ? 'Account store price is higher than expected'
          : action === 'scan_failed'
            ? 'QR scan failed or customer did not respond'
            : 'Order processing error');
    return this.handleFailAndRefundCallback(botId, staffTgId, orderId, reason);
  }

  // --- Customer OTP / Info & SLA Timers (delegated to manual/customer-info.flow.ts) ---

  handleRequestInfoPreset(
    botId: string,
    staffTgId: string,
    orderId: string,
    promptType: CustomerInfoPromptType,
    customPrompt?: string,
  ): Promise<ManualActionResult> {
    return this.infoFlow.handleRequestInfoPreset(botId, staffTgId, orderId, promptType, customPrompt);
  }

  submitCustomerInfoReply(
    userId: string,
    orderId: string,
    replyText: string,
  ): Promise<{ orderCode: string }> {
    return this.infoFlow.submitCustomerInfoReply(userId, orderId, replyText);
  }

  beginCustomInfoPrompt(
    botId: string,
    staffTgId: string,
    orderId: string,
    promptMessageId?: number,
  ): Promise<ManualActionResult & { orderCode?: string }> {
    return this.infoFlow.beginCustomInfoPrompt(botId, staffTgId, orderId, promptMessageId);
  }

  setCustomPromptMessageId(
    botId: string,
    staffTgId: string,
    promptMessageId: number,
    promptChatId?: string | number | null,
  ): Promise<void> {
    return this.infoFlow.setCustomPromptMessageId(botId, staffTgId, promptMessageId, promptChatId);
  }

  handleCustomPromptText(
    botId: string,
    staffTgId: string,
    text: string,
  ): Promise<(ManualActionResult & { promptMessageId?: number | null }) | null> {
    return this.infoFlow.handleCustomPromptText(botId, staffTgId, text);
  }

  processSlaWarningJob(orderId: string, now?: Date): Promise<void> {
    return this.infoFlow.processSlaWarningJob(orderId, now);
  }

  processOtpReminderJob(orderId: string, requestedAtMs: number): Promise<void> {
    return this.infoFlow.processOtpReminderJob(orderId, requestedAtMs);
  }

  processOtpTimeoutJob(orderId: string, requestedAtMs: number): Promise<void> {
    return this.infoFlow.processOtpTimeoutJob(orderId, requestedAtMs);
  }

  // --- Multi-Step QR Login Flow (delegated to manual/qr-login.flow.ts) ---

  beginQrPhotoUpload(
    botId: string,
    staffTgId: string,
    orderId: string,
    promptMessageId?: number,
  ): Promise<ManualActionResult & { orderLabel?: string }> {
    return this.qrFlow.beginQrPhotoUpload(botId, staffTgId, orderId, promptMessageId);
  }

  setQrUploadPromptMessageId(
    botId: string,
    staffTgId: string,
    promptMessageId: number,
    promptChatId?: string | number | null,
  ): Promise<void> {
    return this.qrFlow.setQrUploadPromptMessageId(botId, staffTgId, promptMessageId, promptChatId);
  }

  getPendingQrUploadOrderId(botId: string, staffTgId: string): Promise<string | null> {
    return this.qrFlow.getPendingQrUploadOrderId(botId, staffTgId);
  }

  handleOperatorQrPhotoFileId(
    botId: string,
    staffTgId: string,
    fileId: string,
  ): Promise<(ManualActionResult & { promptMessageId?: number | null }) | null> {
    return this.qrFlow.handleOperatorQrPhotoFileId(botId, staffTgId, fileId);
  }

  submitOperatorQrPhoto(
    botId: string,
    staffTgId: string,
    photoBase64: string,
    explicitOrderId?: string,
  ): Promise<ManualActionResult> {
    return this.qrFlow.submitOperatorQrPhoto(botId, staffTgId, photoBase64, explicitOrderId);
  }

  handleCustomerQrScanDone(
    userId: string,
    orderId: string,
  ): Promise<{ orderCode: string; orderLabel: string }> {
    return this.qrFlow.handleCustomerQrScanDone(userId, orderId);
  }

  handleCustomerQrExpired(
    userId: string,
    orderId: string,
  ): Promise<{ orderCode: string; orderLabel: string }> {
    return this.qrFlow.handleCustomerQrExpired(userId, orderId);
  }

  // --- Failure Reasons, Release, Complete, Reassign & 2-Way Sync ---

  async beginFailReasonPrompt(
    botId: string,
    staffTgId: string,
    orderId: string,
    promptMessageId?: number,
  ): Promise<ManualActionResult & { orderLabel?: string }> {
    const auth = await this.authorizeClaimer(botId, staffTgId, orderId);
    if (!auth.ok || !auth.order) return auth;
    await this.clearPendingStaffInputKeys(botId, staffTgId);
    await this.redis.set(
      failReasonRedisKey(botId, staffTgId),
      JSON.stringify({ orderId, promptMessageId: promptMessageId ?? null }),
      'EX',
      600,
    );
    return { ok: true, orderLabel: orderDisplayNumber(auth.order) };
  }

  async setFailReasonPromptMessageId(
    botId: string,
    staffTgId: string,
    promptMessageId: number,
    promptChatId?: string | number | null,
  ): Promise<void> {
    const key = failReasonRedisKey(botId, staffTgId);
    const parsed = parsePendingPrompt(await this.redis.get(key));
    if (!parsed) return;
    await this.redis.set(
      key,
      JSON.stringify({ ...parsed, promptMessageId, promptChatId: promptChatId ?? parsed.promptChatId ?? null }),
      'EX',
      600,
    );
  }

  async handleFailReasonText(
    botId: string,
    staffTgId: string,
    text: string,
  ): Promise<(ManualActionResult & { promptMessageId?: number | null }) | null> {
    const key = failReasonRedisKey(botId, staffTgId);
    const parsed = parsePendingPrompt(await this.redis.get(key));
    if (!parsed) return null;
    await this.redis.del(key);
    const cleaned = text.trim();
    if (!cleaned) {
      return {
        ok: false,
        alert: 'Failure reason cannot be empty.',
        promptMessageId: parsed.promptMessageId,
      };
    }
    const res = await this.handleFailAndRefundCallback(
      botId,
      staffTgId,
      parsed.orderId,
      cleaned.slice(0, 300),
    );
    return { ...res, promptMessageId: parsed.promptMessageId };
  }

  async listReassignCandidates(
    botId: string,
    actorTgId: string,
    orderId: string,
  ): Promise<ManualActionResult & { candidates?: Array<{ id: string; name: string; role: StaffRole }> }> {
    const actor = await this.staff.findActiveByTelegramUserId(actorTgId);
    if (!actor || !MANAGER_ROLES.has(actor.role)) {
      return { ok: false, alert: 'Only managers can reassign orders.' };
    }
    const order = await this.orderModel.findOne({ _id: orderId, assignedOrderBotId: botId }).exec();
    if (!order) return { ok: false, alert: 'Order not found for this Order Bot.' };
    if (![OrderStatus.QUEUED_MANUAL, OrderStatus.IN_PROGRESS_MANUAL].includes(order.status)) {
      return { ok: false, alert: 'Only open manual orders can be reassigned.' };
    }
    const candidates = await this.orders.listAssignableStaff();
    return { ok: true, candidates };
  }

  async restoreGroupCard(botId: string, staffTgId: string, orderId: string): Promise<ManualActionResult> {
    const actor = await this.staff.findActiveByTelegramUserId(staffTgId);
    if (!actor || !WHITELISTED_ROLES.has(actor.role)) {
      return { ok: false, alert: 'This Telegram account is not authorized.' };
    }
    await this.clearPendingStaffInputKeys(botId, staffTgId);
    const order = await this.orderModel.findOne({ _id: orderId, assignedOrderBotId: botId }).exec();
    if (!order) return { ok: false, alert: 'Order not found for this Order Bot.' };
    await this.refreshGroupCard(order);
    return { ok: true };
  }

  async handleReleaseCallback(botId: string, staffTgId: string, orderId: string): Promise<ManualActionResult> {
    const auth = await this.authorizeClaimer(botId, staffTgId, orderId);
    if (!auth.ok || !auth.order) return auth;
    await this.clearPendingStaffInputKeys(botId, staffTgId);
    const order = auth.order;
    order.status = OrderStatus.QUEUED_MANUAL;
    order.claimedByOperatorTelegramId = null;
    order.claimedByStaffId = null;
    order.claimedByActorLabel = null;
    order.claimedAt = null;
    order.qrStatus = 'NONE';
    order.awaitingCustomerInfo = false;
    order.customerInfoRequestedAt = null;
    order.customerInfoPromptType = null;
    order.slaPausedDurationMs = 0;
    order.slaWarnedAt = null;
    order.statusTimeline.push({
      status: OrderStatus.QUEUED_MANUAL,
      actor: `staff:${auth.staff!.id}`,
      note: 'Released for another operator',
      at: new Date(),
    });
    await order.save();
    await this.syncCustomerStatusCard(
      order,
      'Your order is back in queue and will be picked up shortly.',
    );
    await this.refreshGroupCard(order);
    return { ok: true, alert: 'Order released.' };
  }

  /** Refreshes an order's Telegram group card in-place when updated from Admin Panel or OrdersService. */
  async syncGroupCardByOrderId(orderId: string, note?: string): Promise<void> {
    const order = await this.orderModel.findById(orderId).exec();
    if (!order) {
      return;
    }
    if (order.status === OrderStatus.IN_PROGRESS_MANUAL) {
      await this.syncCustomerStatusCard(order, 'An operator has started processing your order.');
    } else if (order.status === OrderStatus.QUEUED_MANUAL) {
      await this.syncCustomerStatusCard(order);
    }
    if (!order.groupMessageId || !order.assignedGroupId || !order.assignedOrderBotId) {
      return;
    }
    await this.refreshGroupCard(order, note);
  }

  /**
   * Handles reply-only group actions (e.g. PUBG CN Web / Razer):
   * - Staff replies or sends direct message "1" -> claims the order.
   * - Staff replies or sends "+10" / "+20" / "+<int>" (or "done") -> completes the order.
   * - Staff replies or sends "can't" -> cancels and refunds the order.
   * Returns null if the message does not match a command keyword or target an active reply-only order.
   */
  async handleGroupOrderReply(
    botId: string,
    chatId: string,
    replyToMessageId: number | null,
    staffTgId: string,
    actorLabel: string,
    rawText: string,
    messageThreadId?: number | null,
  ): Promise<ManualActionResult | null> {
    const trimmed = rawText.trim();
    if (!trimmed) return null;

    const isClaim = /^1$/.test(trimmed);
    const isPlusInteger = /^\+\d+(?:[\s!.,✅]*$|\s)/.test(trimmed);
    const isDone = isPlusInteger || /^done(?:\b|[!.✅\s]*$)/i.test(trimmed);
    const isCant = /^can['’`]?t(?:\b|[!.❌\s]*$)/i.test(trimmed);
    if (!isClaim && !isDone && !isCant) {
      return null;
    }

    let order: OrderDocument | null = null;
    if (typeof replyToMessageId === 'number') {
      const repliedOrder = await this.orderModel
        .findOne({
          assignedOrderBotId: botId,
          groupMessageId: replyToMessageId,
        })
        .exec();
      if (repliedOrder) {
        if (
          repliedOrder.status !== OrderStatus.QUEUED_MANUAL &&
          repliedOrder.status !== OrderStatus.IN_PROGRESS_MANUAL
        ) {
          return null;
        }
        order = repliedOrder;
      }
    }

    if (!order) {
      let groupFilter: Record<string, unknown> = {};
      if (typeof this.groups.findActiveGroupByBotAndChatId === 'function') {
        const matchedGroup = await this.groups.findActiveGroupByBotAndChatId(
          botId,
          chatId,
          messageThreadId,
        );
        if (!matchedGroup) return null;
        groupFilter = { assignedGroupId: matchedGroup.id };
      }
      if (isClaim) {
        order = await this.orderModel
          .findOne({
            assignedOrderBotId: botId,
            ...groupFilter,
            status: OrderStatus.QUEUED_MANUAL,
            claimedByOperatorTelegramId: null,
          })
          .sort({ createdAt: -1 })
          .exec();
      } else {
        order = await this.orderModel
          .findOne({
            assignedOrderBotId: botId,
            ...groupFilter,
            status: OrderStatus.IN_PROGRESS_MANUAL,
            claimedByOperatorTelegramId: staffTgId,
          })
          .sort({ claimedAt: -1 })
          .exec();
      }
    }

    if (!order || !order.assignedGroupId) {
      return null;
    }

    const group = await this.groups.getGroupById(order.assignedGroupId.toString());
    if (String(group.telegramChatId) !== String(chatId)) {
      return null;
    }

    const cardContext = await this.loadCardContext(order, group.name);
    if (!cardContext.groupProfile?.replyOnlyActions) {
      return null;
    }

    const staff = await this.staff.findActiveByTelegramUserId(staffTgId);
    if (!staff || !WHITELISTED_ROLES.has(staff.role)) {
      return {
        ok: false,
        alert: 'Your Telegram account is not authorized as staff to process orders.',
      };
    }

    const resolvedActor = actorLabel.trim() || staff.name || staffTgId;
    const now = new Date();

    // Action 1: Claim order ("1")
    if (isClaim) {
      if (order.status === OrderStatus.IN_PROGRESS_MANUAL) {
        if (order.claimedByOperatorTelegramId === staffTgId) {
          return { ok: true, alert: `Order ${order.orderCode} is already claimed by you.` };
        }
        return {
          ok: false,
          alert: `Order ${order.orderCode} is already claimed by ${order.claimedByActorLabel ?? 'another operator'}.`,
        };
      }

      const claimed = await this.orderModel
        .findOneAndUpdate(
          {
            _id: order._id,
            status: OrderStatus.QUEUED_MANUAL,
            claimedByOperatorTelegramId: null,
          },
          {
            $set: {
              status: OrderStatus.IN_PROGRESS_MANUAL,
              claimedByOperatorTelegramId: staffTgId,
              claimedByStaffId: staff.id,
              claimedByActorLabel: resolvedActor,
              claimedAt: now,
              slaPausedDurationMs: 0,
            },
            $push: {
              statusTimeline: {
                status: OrderStatus.IN_PROGRESS_MANUAL,
                actor: `staff:${staff.id}`,
                note: `Claimed by ${resolvedActor} via group message (1)`,
                at: now,
              },
            },
          },
          { new: true },
        )
        .exec();
      if (!claimed) {
        return { ok: false, alert: `Order ${order.orderCode} was already claimed.` };
      }

      await this.syncCustomerStatusCard(claimed, 'An operator has started processing your order.');
      await this.refreshGroupCard(claimed);
      return { ok: true, alert: `Order ${claimed.orderCode} claimed by ${resolvedActor}.` };
    }

    // If order is already claimed by a different operator, block non-manager staff from finishing/cancelling it
    if (
      order.status === OrderStatus.IN_PROGRESS_MANUAL &&
      order.claimedByOperatorTelegramId &&
      order.claimedByOperatorTelegramId !== staffTgId &&
      !MANAGER_ROLES.has(staff.role)
    ) {
      return {
        ok: false,
        alert: `Order ${order.orderCode} is claimed by ${order.claimedByActorLabel ?? 'another operator'}.`,
      };
    }

    const claimed = await this.orderModel
      .findOneAndUpdate(
        {
          _id: order._id,
          status: { $in: [OrderStatus.QUEUED_MANUAL, OrderStatus.IN_PROGRESS_MANUAL] },
        },
        {
          $set: {
            status: OrderStatus.IN_PROGRESS_MANUAL,
            claimedByOperatorTelegramId: order.claimedByOperatorTelegramId ?? staffTgId,
            claimedByStaffId: order.claimedByStaffId ?? staff.id,
            claimedByActorLabel: order.claimedByActorLabel ?? resolvedActor,
            claimedAt: order.claimedAt ?? now,
          },
        },
        { new: true },
      )
      .exec();
    if (!claimed) {
      return { ok: false, alert: `Order ${order.orderCode} was already processed.` };
    }

    // Action 2: Complete order ("+10", "+20", "+<int>", or "done")
    if (isDone) {
      await this.orders.manualCompleteOrder(
        claimed.id,
        undefined,
        `Completed by ${resolvedActor} via group reply (${trimmed.slice(0, 40)})`,
        this.toActor(staff),
      );
      return { ok: true, alert: `Order ${claimed.orderCode} marked completed.` };
    }

    // Action 3: Cancel & refund ("can't")
    const cancelReason =
      trimmed.length > 6
        ? `Cancelled by operator: ${trimmed.slice(0, 140)}`
        : 'Order cancelled (account error)';
    const staffDoc = await this.staff.findById(staff.id);
    const cap = staffDoc?.operatorAutoRefundCap
      ? fromDecimal128(staffDoc.operatorAutoRefundCap)
      : null;
    const amount = fromDecimal128(claimed.totalAmount);

    if (staff.role !== StaffRole.OPERATOR || (cap && compareUsdt(amount, cap) <= 0)) {
      await this.orders.refundOrder(
        claimed.id,
        { mode: 'FULL', restockItems: false, reason: cancelReason },
        this.toActor(staff),
      );
      return { ok: true, alert: `Order ${claimed.orderCode} cancelled and refunded.` };
    }

    claimed.status = OrderStatus.FAILED_PENDING_REFUND;
    claimed.failureReason = cancelReason;
    claimed.statusTimeline.push({
      status: OrderStatus.FAILED_PENDING_REFUND,
      actor: `staff:${staff.id}`,
      note: `Refund cap requires review: ${cancelReason}`,
      at: new Date(),
    });
    await claimed.save();
    await this.audit.record({
      ...this.toActor(staff),
      action: 'ORDER_FAILED_PENDING_REFUND',
      module: 'orders',
      targetId: claimed.id,
      afterSnapshot: { status: claimed.status, amount, cap, reason: cancelReason },
    });
    await this.refreshGroupCard(claimed, `Refund pending manager review — ${cancelReason}`);
    return {
      ok: true,
      alert: `Order ${claimed.orderCode} refund exceeds your limit and was sent for manager review.`,
    };
  }

  async handleCompleteCallback(botId: string, staffTgId: string, orderId: string): Promise<ManualActionResult> {
    const auth = await this.authorizeClaimer(botId, staffTgId, orderId);
    if (!auth.ok || !auth.order || !auth.staff) return auth;
    await this.clearPendingStaffInputKeys(botId, staffTgId);
    await this.orders.manualCompleteOrder(
      orderId,
      undefined,
      'Completed by Order Bot operator',
      this.toActor(auth.staff),
    );
    return { ok: true, alert: 'Order marked completed.' };
  }

  async handleFailAndRefundCallback(
    botId: string,
    staffTgId: string,
    orderId: string,
    reason = 'Manual fulfillment failed',
  ): Promise<ManualActionResult> {
    const auth = await this.authorizeClaimer(botId, staffTgId, orderId);
    if (!auth.ok || !auth.order || !auth.staff) return auth;
    await this.clearPendingStaffInputKeys(botId, staffTgId);
    const order = auth.order;
    const staffDoc = await this.staff.findById(auth.staff.id);
    const cap = staffDoc?.operatorAutoRefundCap ? fromDecimal128(staffDoc.operatorAutoRefundCap) : null;
    const amount = fromDecimal128(order.totalAmount);
    if (auth.staff.role !== StaffRole.OPERATOR || (cap && compareUsdt(amount, cap) <= 0)) {
      await this.orders.refundOrder(
        orderId,
        { mode: 'FULL', restockItems: false, reason },
        this.toActor(auth.staff),
      );
      return { ok: true, alert: `Order failed and refunded (${reason}).` };
    }
    order.status = OrderStatus.FAILED_PENDING_REFUND;
    order.failureReason = reason;
    order.statusTimeline.push({
      status: OrderStatus.FAILED_PENDING_REFUND,
      actor: `staff:${auth.staff.id}`,
      note: `Refund cap requires review: ${reason}`,
      at: new Date(),
    });
    await order.save();
    await this.audit.record({
      ...this.toActor(auth.staff),
      action: 'ORDER_FAILED_PENDING_REFUND',
      module: 'orders',
      targetId: order.id,
      afterSnapshot: { status: order.status, amount, cap, reason },
    });
    await this.refreshGroupCard(order, `Refund pending manager review — Reason: ${reason}`);
    return { ok: true, alert: 'Refund exceeds your limit and was sent for review.' };
  }

  async handleForceReassignTelegram(
    botId: string,
    actorTgId: string,
    orderId: string,
    targetStaffId: string,
  ): Promise<ManualActionResult> {
    const actor = await this.staff.findActiveByTelegramUserId(actorTgId);
    if (!actor || !MANAGER_ROLES.has(actor.role)) {
      return { ok: false, alert: 'Only managers can reassign orders.' };
    }
    const order = await this.orderModel.findOne({ _id: orderId, assignedOrderBotId: botId }).exec();
    if (!order) return { ok: false, alert: 'Order not found for this Order Bot.' };
    await this.orders.forceReassignOrder(
      orderId,
      targetStaffId,
      'Reassigned from fulfillment group',
      this.toActor(actor),
    );
    return { ok: true, alert: 'Order reassigned.' };
  }

  async verifyCallbackOrder(botId: string, staffTgId: string, orderId: string): Promise<ManualActionResult> {
    return this.authorizeClaimer(botId, staffTgId, orderId);
  }

  // --- Internal Helpers ---

  private async authorizeClaimer(
    botId: string,
    staffTgId: string,
    orderId: string,
  ): Promise<AuthorizedClaimerResult> {
    const [order, staff] = await Promise.all([
      this.orderModel.findById(orderId).exec(),
      this.staff.findActiveByTelegramUserId(staffTgId),
    ]);
    if (!order || order.assignedOrderBotId?.toString() !== botId) {
      return { ok: false, alert: 'Order does not belong to this Order Bot.' };
    }
    if (!staff || !WHITELISTED_ROLES.has(staff.role)) {
      return { ok: false, alert: 'This Telegram account is not authorized.' };
    }
    if (order.claimedByOperatorTelegramId !== staffTgId) {
      return { ok: false, alert: 'Locked by another operator.' };
    }
    if (order.status !== OrderStatus.IN_PROGRESS_MANUAL) {
      return { ok: false, alert: 'This order is no longer active.' };
    }
    return { ok: true, order, staff };
  }

  private async sendCredentials(
    order: OrderDocument,
    staffTgId: string,
    credentials: Record<string, string>,
    groupProfile?: GroupRoutingRule | null,
  ): Promise<ManualActionResult> {
    const runtime = this.registry.getRuntimeBot(order.assignedOrderBotId?.toString() ?? '');
    if (!runtime) return { ok: false, alert: 'Order Bot is unavailable.' };
    try {
      await runtime.bot.api.sendMessage(
        staffTgId,
        renderCredentialsHtml(order.orderCode, credentials, groupProfile),
        { parse_mode: 'HTML' },
      );
      return { ok: true };
    } catch (error) {
      if (error instanceof GrammyError && error.error_code === 403) {
        const link = `https://t.me/${runtime.username}?start=cred_${order.id}`;
        return {
          ok: false,
          deepLink: link,
          alert: 'Start this Order Bot privately to receive credentials.',
        };
      }
      throw error;
    }
  }

  private async notifyAssignedOperatorDm(
    order: OrderDocument,
    html: string,
    kind: string,
  ): Promise<void> {
    if (!order.assignedOrderBotId || !order.claimedByOperatorTelegramId) return;
    await this.notifications.enqueueBotMessage({
      botId: order.assignedOrderBotId.toString(),
      chatId: order.claimedByOperatorTelegramId,
      html,
      jobId: `${kind.toLowerCase()}_op_${order.id}_${Date.now()}`,
      metadata: { kind, orderId: order.id },
    });
  }

  private getSensitiveInputs(order: OrderDocument): Record<string, string> | null {
    if (!order.customerInputsEncrypted) return null;
    const values = JSON.parse(this.aes.decrypt(order.customerInputsEncrypted)) as Record<
      string,
      string
    >;
    return Object.keys(values).length ? values : null;
  }

  private async loadCardContext(order: OrderDocument, groupName: string): Promise<OrderCardContext> {
    const [product, pkg, user] = (await Promise.all([
      this.orderModel.db
        .model('Product')
        .findById(order.productId)
        .select('name slug categoryId')
        .lean()
        .exec(),
      this.orderModel.db.model('Package').findById(order.packageId).select('name').lean().exec(),
      this.userModel
        .findById(order.userId)
        .select('username firstName telegramId')
        .lean()
        .exec(),
    ])) as [
      { name?: string; slug?: string; categoryId?: unknown } | null,
      { name?: string } | null,
      { username?: string | null; firstName?: string | null; telegramId?: string } | null,
    ];

    let gameLabel = product?.name ?? 'Game';
    let categorySlug = '';
    if (product?.categoryId) {
      const category = (await this.orderModel.db
        .model('Category')
        .findById(product.categoryId)
        .select('name slug')
        .lean()
        .exec()) as { name?: string; slug?: string } | null;
      if (category?.name) {
        gameLabel = category.name.replace(/\bTop-Up\b/i, '').trim() || category.name;
      }
      categorySlug = category?.slug ?? '';
    }

    const customerLabel = user?.username
      ? `@${user.username.replace(/^@/, '')}`
      : user?.firstName?.trim() || (user?.telegramId ? `TG:${user.telegramId}` : 'Customer');

    const productName = product?.name ?? 'Product';
    const productSlug = product?.slug ?? '';
    const groupProfile =
      (productSlug ? getGroupRoutingRuleBySlug(productSlug) : null) ??
      (categorySlug ? getGroupRoutingRuleBySlug(categorySlug) : null) ??
      (isQrLoginProduct(productSlug, productName) ? pubgMobileLoginQrGroup : null) ??
      matchGroupRoutingRule(groupName);

    const sensitiveInputs = this.getSensitiveInputs(order);
    const customerReplies = sensitiveInputs
      ? Object.entries(sensitiveInputs)
          .filter(([key, val]) => key.startsWith('customer_reply_') && val.trim().length > 0)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([, val]) => val.trim())
      : [];

    return {
      groupName: groupProfile?.cardHeader ?? (groupName.trim() || productName),
      productName,
      productSlug,
      packageName: pkg?.name ?? 'Package',
      gameLabel: (groupProfile?.gameFooter ?? gameLabel).toUpperCase(),
      customerLabel,
      isQrLogin:
        Boolean(groupProfile?.supportsQrLogin) || isQrLoginProduct(productSlug, productName),
      regionLabel: extractRegionFromProductName(productName),
      customerReplies,
      groupProfile,
    };
  }

  /** Edits the customer's single order card in place to reflect Queued <-> Processing transitions. */
  private async syncCustomerStatusCard(order: OrderDocument, customNote?: string): Promise<void> {
    if (typeof order.customerMessageId !== 'number') {
      return;
    }
    const [buyer, product, pkg] = (await Promise.all([
      this.userModel.findById(order.userId).select('telegramId').lean().exec(),
      this.orderModel.db.model('Product').findById(order.productId).select('name').lean().exec(),
      this.orderModel.db.model('Package').findById(order.packageId).select('name').lean().exec(),
    ])) as [
      { telegramId?: string } | null,
      { name?: string } | null,
      { name?: string } | null,
    ];
    if (!buyer?.telegramId) {
      return;
    }

    const html =
      order.status === OrderStatus.IN_PROGRESS_MANUAL
        ? CUSTOMER_COPY.orderProcessing({
            orderCode: order.orderCode,
            productName: product?.name ?? 'Product',
            packageName: pkg?.name ?? 'Package',
            note: customNote,
          })
        : CUSTOMER_COPY.orderQueuedManual({
            orderCode: order.orderCode,
            productName: product?.name ?? 'Product',
            packageName: pkg?.name ?? 'Package',
            note: customNote,
          });

    await this.notifications
      .enqueueCustomerMessage({
        chatId: buyer.telegramId,
        action: 'editMessageText',
        messageId: order.customerMessageId,
        html,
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
        metadata: {
          kind: 'ORDER_STATUS_LIVE_UPDATE',
          orderId: order.id,
          userId: order.userId.toString(),
        },
      })
      .catch(() => undefined);
  }

  private async refreshGroupCard(
    order: OrderDocument,
    note?: string,
    credentialDeepLink?: string,
  ): Promise<void> {
    const current = await this.orderModel.findById(order._id).exec();
    if (!current) return;
    order = current;
    if (!order.assignedGroupId || !order.groupMessageId || !order.assignedOrderBotId) return;
    const group = await this.groups.getGroupById(order.assignedGroupId.toString());
    const cardContext = await this.loadCardContext(order, group.name);
    const isReplyOnly = Boolean(cardContext.groupProfile?.replyOnlyActions);
    const keyboard = isReplyOnly
      ? new InlineKeyboard()
      : order.status === OrderStatus.QUEUED_MANUAL
        ? buildClaimKeyboard(order.id)
        : order.status === OrderStatus.IN_PROGRESS_MANUAL
          ? buildActiveOrderKeyboard(
              order,
              cardContext.isQrLogin,
              credentialDeepLink,
              cardContext.groupProfile,
            )
          : new InlineKeyboard();
    await this.notifications.enqueueBotMessage({
      botId: order.assignedOrderBotId.toString(),
      chatId: group.telegramChatId,
      action: 'editMessageText',
      messageId: order.groupMessageId,
      html: renderOrderCardHtml(order, cardContext, note),
      ...(isReplyOnly ? {} : { extra: { reply_markup: keyboard } }),
      metadata: { kind: 'ORDER_GROUP_CARD_UPDATE', orderId: order.id },
    });
  }

  private async clearPendingStaffInputKeys(botId: string, staffTgId: string): Promise<void> {
    const keys = [
      customPromptRedisKey(botId, staffTgId),
      failReasonRedisKey(botId, staffTgId),
      qrUploadRedisKey(botId, staffTgId),
    ];
    const existingRaw = await Promise.all(keys.map((key) => this.redis.get(key)));
    await this.redis.del(...keys);

    const runtime = this.registry.getRuntimeBot(botId);
    if (!runtime) return;
    for (const raw of existingRaw) {
      const parsed = parsePendingPrompt(raw);
      if (parsed?.promptChatId !== undefined && parsed.promptChatId !== null && typeof parsed.promptMessageId === 'number') {
        await runtime.bot.api
          .deleteMessage(parsed.promptChatId, parsed.promptMessageId)
          .catch(() => undefined);
      }
    }
  }

  private toActor(staff: PublicStaff): AuditActorMeta {
    return { staffId: staff.id, staffEmail: staff.email };
  }
}
