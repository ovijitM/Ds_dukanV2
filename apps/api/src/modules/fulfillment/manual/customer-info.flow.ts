import { CustomerInfoPromptType, OrderStatus } from '@dsdukan/shared';
import { NotFoundException } from '@nestjs/common';
import type Redis from 'ioredis';
import type { Model } from 'mongoose';
import type { AesGcmService } from '../../../common/crypto/aes-gcm.service';
import { CUSTOMER_COPY } from '../../notifications/customer-copy';
import type { NotificationsService } from '../../notifications/notifications.service';
import { escapeHtml } from '../../notifications/telegram-html.util';
import type { OrderDocument } from '../../orders/schemas/order.schema';
import type { SettingsService } from '../../settings/settings.service';
import type { UserDocument } from '../../users/schemas/user.schema';
import type { FulfillmentQueueService } from '../fulfillment-queue.service';
import {
  AuthorizedClaimerResult,
  ManualActionResult,
  customPromptRedisKey,
  defaultPromptFor,
  parsePendingPrompt,
} from './manual-fulfillment.types';

export interface CustomerInfoFlowDeps {
  orderModel: Model<OrderDocument>;
  userModel: Model<UserDocument>;
  settings: SettingsService;
  notifications: NotificationsService;
  queue: FulfillmentQueueService;
  aes: AesGcmService;
  redis: Redis;
  authorizeClaimer: (botId: string, staffTgId: string, orderId: string) => Promise<AuthorizedClaimerResult>;
  clearPendingStaffInputKeys: (botId: string, staffTgId: string) => Promise<void>;
  getSensitiveInputs: (order: OrderDocument) => Record<string, string> | null;
  refreshGroupCard: (order: OrderDocument, note?: string, credentialDeepLink?: string) => Promise<void>;
}

/** Handles OTP/Credentials/Custom Info customer prompts, encrypted replies, and SLA/OTP timers. */
export class CustomerInfoFulfillmentFlow {
  constructor(private readonly deps: CustomerInfoFlowDeps) {}

  async handleRequestInfoPreset(
    botId: string,
    staffTgId: string,
    orderId: string,
    promptType: CustomerInfoPromptType,
    customPrompt?: string,
  ): Promise<ManualActionResult> {
    const authorized = await this.deps.authorizeClaimer(botId, staffTgId, orderId);
    if (!authorized.ok || !authorized.order || !authorized.staff) return authorized;
    const order = authorized.order;
    const prompt = customPrompt?.trim() || defaultPromptFor(promptType);
    const requestedAt = new Date();
    order.awaitingCustomerInfo = true;
    order.customerInfoRequestedAt = requestedAt;
    order.customerInfoPromptType = promptType;
    await order.save();
    const user = await this.deps.userModel
      .findById(order.userId)
      .select('telegramId')
      .lean()
      .exec();
    if (!user?.telegramId) return { ok: false, alert: 'Customer Telegram account is unavailable.' };
    await this.deps.notifications.enqueueCustomerMessage({
      chatId: user.telegramId,
      html: CUSTOMER_COPY.orderOtpRequested({ orderCode: order.orderCode, prompt }),
      replaceMessageId: order.customerMessageId ?? undefined,
      trackOrderCustomerMessage: true,
      extra: {
        reply_markup: {
          inline_keyboard: [
            [{ text: `Reply for #${order.orderCode}`, callback_data: `ord:reply:${order.id}` }],
          ],
        },
      },
      jobId: `ord_info_${order.id}_${requestedAt.getTime()}`,
      metadata: { kind: 'ORDER_INFO_REQUEST', orderId: order.id, userId: order.userId.toString() },
    });
    const options = await this.deps.settings.getSettings();
    await this.deps.queue.enqueueOtpReminder(
      order.id,
      requestedAt.getTime(),
      options.customerOtpReminderMinutes * 60_000,
    );
    await this.deps.queue.enqueueOtpTimeout(
      order.id,
      requestedAt.getTime(),
      options.customerOtpTimeoutMinutes * 60_000,
    );
    await this.deps.refreshGroupCard(order, 'Waiting for customer reply.');
    return { ok: true, alert: 'Customer asked to send the requested information.' };
  }

  async submitCustomerInfoReply(
    userId: string,
    orderId: string,
    replyText: string,
  ): Promise<{ orderCode: string }> {
    const order = await this.deps.orderModel
      .findOne({
        _id: orderId,
        userId,
        status: OrderStatus.IN_PROGRESS_MANUAL,
        awaitingCustomerInfo: true,
      })
      .exec();
    if (!order || !order.customerInfoRequestedAt) {
      throw new NotFoundException('This order is no longer waiting for information');
    }
    const requestedAt = order.customerInfoRequestedAt;
    const now = new Date();
    const inputData = this.deps.getSensitiveInputs(order) ?? {};
    inputData[`customer_reply_${now.getTime()}`] = replyText.trim();
    order.customerInputsEncrypted = this.deps.aes.encrypt(JSON.stringify(inputData));
    order.awaitingCustomerInfo = false;
    order.slaPausedDurationMs += Math.max(0, now.getTime() - requestedAt.getTime());
    order.customerInfoRequestedAt = null;
    await order.save();
    if (order.assignedOrderBotId && order.claimedByOperatorTelegramId) {
      await this.deps.notifications.enqueueBotMessage({
        botId: order.assignedOrderBotId.toString(),
        chatId: order.claimedByOperatorTelegramId,
        html: `Customer replied to order <b>${escapeHtml(order.orderCode)}</b>:\n<code>${escapeHtml(replyText.trim())}</code>`,
        jobId: `ord_info_op_${order.id}_${now.getTime()}`,
        metadata: { kind: 'ORDER_INFO_OPERATOR_RELAY', orderId: order.id },
      });
    }
    await this.deps.refreshGroupCard(order, `Customer sent requested info at ${now.toISOString()}`);
    const options = await this.deps.settings.getSettings();
    const activeElapsed =
      now.getTime() - (order.claimedAt?.getTime() ?? now.getTime()) - order.slaPausedDurationMs;
    const remaining = Math.max(0, options.manualSlaMinutes * 60_000 - activeElapsed);
    await this.deps.queue.enqueueManualSlaWarning(order.id, remaining, now.getTime());
    return { orderCode: order.orderCode };
  }

  async beginCustomInfoPrompt(
    botId: string,
    staffTgId: string,
    orderId: string,
    promptMessageId?: number,
  ): Promise<ManualActionResult & { orderCode?: string }> {
    const auth = await this.deps.authorizeClaimer(botId, staffTgId, orderId);
    if (!auth.ok || !auth.order) return auth;
    await this.deps.clearPendingStaffInputKeys(botId, staffTgId);
    await this.deps.redis.set(
      customPromptRedisKey(botId, staffTgId),
      JSON.stringify({ orderId, promptMessageId: promptMessageId ?? null }),
      'EX',
      600,
    );
    return { ok: true, orderCode: auth.order.orderCode };
  }

  async setCustomPromptMessageId(
    botId: string,
    staffTgId: string,
    promptMessageId: number,
    promptChatId?: string | number | null,
  ): Promise<void> {
    const key = customPromptRedisKey(botId, staffTgId);
    const parsed = parsePendingPrompt(await this.deps.redis.get(key));
    if (!parsed) return;
    await this.deps.redis.set(
      key,
      JSON.stringify({ ...parsed, promptMessageId, promptChatId: promptChatId ?? parsed.promptChatId ?? null }),
      'EX',
      600,
    );
  }

  async handleCustomPromptText(
    botId: string,
    staffTgId: string,
    text: string,
  ): Promise<(ManualActionResult & { promptMessageId?: number | null }) | null> {
    const key = customPromptRedisKey(botId, staffTgId);
    const parsed = parsePendingPrompt(await this.deps.redis.get(key));
    if (!parsed) return null;
    await this.deps.redis.del(key);
    const cleaned = text.trim();
    if (!cleaned) {
      return {
        ok: false,
        alert: 'Custom prompt cannot be empty.',
        promptMessageId: parsed.promptMessageId,
      };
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

  async processSlaWarningJob(orderId: string, now = new Date()): Promise<void> {
    const order = await this.deps.orderModel.findById(orderId).exec();
    if (
      !order ||
      order.status !== OrderStatus.IN_PROGRESS_MANUAL ||
      !order.claimedAt ||
      order.slaWarnedAt
    ) {
      return;
    }
    if (order.awaitingCustomerInfo && order.customerInfoRequestedAt) return;
    const options = await this.deps.settings.getSettings();
    const elapsed = now.getTime() - order.claimedAt.getTime() - order.slaPausedDurationMs;
    const remaining = options.manualSlaMinutes * 60_000 - elapsed;
    if (remaining > 0) {
      await this.deps.queue.enqueueManualSlaWarning(order.id, remaining, now.getTime());
      return;
    }
    order.slaWarnedAt = now;
    await order.save();
    await this.deps.refreshGroupCard(
      order,
      `SLA warning: active handling time exceeded ${options.manualSlaMinutes} minutes`,
    );
  }

  async processOtpReminderJob(orderId: string, requestedAtMs: number): Promise<void> {
    const order = await this.deps.orderModel
      .findOne({ _id: orderId, awaitingCustomerInfo: true })
      .exec();
    if (!order || order.customerInfoRequestedAt?.getTime() !== requestedAtMs) return;
    const user = await this.deps.userModel
      .findById(order.userId)
      .select('telegramId')
      .lean()
      .exec();
    if (user?.telegramId) {
      await this.deps.notifications.enqueueCustomerMessage({
        chatId: user.telegramId,
        html: CUSTOMER_COPY.orderOtpReminder({ orderCode: order.orderCode }),
        replaceMessageId: order.customerMessageId ?? undefined,
        trackOrderCustomerMessage: true,
        extra: {
          reply_markup: {
            inline_keyboard: [
              [{ text: `Reply for #${order.orderCode}`, callback_data: `ord:reply:${order.id}` }],
            ],
          },
        },
        jobId: `ord_info_reminder_${order.id}_${requestedAtMs}`,
        metadata: { kind: 'ORDER_INFO_REMINDER', orderId: order.id },
      });
    }
  }

  async processOtpTimeoutJob(orderId: string, requestedAtMs: number): Promise<void> {
    const order = await this.deps.orderModel
      .findOne({ _id: orderId, awaitingCustomerInfo: true })
      .exec();
    if (!order || order.customerInfoRequestedAt?.getTime() !== requestedAtMs) return;
    order.awaitingCustomerInfo = false;
    order.slaPausedDurationMs += Math.max(0, Date.now() - requestedAtMs);
    order.customerInfoRequestedAt = null;
    await order.save();
    const user = await this.deps.userModel
      .findById(order.userId)
      .select('telegramId')
      .lean()
      .exec();
    if (user?.telegramId) {
      await this.deps.notifications.enqueueCustomerMessage({
        chatId: user.telegramId,
        html: CUSTOMER_COPY.orderOtpTimedOut({ orderCode: order.orderCode }),
        replaceMessageId: order.customerMessageId ?? undefined,
        trackOrderCustomerMessage: true,
        jobId: `ord_info_timeout_${order.id}_${requestedAtMs}`,
        metadata: { kind: 'ORDER_INFO_TIMEOUT', orderId: order.id },
      });
    }
    await this.deps.refreshGroupCard(
      order,
      'Customer information request timed out; operator can fail or retry the order.',
    );
    const options = await this.deps.settings.getSettings();
    const nowMs = Date.now();
    const activeElapsed =
      nowMs - (order.claimedAt?.getTime() ?? nowMs) - order.slaPausedDurationMs;
    await this.deps.queue.enqueueManualSlaWarning(
      order.id,
      Math.max(0, options.manualSlaMinutes * 60_000 - activeElapsed),
      nowMs,
    );
  }
}
