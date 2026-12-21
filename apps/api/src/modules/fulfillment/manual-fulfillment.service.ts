import {
  CustomerInfoPromptType,
  FulfillmentMode,
  OrderStatus,
  StaffRole,
  compareUsdt,
} from '@dsdukan/shared';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { InlineKeyboard, GrammyError } from 'grammy';
import Redis from 'ioredis';
import { Model } from 'mongoose';
import { AesGcmService } from '../../common/crypto/aes-gcm.service';
import { fromDecimal128 } from '../../common/db/decimal128.util';
import { REDIS_CLIENT } from '../../common/redis/redis.module';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import { FulfillmentGroupsService } from '../bots/order-bots/fulfillment-groups.service';
import { OrderBotRegistryService } from '../bots/order-bots/order-bot-registry.service';
import { Order, OrderDocument } from '../orders/schemas/order.schema';
import { OrdersService } from '../orders/orders.service';
import { CUSTOMER_COPY } from '../notifications/customer-copy';
import { escapeHtml } from '../notifications/telegram-html.util';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { PublicStaff, StaffService } from '../staff/staff.service';
import { User, UserDocument } from '../users/schemas/user.schema';
import { FulfillmentQueueService } from './fulfillment-queue.service';

const WHITELISTED_ROLES = new Set([StaffRole.OPERATOR, StaffRole.MANAGER, StaffRole.SUPER_ADMIN]);
const MANAGER_ROLES = new Set([StaffRole.MANAGER, StaffRole.SUPER_ADMIN]);

const DIVIDER = '━━━━━━━━━━━━━━';

export interface ManualActionResult {
  ok: boolean;
  alert?: string;
  deepLink?: string;
}

interface OrderCardContext {
  groupName: string;
  productName: string;
  productSlug: string;
  packageName: string;
  gameLabel: string;
  customerLabel: string;
  isQrLogin: boolean;
  regionLabel: string | null;
}

function formatInputFieldLabel(key: string): string {
  const normalized = key.trim().toLowerCase();
  if (['uid', 'player_id', 'game_uid', 'character_id', 'user_id', 'account_id'].includes(normalized)) {
    return 'GAME UID/ID';
  }
  if (['server_id', 'zone_id', 'server', 'zone'].includes(normalized)) {
    return 'GAME SERVER ID';
  }
  if (normalized === 'region') {
    return 'REGION';
  }
  if (['ign', 'in_game_name', 'player_name'].includes(normalized)) {
    return 'IN-GAME NAME';
  }
  return key.replace(/[_-]+/g, ' ').trim().toUpperCase();
}

function isQrLoginProduct(slug: string, name: string): boolean {
  return /\bqr\b|login-qr|qr-login/i.test(`${slug} ${name}`);
}

function extractRegionFromProductName(productName: string): string | null {
  const parenMatch = productName.match(/\(([^)]+)\)/);
  if (parenMatch?.[1]) {
    const candidate = parenMatch[1].trim();
    if (/myanmar|global|usa|malaysia|singapore|russia|philippines|indonesia|europe|brazil|uae|uk|eur|aud|sar|iraq|bd|sg|cn/i.test(candidate)) {
      return candidate.toUpperCase();
    }
  }
  const regionMatch = productName.match(
    /\b(Myanmar|Global\/USA|Malaysia\/Singapore|Russia|Philippines|Indonesia|Europe|Brazil|UAE|USA|UK|EUR|AUD|SAR|Iraq|BD|SG)\b/i,
  );
  return regionMatch?.[1] ? regionMatch[1].toUpperCase() : null;
}

@Injectable()
export class ManualFulfillmentService {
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
  ) {}

  async dispatchManualOrder(orderId: string): Promise<void> {
    const order = await this.orderModel.findById(orderId).exec();
    if (!order || order.status !== OrderStatus.QUEUED_MANUAL || order.fulfillmentMode !== FulfillmentMode.MANUAL_GROUP) return;
    const group = await this.groups.getGroupById(order.assignedGroupId?.toString() ?? '');
    const runtime = this.registry.getRuntimeBot(order.assignedOrderBotId?.toString() ?? '');
    if (!runtime) throw new Error('Assigned Order Bot runtime is unavailable');
    const cardContext = await this.loadCardContext(order, group.name);
    const html = this.cardHtml(order, cardContext);
    const keyboard = this.claimKeyboard(order.id);
    const message = await runtime.bot.api.sendMessage(group.telegramChatId, html, {
      parse_mode: 'HTML',
      reply_markup: keyboard,
      ...(group.messageThreadId ? { message_thread_id: group.messageThreadId } : {}),
    });
    await this.orderModel.updateOne(
      { _id: order._id, status: OrderStatus.QUEUED_MANUAL },
      { $set: { groupMessageId: message.message_id } },
    ).exec();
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
    const order = await this.orderModel.findOneAndUpdate(
      { _id: orderId, assignedOrderBotId: botId, status: OrderStatus.QUEUED_MANUAL, claimedByOperatorTelegramId: null },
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
    ).exec();
    if (!order) return { ok: false, alert: 'Order is already claimed or belongs to another Order Bot.' };

    const options = await this.settings.getSettings();
    await this.queue.enqueueManualSlaWarning(order.id, options.manualSlaMinutes * 60_000, claimedAt.getTime());
    const credentials = this.getSensitiveInputs(order);
    if (!credentials) {
      await this.refreshGroupCard(order);
      return { ok: true, alert: 'Order claimed. Locked to you until completed or released.' };
    }
    const sent = await this.sendCredentials(order, staffTgId, credentials);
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
    return { ok: true, html: this.credentialsHtml(order.orderCode, credentials) };
  }

  async handleRequestInfoPreset(
    botId: string,
    staffTgId: string,
    orderId: string,
    promptType: CustomerInfoPromptType,
    customPrompt?: string,
  ): Promise<ManualActionResult> {
    const authorized = await this.authorizeClaimer(botId, staffTgId, orderId);
    if (!authorized.ok || !authorized.order || !authorized.staff) return authorized;
    const order = authorized.order;
    const prompt = customPrompt?.trim() || this.promptFor(promptType);
    const requestedAt = new Date();
    order.awaitingCustomerInfo = true;
    order.customerInfoRequestedAt = requestedAt;
    order.customerInfoPromptType = promptType;
    await order.save();
    const user = await this.userModel.findById(order.userId).select('telegramId').lean().exec();
    if (!user?.telegramId) return { ok: false, alert: 'Customer Telegram account is unavailable.' };
    await this.notifications.enqueueCustomerMessage({
      chatId: user.telegramId,
      html: CUSTOMER_COPY.orderOtpRequested({ orderCode: order.orderCode, prompt }),
      extra: {
        reply_markup: {
          inline_keyboard: [[{ text: `Reply for #${order.orderCode}`, callback_data: `ord:reply:${order.id}` }]],
        },
      },
      jobId: `ord_info_${order.id}_${requestedAt.getTime()}`,
      metadata: { kind: 'ORDER_INFO_REQUEST', orderId: order.id, userId: order.userId.toString() },
    });
    const options = await this.settings.getSettings();
    await this.queue.enqueueOtpReminder(order.id, requestedAt.getTime(), options.customerOtpReminderMinutes * 60_000);
    await this.queue.enqueueOtpTimeout(order.id, requestedAt.getTime(), options.customerOtpTimeoutMinutes * 60_000);
    await this.refreshGroupCard(order, 'Waiting for customer reply.');
    return { ok: true, alert: 'Customer asked to send the requested information.' };
  }

  async submitCustomerInfoReply(userId: string, orderId: string, replyText: string): Promise<{ orderCode: string }> {
    const order = await this.orderModel
      .findOne({ _id: orderId, userId, status: OrderStatus.IN_PROGRESS_MANUAL, awaitingCustomerInfo: true })
      .exec();
    if (!order || !order.customerInfoRequestedAt) {
      throw new NotFoundException('This order is no longer waiting for information');
    }
    const requestedAt = order.customerInfoRequestedAt;
    const now = new Date();
    const inputData = this.getSensitiveInputs(order) ?? {};
    inputData[`customer_reply_${now.getTime()}`] = replyText.trim();
    order.customerInputsEncrypted = this.aes.encrypt(JSON.stringify(inputData));
    order.awaitingCustomerInfo = false;
    order.slaPausedDurationMs += Math.max(0, now.getTime() - requestedAt.getTime());
    order.customerInfoRequestedAt = null;
    await order.save();
    if (order.assignedOrderBotId && order.claimedByOperatorTelegramId) {
      await this.notifications.enqueueBotMessage({
        botId: order.assignedOrderBotId.toString(),
        chatId: order.claimedByOperatorTelegramId,
        html: `Customer replied to order <b>${escapeHtml(order.orderCode)}</b>:\n<code>${escapeHtml(replyText.trim())}</code>`,
        jobId: `ord_info_op_${order.id}_${now.getTime()}`,
        metadata: { kind: 'ORDER_INFO_OPERATOR_RELAY', orderId: order.id },
      });
    }
    await this.refreshGroupCard(order, `Customer sent requested info at ${now.toISOString()}`);
    const options = await this.settings.getSettings();
    const activeElapsed = now.getTime() - (order.claimedAt?.getTime() ?? now.getTime()) - order.slaPausedDurationMs;
    const remaining = Math.max(0, options.manualSlaMinutes * 60_000 - activeElapsed);
    await this.queue.enqueueManualSlaWarning(order.id, remaining, now.getTime());
    return { orderCode: order.orderCode };
  }

  async beginCustomInfoPrompt(
    botId: string,
    staffTgId: string,
    orderId: string,
    promptMessageId?: number,
  ): Promise<ManualActionResult & { orderCode?: string }> {
    const auth = await this.authorizeClaimer(botId, staffTgId, orderId);
    if (!auth.ok || !auth.order) return auth;
    await this.clearPendingStaffInputKeys(botId, staffTgId);
    await this.redis.set(
      this.customPromptKey(botId, staffTgId),
      JSON.stringify({ orderId, promptMessageId: promptMessageId ?? null }),
      'EX',
      600,
    );
    return { ok: true, orderCode: auth.order.orderCode };
  }

  async setCustomPromptMessageId(botId: string, staffTgId: string, promptMessageId: number): Promise<void> {
    const key = this.customPromptKey(botId, staffTgId);
    const parsed = this.parsePendingPrompt(await this.redis.get(key));
    if (!parsed) return;
    await this.redis.set(key, JSON.stringify({ ...parsed, promptMessageId }), 'EX', 600);
  }

  async handleCustomPromptText(
    botId: string,
    staffTgId: string,
    text: string,
  ): Promise<(ManualActionResult & { promptMessageId?: number | null }) | null> {
    const key = this.customPromptKey(botId, staffTgId);
    const parsed = this.parsePendingPrompt(await this.redis.get(key));
    if (!parsed) return null;
    await this.redis.del(key);
    const cleaned = text.trim();
    if (!cleaned) {
      return { ok: false, alert: 'Custom prompt cannot be empty.', promptMessageId: parsed.promptMessageId };
    }
    const res = await this.handleRequestInfoPreset(
      botId,
      staffTgId,
      parsed.orderId,
      CustomerInfoPromptType.CUSTOM,
      cleaned,
    );
    return { ...res, promptMessageId: parsed.promptMessageId };
  }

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
      this.failReasonKey(botId, staffTgId),
      JSON.stringify({ orderId, promptMessageId: promptMessageId ?? null }),
      'EX',
      600,
    );
    return { ok: true, orderLabel: this.orderDisplayNumber(auth.order) };
  }

  async setFailReasonPromptMessageId(botId: string, staffTgId: string, promptMessageId: number): Promise<void> {
    const key = this.failReasonKey(botId, staffTgId);
    const parsed = this.parsePendingPrompt(await this.redis.get(key));
    if (!parsed) return;
    await this.redis.set(key, JSON.stringify({ ...parsed, promptMessageId }), 'EX', 600);
  }

  async handleFailReasonText(
    botId: string,
    staffTgId: string,
    text: string,
  ): Promise<(ManualActionResult & { promptMessageId?: number | null }) | null> {
    const key = this.failReasonKey(botId, staffTgId);
    const parsed = this.parsePendingPrompt(await this.redis.get(key));
    if (!parsed) return null;
    await this.redis.del(key);
    const cleaned = text.trim();
    if (!cleaned) {
      return { ok: false, alert: 'Failure reason cannot be empty.', promptMessageId: parsed.promptMessageId };
    }
    const res = await this.handleFailAndRefundCallback(
      botId,
      staffTgId,
      parsed.orderId,
      cleaned.slice(0, 300),
    );
    return { ...res, promptMessageId: parsed.promptMessageId };
  }

  /** Starts the multi-step QR login flow so the claiming staff can upload a QR image. */
  async beginQrPhotoUpload(
    botId: string,
    staffTgId: string,
    orderId: string,
    promptMessageId?: number,
  ): Promise<ManualActionResult & { orderLabel?: string }> {
    const auth = await this.authorizeClaimer(botId, staffTgId, orderId);
    if (!auth.ok || !auth.order) return auth;
    const order = auth.order;
    await this.clearPendingStaffInputKeys(botId, staffTgId);
    await this.redis.set(
      this.qrUploadKey(botId, staffTgId),
      JSON.stringify({ orderId, promptMessageId: promptMessageId ?? null }),
      'EX',
      600,
    );
    order.qrStatus = 'AWAITING_QR';
    await order.save();
    return { ok: true, orderLabel: this.orderDisplayNumber(order) };
  }

  async setQrUploadPromptMessageId(botId: string, staffTgId: string, promptMessageId: number): Promise<void> {
    const key = this.qrUploadKey(botId, staffTgId);
    const parsed = this.parsePendingPrompt(await this.redis.get(key));
    if (!parsed) return;
    await this.redis.set(key, JSON.stringify({ ...parsed, promptMessageId }), 'EX', 600);
  }

  /** Returns the pending QR orderId if this operator is currently expected to upload a QR photo. */
  async getPendingQrUploadOrderId(botId: string, staffTgId: string): Promise<string | null> {
    const parsed = this.parsePendingPrompt(await this.redis.get(this.qrUploadKey(botId, staffTgId)));
    return parsed?.orderId ?? null;
  }

  /** Downloads a QR photo by Telegram file_id from the Order Bot and relays it to the customer. */
  async handleOperatorQrPhotoFileId(
    botId: string,
    staffTgId: string,
    fileId: string,
  ): Promise<(ManualActionResult & { promptMessageId?: number | null }) | null> {
    const parsed = this.parsePendingPrompt(await this.redis.get(this.qrUploadKey(botId, staffTgId)));
    if (!parsed) return null;
    try {
      const photoBase64 = await this.registry.downloadBotFileBase64(botId, fileId);
      const res = await this.submitOperatorQrPhoto(botId, staffTgId, photoBase64, parsed.orderId);
      return { ...res, promptMessageId: parsed.promptMessageId };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to download QR image';
      return { ok: false, alert: `Failed to forward QR image: ${message}`, promptMessageId: parsed.promptMessageId };
    }
  }

  /** Relays an operator-uploaded QR photo to the customer with Scan Done & QR Expired buttons. */
  async submitOperatorQrPhoto(
    botId: string,
    staffTgId: string,
    photoBase64: string,
    explicitOrderId?: string,
  ): Promise<ManualActionResult> {
    const key = this.qrUploadKey(botId, staffTgId);
    const pending = this.parsePendingPrompt(await this.redis.get(key));
    const orderId = explicitOrderId || pending?.orderId;
    if (!orderId) return { ok: false, alert: 'No pending QR upload for this operator.' };
    const auth = await this.authorizeClaimer(botId, staffTgId, orderId);
    if (!auth.ok || !auth.order || !auth.staff) return auth;
    await this.redis.del(key);

    const order = auth.order;
    const user = await this.userModel.findById(order.userId).select('telegramId').lean().exec();
    if (!user?.telegramId) return { ok: false, alert: 'Customer Telegram account is unavailable.' };

    const now = new Date();
    order.qrStatus = 'QR_SENT';
    order.awaitingCustomerInfo = true;
    order.customerInfoRequestedAt = now;
    order.customerInfoPromptType = CustomerInfoPromptType.CUSTOM;
    order.statusTimeline.push({
      status: OrderStatus.IN_PROGRESS_MANUAL,
      actor: `staff:${auth.staff.id}`,
      note: 'QR code image sent to customer',
      at: now,
    });
    await order.save();

    const orderLabel = this.orderDisplayNumber(order);
    await this.notifications.enqueueCustomerMessage({
      chatId: user.telegramId,
      action: 'sendPhoto',
      photoBase64,
      photoFilename: `qr-${order.orderCode}.jpg`,
      html: [
        `<b>QR Login Code Ready — Order ${escapeHtml(orderLabel)}</b>`,
        '',
        'Scan this QR code in your game app to log in.',
        'Tap <b>Scan Done</b> after scanning, or <b>QR Expired — New QR</b> if it expires.',
      ].join('\n'),
      extra: {
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Scan Done', callback_data: `ord:qr_done:${order.id}` }],
            [{ text: 'QR Expired — New QR', callback_data: `ord:qr_expired:${order.id}` }],
          ],
        },
      },
      jobId: `ord_qr_photo_${order.id}_${now.getTime()}`,
      metadata: { kind: 'ORDER_QR_CODE_SENT', orderId: order.id, userId: order.userId.toString() },
    });

    const options = await this.settings.getSettings();
    await this.queue.enqueueOtpReminder(order.id, now.getTime(), options.customerOtpReminderMinutes * 60_000);
    await this.queue.enqueueOtpTimeout(order.id, now.getTime(), options.customerOtpTimeoutMinutes * 60_000);
    await this.refreshGroupCard(order, 'QR code sent to customer. Waiting for scan confirmation.');

    return { ok: true, alert: `QR code sent to customer for order ${orderLabel}.` };
  }

  /** Called when the customer taps "Scan Done" after scanning the QR image. */
  async handleCustomerQrScanDone(
    userId: string,
    orderId: string,
  ): Promise<{ orderCode: string; orderLabel: string }> {
    const order = await this.orderModel
      .findOne({ _id: orderId, userId, status: OrderStatus.IN_PROGRESS_MANUAL })
      .exec();
    if (!order) {
      throw new NotFoundException('This order is no longer active for QR confirmation');
    }

    const now = new Date();
    if (order.awaitingCustomerInfo && order.customerInfoRequestedAt) {
      order.slaPausedDurationMs += Math.max(0, now.getTime() - order.customerInfoRequestedAt.getTime());
    }
    order.qrStatus = 'SCAN_DONE';
    order.awaitingCustomerInfo = false;
    order.customerInfoRequestedAt = null;
    order.statusTimeline.push({
      status: OrderStatus.IN_PROGRESS_MANUAL,
      actor: `user:${userId}`,
      note: 'Customer confirmed QR scan done',
      at: now,
    });
    await order.save();

    const orderLabel = this.orderDisplayNumber(order);
    await this.notifyAssignedOperatorDm(
      order,
      `<b>QR Scan Done — Order ${escapeHtml(orderLabel)}</b>\nCustomer confirmed scanning the QR code. Please complete the top-up and tap <b>COMPLETED</b> on the group order card.`,
      'ORDER_QR_SCAN_DONE',
    );
    await this.refreshGroupCard(order, 'Customer clicked Scan Done. Complete top-up now.');

    const options = await this.settings.getSettings();
    const activeElapsed = now.getTime() - (order.claimedAt?.getTime() ?? now.getTime()) - order.slaPausedDurationMs;
    const remaining = Math.max(0, options.manualSlaMinutes * 60_000 - activeElapsed);
    await this.queue.enqueueManualSlaWarning(order.id, remaining, now.getTime());

    return { orderCode: order.orderCode, orderLabel };
  }

  /** Called when the customer taps "QR Expired — New QR" to ask staff for a fresh QR image. */
  async handleCustomerQrExpired(
    userId: string,
    orderId: string,
  ): Promise<{ orderCode: string; orderLabel: string }> {
    const order = await this.orderModel
      .findOne({ _id: orderId, userId, status: OrderStatus.IN_PROGRESS_MANUAL })
      .exec();
    if (!order) {
      throw new NotFoundException('This order is no longer active for QR login');
    }

    const now = new Date();
    order.qrStatus = 'QR_EXPIRED';
    order.statusTimeline.push({
      status: OrderStatus.IN_PROGRESS_MANUAL,
      actor: `user:${userId}`,
      note: 'Customer reported QR expired and requested a new QR',
      at: now,
    });
    await order.save();

    const orderLabel = this.orderDisplayNumber(order);
    await this.notifyAssignedOperatorDm(
      order,
      `<b>QR Expired — Order ${escapeHtml(orderLabel)}</b>\nCustomer requested a new QR code. Tap <b>Send New QR</b> on the group order card.`,
      'ORDER_QR_EXPIRED_REQUEST',
    );
    await this.refreshGroupCard(order, 'Customer requested a new QR code (previous QR expired).');

    return { orderCode: order.orderCode, orderLabel };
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
    await this.refreshGroupCard(order);
    return { ok: true, alert: 'Order released.' };
  }

  /** Refreshes an order's Telegram group card in-place when updated from Admin Panel or OrdersService. */
  async syncGroupCardByOrderId(orderId: string, note?: string): Promise<void> {
    const order = await this.orderModel.findById(orderId).exec();
    if (!order || !order.groupMessageId || !order.assignedGroupId || !order.assignedOrderBotId) {
      return;
    }
    await this.refreshGroupCard(order, note);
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

  async processSlaWarningJob(orderId: string, now = new Date()): Promise<void> {
    const order = await this.orderModel.findById(orderId).exec();
    if (!order || order.status !== OrderStatus.IN_PROGRESS_MANUAL || !order.claimedAt || order.slaWarnedAt) return;
    if (order.awaitingCustomerInfo && order.customerInfoRequestedAt) return;
    const options = await this.settings.getSettings();
    const elapsed = now.getTime() - order.claimedAt.getTime() - order.slaPausedDurationMs;
    const remaining = options.manualSlaMinutes * 60_000 - elapsed;
    if (remaining > 0) {
      await this.queue.enqueueManualSlaWarning(order.id, remaining, now.getTime());
      return;
    }
    order.slaWarnedAt = now;
    await order.save();
    await this.refreshGroupCard(
      order,
      `SLA warning: active handling time exceeded ${options.manualSlaMinutes} minutes`,
    );
  }

  async processOtpReminderJob(orderId: string, requestedAtMs: number): Promise<void> {
    const order = await this.orderModel.findOne({ _id: orderId, awaitingCustomerInfo: true }).exec();
    if (!order || order.customerInfoRequestedAt?.getTime() !== requestedAtMs) return;
    const user = await this.userModel.findById(order.userId).select('telegramId').lean().exec();
    if (user?.telegramId) {
      await this.notifications.enqueueCustomerMessage({
        chatId: user.telegramId,
        html: CUSTOMER_COPY.orderOtpReminder({ orderCode: order.orderCode }),
        jobId: `ord_info_reminder_${order.id}_${requestedAtMs}`,
        metadata: { kind: 'ORDER_INFO_REMINDER', orderId: order.id },
      });
    }
  }

  async processOtpTimeoutJob(orderId: string, requestedAtMs: number): Promise<void> {
    const order = await this.orderModel.findOne({ _id: orderId, awaitingCustomerInfo: true }).exec();
    if (!order || order.customerInfoRequestedAt?.getTime() !== requestedAtMs) return;
    order.awaitingCustomerInfo = false;
    order.slaPausedDurationMs += Math.max(0, Date.now() - requestedAtMs);
    order.customerInfoRequestedAt = null;
    await order.save();
    const user = await this.userModel.findById(order.userId).select('telegramId').lean().exec();
    if (user?.telegramId) {
      await this.notifications.enqueueCustomerMessage({
        chatId: user.telegramId,
        html: CUSTOMER_COPY.orderOtpTimedOut({ orderCode: order.orderCode }),
        jobId: `ord_info_timeout_${order.id}_${requestedAtMs}`,
        metadata: { kind: 'ORDER_INFO_TIMEOUT', orderId: order.id },
      });
    }
    await this.refreshGroupCard(
      order,
      'Customer information request timed out; operator can fail or retry the order.',
    );
    const options = await this.settings.getSettings();
    const nowMs = Date.now();
    const activeElapsed = nowMs - (order.claimedAt?.getTime() ?? nowMs) - order.slaPausedDurationMs;
    await this.queue.enqueueManualSlaWarning(
      order.id,
      Math.max(0, options.manualSlaMinutes * 60_000 - activeElapsed),
      nowMs,
    );
  }

  async verifyCallbackOrder(botId: string, staffTgId: string, orderId: string): Promise<ManualActionResult> {
    return this.authorizeClaimer(botId, staffTgId, orderId);
  }

  private async authorizeClaimer(
    botId: string,
    staffTgId: string,
    orderId: string,
  ): Promise<ManualActionResult & { order?: OrderDocument; staff?: PublicStaff }> {
    const order = await this.orderModel.findById(orderId).exec();
    const staff = await this.staff.findActiveByTelegramUserId(staffTgId);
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
  ): Promise<ManualActionResult> {
    const runtime = this.registry.getRuntimeBot(order.assignedOrderBotId?.toString() ?? '');
    if (!runtime) return { ok: false, alert: 'Order Bot is unavailable.' };
    try {
      await runtime.bot.api.sendMessage(staffTgId, this.credentialsHtml(order.orderCode, credentials), {
        parse_mode: 'HTML',
      });
      return { ok: true };
    } catch (error) {
      if (error instanceof GrammyError && error.error_code === 403) {
        const link = `https://t.me/${runtime.username}?start=cred_${order.id}`;
        return { ok: false, deepLink: link, alert: 'Start this Order Bot privately to receive credentials.' };
      }
      throw error;
    }
  }

  /** Pings only the claiming operator in DM so the fulfillment group keeps a single in-place order card. */
  private async notifyAssignedOperatorDm(
    order: OrderDocument,
    html: string,
    kind: string,
  ): Promise<void> {
    if (!order.assignedOrderBotId || !order.claimedByOperatorTelegramId) return;
    const botId = order.assignedOrderBotId.toString();
    const stamp = Date.now();
    await this.notifications.enqueueBotMessage({
      botId,
      chatId: order.claimedByOperatorTelegramId,
      html,
      jobId: `${kind.toLowerCase()}_op_${order.id}_${stamp}`,
      metadata: { kind, orderId: order.id },
    });
  }

  private parsePendingPrompt(
    raw: string | null,
  ): { orderId: string; promptMessageId: number | null } | null {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as { orderId?: unknown; promptMessageId?: unknown };
      if (typeof parsed.orderId === 'string' && parsed.orderId.trim()) {
        return {
          orderId: parsed.orderId.trim(),
          promptMessageId: typeof parsed.promptMessageId === 'number' ? parsed.promptMessageId : null,
        };
      }
    } catch {
      return { orderId: raw.trim(), promptMessageId: null };
    }
    return null;
  }

  private getSensitiveInputs(order: OrderDocument): Record<string, string> | null {
    if (!order.customerInputsEncrypted) return null;
    const values = JSON.parse(this.aes.decrypt(order.customerInputsEncrypted)) as Record<string, string>;
    return Object.keys(values).length ? values : null;
  }

  private credentialsHtml(orderCode: string, values: Record<string, string>): string {
    return [
      `<b>Private credentials for ${escapeHtml(orderCode)}</b>`,
      ...Object.entries(values).map(
        ([key, value]) => `${escapeHtml(key)}: <code>${escapeHtml(value)}</code>`,
      ),
    ].join('\n');
  }

  private orderDisplayNumber(order: OrderDocument): string {
    return order.globalOrderNumber ? `#${order.globalOrderNumber}` : `#${order.orderCode}`;
  }

  private async loadCardContext(order: OrderDocument, groupName: string): Promise<OrderCardContext> {
    const product = (await this.orderModel.db
      .model('Product')
      .findById(order.productId)
      .select('name slug categoryId')
      .lean()
      .exec()) as { name?: string; slug?: string; categoryId?: unknown } | null;
    const pkg = (await this.orderModel.db
      .model('Package')
      .findById(order.packageId)
      .select('name')
      .lean()
      .exec()) as { name?: string } | null;
    const user = (await this.userModel
      .findById(order.userId)
      .select('username firstName telegramId')
      .lean()
      .exec()) as { username?: string | null; firstName?: string | null; telegramId?: string } | null;

    let gameLabel = product?.name ?? 'Game';
    if (product?.categoryId) {
      const category = (await this.orderModel.db
        .model('Category')
        .findById(product.categoryId)
        .select('name')
        .lean()
        .exec()) as { name?: string } | null;
      if (category?.name) {
        gameLabel = category.name.replace(/\bTop-Up\b/i, '').trim() || category.name;
      }
    }

    const customerLabel = user?.username
      ? `@${user.username.replace(/^@/, '')}`
      : user?.firstName?.trim() || (user?.telegramId ? `TG:${user.telegramId}` : 'Customer');

    const productName = product?.name ?? 'Product';
    const productSlug = product?.slug ?? '';
    return {
      groupName: groupName.trim() || productName,
      productName,
      productSlug,
      packageName: pkg?.name ?? 'Package',
      gameLabel: gameLabel.toUpperCase(),
      customerLabel,
      isQrLogin: isQrLoginProduct(productSlug, productName),
      regionLabel: extractRegionFromProductName(productName),
    };
  }

  private statusBanner(order: OrderDocument): string {
    if (order.status === OrderStatus.QUEUED_MANUAL) return 'NEW ORDER';
    if (order.status === OrderStatus.COMPLETED) return 'ORDER COMPLETED';
    if (order.status === OrderStatus.REJECTED_NO_REFUND) return 'ORDER REJECTED';
    if (order.status === OrderStatus.PARTIALLY_REFUNDED) return 'ORDER PARTIALLY REFUNDED';
    if (
      order.status === OrderStatus.REFUNDED ||
      order.status === OrderStatus.FAILED_PENDING_REFUND
    ) {
      return 'ORDER FAILED';
    }
    if (order.qrStatus === 'QR_SENT') return 'QR SENT — WAITING FOR SCAN';
    if (order.qrStatus === 'SCAN_DONE') return 'QR SCANNED — COMPLETE TOP-UP';
    if (order.qrStatus === 'QR_EXPIRED') return 'QR EXPIRED — SEND NEW QR';
    return 'ORDER PROCESSING';
  }

  private cardHtml(order: OrderDocument, ctx: OrderCardContext, note?: string): string {
    const productOrderNum = String(order.productDailyOrderNumber ?? 1).padStart(2, '0');
    const totalOrderNum = this.orderDisplayNumber(order);
    const processingBy = order.claimedByActorLabel
      ? `By ${order.claimedByActorLabel}`
      : order.claimedByOperatorTelegramId
        ? `By ${order.claimedByOperatorTelegramId}`
        : 'Waiting to claim';

    const lines: string[] = [
      `<b>${escapeHtml(ctx.groupName.toUpperCase())}</b>`,
      '',
      `<b>${escapeHtml(this.statusBanner(order))}</b>`,
      DIVIDER,
      '',
      `PRODUCT ORDER NUMBER : <code>${escapeHtml(productOrderNum)}</code>`,
      `ALL TOTAL ORDER NUMBER : <code>${escapeHtml(totalOrderNum)}</code>`,
      `ORDER FROM : <code>${escapeHtml(ctx.customerLabel)}</code>`,
      `ORDER PROCESSING : <code>${escapeHtml(processingBy)}</code>`,
      `PAYMENT : <code>AUTO PAID</code>`,
      '',
    ];

    const plainEntries = Object.entries(order.customerInputsPlain ?? {});
    let hasRegionField = false;
    for (const [key, value] of plainEntries) {
      const label = formatInputFieldLabel(key);
      if (label === 'REGION') hasRegionField = true;
      lines.push(`${escapeHtml(label)} : <code>${escapeHtml(value)}</code>`);
    }

    const pkgLabel = order.quantity > 1 ? `${ctx.packageName} x${order.quantity}` : ctx.packageName;
    lines.push(`PACKAGES : <code>${escapeHtml(pkgLabel)}</code>`);

    if (!hasRegionField && ctx.regionLabel) {
      lines.push(`REGION : <code>${escapeHtml(ctx.regionLabel)}</code>`);
    }

    lines.push('', `<b>Game: ${escapeHtml(ctx.gameLabel)}</b>`, DIVIDER);

    if (note) {
      lines.push('', escapeHtml(note));
    }
    return lines.join('\n');
  }

  private claimKeyboard(orderId: string): InlineKeyboard {
    return new InlineKeyboard().text('Claim Order', `mord:claim:${orderId}`);
  }

  private activeKeyboard(
    order: OrderDocument,
    isQrLogin: boolean,
    credentialDeepLink?: string,
  ): InlineKeyboard {
    const kb = new InlineKeyboard();
    if (credentialDeepLink) {
      kb.url('Open Bot DM for Credentials', credentialDeepLink).row();
    }
    if (isQrLogin) {
      const qrBtnLabel =
        order.qrStatus === 'QR_SENT' || order.qrStatus === 'QR_EXPIRED' || order.qrStatus === 'SCAN_DONE'
          ? 'Send New QR'
          : 'Send QR Code';
      kb.text(qrBtnLabel, `mord:qr_send:${order.id}`).row();
    }
    return kb
      .text('COMPLETED', `mord:done:${order.id}`)
      .text('WRONG UID', `mord:fail_wrong_uid:${order.id}`)
      .row()
      .text('ERROR', `mord:fail_error:${order.id}`)
      .text('OTHER REASON', `mord:fail_other:${order.id}`)
      .row()
      .text('Request OTP / Info', `mord:otp_menu:${order.id}`)
      .text('Release', `mord:release:${order.id}`)
      .row()
      .text('Reassign (Manager)', `mord:reassign_menu:${order.id}`);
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
    const keyboard =
      order.status === OrderStatus.QUEUED_MANUAL
        ? this.claimKeyboard(order.id)
        : order.status === OrderStatus.IN_PROGRESS_MANUAL
          ? this.activeKeyboard(order, cardContext.isQrLogin, credentialDeepLink)
          : new InlineKeyboard();
    await this.notifications.enqueueBotMessage({
      botId: order.assignedOrderBotId.toString(),
      chatId: group.telegramChatId,
      action: 'editMessageText',
      messageId: order.groupMessageId,
      html: this.cardHtml(order, cardContext, note),
      extra: { reply_markup: keyboard },
      metadata: { kind: 'ORDER_GROUP_CARD_UPDATE', orderId: order.id },
    });
  }

  private customPromptKey(botId: string, staffTgId: string): string {
    return `order-bot:custom-prompt:${botId}:${staffTgId}`;
  }

  private failReasonKey(botId: string, staffTgId: string): string {
    return `order-bot:fail-reason:${botId}:${staffTgId}`;
  }

  private qrUploadKey(botId: string, staffTgId: string): string {
    return `order-bot:qr-upload:${botId}:${staffTgId}`;
  }

  private async clearPendingStaffInputKeys(botId: string, staffTgId: string): Promise<void> {
    await this.redis.del(
      this.customPromptKey(botId, staffTgId),
      this.failReasonKey(botId, staffTgId),
      this.qrUploadKey(botId, staffTgId),
    );
  }

  private promptFor(type: CustomerInfoPromptType): string {
    switch (type) {
      case CustomerInfoPromptType.OTP:
        return 'Please send the one-time password to continue your order.';
      case CustomerInfoPromptType.CREDENTIALS:
        return 'Please send the requested account credentials.';
      default:
        return 'Please send the requested information.';
    }
  }

  private toActor(staff: PublicStaff): AuditActorMeta {
    return { staffId: staff.id, staffEmail: staff.email };
  }
}
