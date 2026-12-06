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

export interface ManualActionResult {
  ok: boolean;
  alert?: string;
  deepLink?: string;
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
    const related = await this.orderModel.db.model('Product').findById(order.productId).select('name').lean().exec() as { name?: string } | null;
    const pkg = await this.orderModel.db.model('Package').findById(order.packageId).select('name').lean().exec() as { name?: string } | null;
    const html = this.cardHtml(order, related?.name ?? 'Product', pkg?.name ?? 'Package');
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

  async handleClaimCallback(botId: string, staffTgId: string, actorLabel: string, orderId: string): Promise<ManualActionResult> {
    const staff = await this.staff.findActiveByTelegramUserId(staffTgId);
    if (!staff || !WHITELISTED_ROLES.has(staff.role)) return { ok: false, alert: 'This Telegram account is not authorized.' };
    const claimedAt = new Date();
    const order = await this.orderModel.findOneAndUpdate(
      { _id: orderId, assignedOrderBotId: botId, status: OrderStatus.QUEUED_MANUAL, claimedByOperatorTelegramId: null },
      {
        $set: { status: OrderStatus.IN_PROGRESS_MANUAL, claimedByOperatorTelegramId: staffTgId, claimedByStaffId: staff.id, claimedAt, slaPausedDurationMs: 0 },
        $push: { statusTimeline: { status: OrderStatus.IN_PROGRESS_MANUAL, actor: `staff:${staff.id}`, note: 'Claimed from Order Bot group', at: claimedAt } },
      },
      { new: true },
    ).exec();
    if (!order) return { ok: false, alert: 'Order is already claimed or belongs to another Order Bot.' };
    const options = await this.settings.getSettings();
    await this.queue.enqueueManualSlaWarning(order.id, options.manualSlaMinutes * 60_000, claimedAt.getTime());
    const credentials = this.getSensitiveInputs(order);
    if (!credentials) {
      await this.refreshGroupCard(order, `🔒 Claimed by ${escapeHtml(actorLabel)}`);
      return { ok: true, alert: 'Order claimed. No private credentials were submitted.' };
    }
    const sent = await this.sendCredentials(order, staffTgId, credentials);
    if (sent.ok) {
      await this.refreshGroupCard(order, `🔒 Claimed by ${escapeHtml(actorLabel)}`);
      return { ok: true, alert: 'Order claimed. Credentials sent privately.' };
    }
    await this.refreshGroupCard(order, `🔒 Claimed by ${escapeHtml(actorLabel)} — open Order Bot DM for credentials`, sent.deepLink);
    return sent;
  }

  async handleCredentialDeepLinkStart(botId: string, userTgId: string, orderId: string): Promise<{ ok: boolean; html?: string; alert?: string }> {
    const order = await this.orderModel.findOne({ _id: orderId, assignedOrderBotId: botId }).exec();
    if (!order) return { ok: false, alert: 'Order not found.' };
    if (order.claimedByOperatorTelegramId !== userTgId) return { ok: false, alert: 'This order is locked by another operator.' };
    const credentials = this.getSensitiveInputs(order);
    if (!credentials) return { ok: false, alert: 'No private credentials are available.' };
    return { ok: true, html: this.credentialsHtml(order.orderCode, credentials) };
  }

  async handleRequestInfoPreset(botId: string, staffTgId: string, orderId: string, promptType: CustomerInfoPromptType, customPrompt?: string): Promise<ManualActionResult> {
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
      extra: { reply_markup: { inline_keyboard: [[{ text: `📨 Reply for #${order.orderCode}`, callback_data: `ord:reply:${order.id}` }]] } },
      jobId: `ord_info_${order.id}_${requestedAt.getTime()}`,
      metadata: { kind: 'ORDER_INFO_REQUEST', orderId: order.id, userId: order.userId.toString() },
    });
    const options = await this.settings.getSettings();
    await this.queue.enqueueOtpReminder(order.id, requestedAt.getTime(), options.customerOtpReminderMinutes * 60_000);
    await this.queue.enqueueOtpTimeout(order.id, requestedAt.getTime(), options.customerOtpTimeoutMinutes * 60_000);
    return { ok: true, alert: 'Customer asked to send the requested information.' };
  }

  async submitCustomerInfoReply(userId: string, orderId: string, replyText: string): Promise<{ orderCode: string }> {
    const order = await this.orderModel.findOne({ _id: orderId, userId, status: OrderStatus.IN_PROGRESS_MANUAL, awaitingCustomerInfo: true }).exec();
    if (!order || !order.customerInfoRequestedAt) throw new NotFoundException('This order is no longer waiting for information');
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
        html: `📩 Customer replied to order <b>${escapeHtml(order.orderCode)}</b>:\n<code>${escapeHtml(replyText.trim())}</code>`,
        jobId: `ord_info_op_${order.id}_${now.getTime()}`,
        metadata: { kind: 'ORDER_INFO_OPERATOR_RELAY', orderId: order.id },
      });
    }
    await this.refreshGroupCard(order, `📩 Customer sent requested info at ${now.toISOString()}`);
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
  ): Promise<ManualActionResult & { orderCode?: string }> {
    const auth = await this.authorizeClaimer(botId, staffTgId, orderId);
    if (!auth.ok || !auth.order) return auth;
    await this.redis.set(this.customPromptKey(botId, staffTgId), orderId, 'EX', 600);
    return { ok: true, orderCode: auth.order.orderCode };
  }

  async handleCustomPromptText(
    botId: string,
    staffTgId: string,
    text: string,
  ): Promise<ManualActionResult | null> {
    const key = this.customPromptKey(botId, staffTgId);
    const orderId = await this.redis.get(key);
    if (!orderId) return null;
    await this.redis.del(key);
    const cleaned = text.trim();
    if (!cleaned) {
      return { ok: false, alert: 'Custom prompt cannot be empty.' };
    }
    return this.handleRequestInfoPreset(
      botId,
      staffTgId,
      orderId,
      CustomerInfoPromptType.CUSTOM,
      cleaned,
    );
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
    const order = auth.order;
    order.status = OrderStatus.QUEUED_MANUAL;
    order.claimedByOperatorTelegramId = null;
    order.claimedByStaffId = null;
    order.claimedAt = null;
    order.awaitingCustomerInfo = false;
    order.customerInfoRequestedAt = null;
    order.customerInfoPromptType = null;
    order.slaPausedDurationMs = 0;
    order.slaWarnedAt = null;
    order.statusTimeline.push({ status: OrderStatus.QUEUED_MANUAL, actor: `staff:${auth.staff!.id}`, note: 'Released for another operator', at: new Date() });
    await order.save();
    await this.refreshGroupCard(order);
    return { ok: true, alert: 'Order released.' };
  }

  async handleCompleteCallback(botId: string, staffTgId: string, orderId: string): Promise<ManualActionResult> {
    const auth = await this.authorizeClaimer(botId, staffTgId, orderId);
    if (!auth.ok || !auth.order || !auth.staff) return auth;
    await this.orders.manualCompleteOrder(orderId, undefined, 'Completed by Order Bot operator', this.toActor(auth.staff));
    await this.refreshGroupCard(auth.order, '✅ Order completed');
    return { ok: true, alert: 'Order marked completed.' };
  }

  async handleFailAndRefundCallback(botId: string, staffTgId: string, orderId: string, reason = 'Manual fulfillment failed'): Promise<ManualActionResult> {
    const auth = await this.authorizeClaimer(botId, staffTgId, orderId);
    if (!auth.ok || !auth.order || !auth.staff) return auth;
    const order = auth.order;
    const staffDoc = await this.staff.findById(auth.staff.id);
    const cap = staffDoc?.operatorAutoRefundCap ? fromDecimal128(staffDoc.operatorAutoRefundCap) : null;
    const amount = fromDecimal128(order.totalAmount);
    if (auth.staff.role !== StaffRole.OPERATOR || (cap && compareUsdt(amount, cap) <= 0)) {
      await this.orders.refundOrder(orderId, { mode: 'FULL', restockItems: false, reason }, this.toActor(auth.staff));
      const updated = await this.orderModel.findById(orderId).exec();
      if (updated) await this.refreshGroupCard(updated, '↩️ Order failed and was refunded');
      return { ok: true, alert: 'Order refunded.' };
    }
    order.status = OrderStatus.FAILED_PENDING_REFUND;
    order.failureReason = reason;
    order.statusTimeline.push({ status: OrderStatus.FAILED_PENDING_REFUND, actor: `staff:${auth.staff.id}`, note: `Refund cap requires review: ${reason}`, at: new Date() });
    await order.save();
    await this.audit.record({ ...this.toActor(auth.staff), action: 'ORDER_FAILED_PENDING_REFUND', module: 'orders', targetId: order.id, afterSnapshot: { status: order.status, amount, cap, reason } });
    await this.refreshGroupCard(order, '⚠️ Refund requires manager or finance review');
    return { ok: true, alert: 'Refund exceeds your limit and was sent for review.' };
  }

  async handleForceReassignTelegram(botId: string, actorTgId: string, orderId: string, targetStaffId: string): Promise<ManualActionResult> {
    const actor = await this.staff.findActiveByTelegramUserId(actorTgId);
    if (!actor || !MANAGER_ROLES.has(actor.role)) return { ok: false, alert: 'Only managers can reassign orders.' };
    const order = await this.orderModel.findOne({ _id: orderId, assignedOrderBotId: botId }).exec();
    if (!order) return { ok: false, alert: 'Order not found for this Order Bot.' };
    await this.orders.forceReassignOrder(orderId, targetStaffId, 'Reassigned from fulfillment group', this.toActor(actor));
    const updated = await this.orderModel.findById(orderId).exec();
    if (updated) await this.refreshGroupCard(updated, '🔁 Order reassigned by a manager');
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
    await this.refreshGroupCard(order, `⚠️ SLA warning: active handling time exceeded ${options.manualSlaMinutes} minutes`);
  }

  async processOtpReminderJob(orderId: string, requestedAtMs: number): Promise<void> {
    const order = await this.orderModel.findOne({ _id: orderId, awaitingCustomerInfo: true }).exec();
    if (!order || order.customerInfoRequestedAt?.getTime() !== requestedAtMs) return;
    const user = await this.userModel.findById(order.userId).select('telegramId').lean().exec();
    if (user?.telegramId) await this.notifications.enqueueCustomerMessage({
      chatId: user.telegramId,
      html: CUSTOMER_COPY.orderOtpReminder({ orderCode: order.orderCode }),
      jobId: `ord_info_reminder_${order.id}_${requestedAtMs}`,
      metadata: { kind: 'ORDER_INFO_REMINDER', orderId: order.id },
    });
  }

  async processOtpTimeoutJob(orderId: string, requestedAtMs: number): Promise<void> {
    const order = await this.orderModel.findOne({ _id: orderId, awaitingCustomerInfo: true }).exec();
    if (!order || order.customerInfoRequestedAt?.getTime() !== requestedAtMs) return;
    order.awaitingCustomerInfo = false;
    order.slaPausedDurationMs += Math.max(0, Date.now() - requestedAtMs);
    order.customerInfoRequestedAt = null;
    await order.save();
    const user = await this.userModel.findById(order.userId).select('telegramId').lean().exec();
    if (user?.telegramId) await this.notifications.enqueueCustomerMessage({
      chatId: user.telegramId,
      html: CUSTOMER_COPY.orderOtpTimedOut({ orderCode: order.orderCode }),
      jobId: `ord_info_timeout_${order.id}_${requestedAtMs}`,
      metadata: { kind: 'ORDER_INFO_TIMEOUT', orderId: order.id },
    });
    await this.refreshGroupCard(order, '⌛ Customer information request timed out; operator can fail or retry the order');
    const options = await this.settings.getSettings();
    const nowMs = Date.now();
    const activeElapsed = nowMs - (order.claimedAt?.getTime() ?? nowMs) - order.slaPausedDurationMs;
    await this.queue.enqueueManualSlaWarning(order.id, Math.max(0, options.manualSlaMinutes * 60_000 - activeElapsed), nowMs);
  }

  async verifyCallbackOrder(botId: string, staffTgId: string, orderId: string): Promise<ManualActionResult> {
    return this.authorizeClaimer(botId, staffTgId, orderId);
  }

  private async authorizeClaimer(botId: string, staffTgId: string, orderId: string): Promise<ManualActionResult & { order?: OrderDocument; staff?: PublicStaff }> {
    const order = await this.orderModel.findById(orderId).exec();
    const staff = await this.staff.findActiveByTelegramUserId(staffTgId);
    if (!order || order.assignedOrderBotId?.toString() !== botId) return { ok: false, alert: 'Order does not belong to this Order Bot.' };
    if (!staff || !WHITELISTED_ROLES.has(staff.role)) return { ok: false, alert: 'This Telegram account is not authorized.' };
    if (order.claimedByOperatorTelegramId !== staffTgId) return { ok: false, alert: 'Locked by another operator.' };
    if (order.status !== OrderStatus.IN_PROGRESS_MANUAL) return { ok: false, alert: 'This order is no longer active.' };
    return { ok: true, order, staff };
  }

  private async sendCredentials(order: OrderDocument, staffTgId: string, credentials: Record<string, string>): Promise<ManualActionResult> {
    const runtime = this.registry.getRuntimeBot(order.assignedOrderBotId?.toString() ?? '');
    if (!runtime) return { ok: false, alert: 'Order Bot is unavailable.' };
    try {
      await runtime.bot.api.sendMessage(staffTgId, this.credentialsHtml(order.orderCode, credentials), { parse_mode: 'HTML' });
      return { ok: true };
    } catch (error) {
      if (error instanceof GrammyError && error.error_code === 403) {
        const link = `https://t.me/${runtime.username}?start=cred_${order.id}`;
        return { ok: false, deepLink: link, alert: 'Start this Order Bot privately to receive credentials.' };
      }
      throw error;
    }
  }

  private getSensitiveInputs(order: OrderDocument): Record<string, string> | null {
    if (!order.customerInputsEncrypted) return null;
    const values = JSON.parse(this.aes.decrypt(order.customerInputsEncrypted)) as Record<string, string>;
    return Object.keys(values).length ? values : null;
  }

  private credentialsHtml(orderCode: string, values: Record<string, string>): string {
    return [`<b>Private credentials for ${escapeHtml(orderCode)}</b>`, ...Object.entries(values).map(([key, value]) => `${escapeHtml(key)}: <code>${escapeHtml(value)}</code>`)].join('\n');
  }

  private cardHtml(order: OrderDocument, productName: string, packageName: string, note?: string): string {
    const lines = [
      `🧾 <b>${escapeHtml(order.orderCode)}</b>`,
      `📦 ${escapeHtml(productName)} — ${escapeHtml(packageName)}`,
      `💰 <code>${escapeHtml(fromDecimal128(order.totalAmount))} USDT</code>`,
    ];
    for (const [key, value] of Object.entries(order.customerInputsPlain ?? {})) lines.push(`${escapeHtml(key)}: <code>${escapeHtml(value)}</code>`);
    if (note) lines.push('', escapeHtml(note));
    if (order.claimedByOperatorTelegramId) lines.push('', `🔒 Claimed by <code>${escapeHtml(order.claimedByOperatorTelegramId)}</code>`);
    return lines.join('\n');
  }

  private claimKeyboard(orderId: string): InlineKeyboard {
    return new InlineKeyboard().text('Claim Order', `mord:claim:${orderId}`);
  }

  private activeKeyboard(order: OrderDocument, credentialDeepLink?: string): InlineKeyboard {
    const kb = new InlineKeyboard();
    if (credentialDeepLink) {
      kb.url('🔐 Open Bot DM for Credentials', credentialDeepLink).row();
    }
    return kb
      .text('Request OTP / Info', `mord:otp_menu:${order.id}`).text('Mark Completed', `mord:done:${order.id}`).row()
      .text('Fail & Refund', `mord:fail:${order.id}`).text('Release', `mord:release:${order.id}`).row()
      .text('🔁 Reassign (Manager)', `mord:reassign_menu:${order.id}`);
  }

  private async refreshGroupCard(order: OrderDocument, note?: string, credentialDeepLink?: string): Promise<void> {
    const current = await this.orderModel.findById(order._id).exec();
    if (!current) return;
    order = current;
    if (!order.assignedGroupId || !order.groupMessageId || !order.assignedOrderBotId) return;
    const group = await this.groups.getGroupById(order.assignedGroupId.toString());
    const product = await this.orderModel.db.model('Product').findById(order.productId).select('name').lean().exec() as { name?: string } | null;
    const pkg = await this.orderModel.db.model('Package').findById(order.packageId).select('name').lean().exec() as { name?: string } | null;
    const keyboard = order.status === OrderStatus.QUEUED_MANUAL ? this.claimKeyboard(order.id) :
      order.status === OrderStatus.IN_PROGRESS_MANUAL ? this.activeKeyboard(order, credentialDeepLink) : new InlineKeyboard();
    await this.notifications.enqueueBotMessage({
      botId: order.assignedOrderBotId.toString(),
      chatId: group.telegramChatId,
      action: 'editMessageText',
      messageId: order.groupMessageId,
      html: this.cardHtml(order, product?.name ?? 'Product', pkg?.name ?? 'Package', note),
      extra: { reply_markup: keyboard },
      metadata: { kind: 'ORDER_GROUP_CARD_UPDATE', orderId: order.id },
    });
  }

  private customPromptKey(botId: string, staffTgId: string): string {
    return `order-bot:custom-prompt:${botId}:${staffTgId}`;
  }

  private promptFor(type: CustomerInfoPromptType): string {
    switch (type) {
      case CustomerInfoPromptType.OTP: return 'Please send the one-time password to continue your order.';
      case CustomerInfoPromptType.CREDENTIALS: return 'Please send the requested account credentials.';
      default: return 'Please send the requested information.';
    }
  }

  private toActor(staff: PublicStaff): AuditActorMeta {
    return { staffId: staff.id, staffEmail: staff.email };
  }
}
