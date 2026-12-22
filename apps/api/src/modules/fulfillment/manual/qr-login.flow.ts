import { CustomerInfoPromptType, OrderStatus } from '@dsdukan/shared';
import { NotFoundException } from '@nestjs/common';
import type Redis from 'ioredis';
import type { Model } from 'mongoose';
import type { OrderBotRegistryService } from '../../bots/order-bots/order-bot-registry.service';
import type { NotificationsService } from '../../notifications/notifications.service';
import { escapeHtml } from '../../notifications/telegram-html.util';
import type { OrderDocument } from '../../orders/schemas/order.schema';
import type { SettingsService } from '../../settings/settings.service';
import type { UserDocument } from '../../users/schemas/user.schema';
import type { FulfillmentQueueService } from '../fulfillment-queue.service';
import {
  AuthorizedClaimerResult,
  ManualActionResult,
  parsePendingPrompt,
  qrUploadRedisKey,
} from './manual-fulfillment.types';
import { orderDisplayNumber } from './order-card.renderer';

export interface QrLoginFlowDeps {
  orderModel: Model<OrderDocument>;
  userModel: Model<UserDocument>;
  registry: OrderBotRegistryService;
  settings: SettingsService;
  notifications: NotificationsService;
  queue: FulfillmentQueueService;
  redis: Redis;
  authorizeClaimer: (botId: string, staffTgId: string, orderId: string) => Promise<AuthorizedClaimerResult>;
  clearPendingStaffInputKeys: (botId: string, staffTgId: string) => Promise<void>;
  refreshGroupCard: (order: OrderDocument, note?: string, credentialDeepLink?: string) => Promise<void>;
  notifyAssignedOperatorDm: (order: OrderDocument, html: string, kind: string) => Promise<void>;
}

/** Multi-step QR Login fulfillment workflow (staff uploads QR -> customer scans/re-requests -> staff completes). */
export class QrLoginFulfillmentFlow {
  constructor(private readonly deps: QrLoginFlowDeps) {}

  async beginQrPhotoUpload(
    botId: string,
    staffTgId: string,
    orderId: string,
    promptMessageId?: number,
  ): Promise<ManualActionResult & { orderLabel?: string }> {
    const auth = await this.deps.authorizeClaimer(botId, staffTgId, orderId);
    if (!auth.ok || !auth.order) return auth;
    const order = auth.order;
    await this.deps.clearPendingStaffInputKeys(botId, staffTgId);
    await this.deps.redis.set(
      qrUploadRedisKey(botId, staffTgId),
      JSON.stringify({ orderId, promptMessageId: promptMessageId ?? null }),
      'EX',
      600,
    );
    order.qrStatus = 'AWAITING_QR';
    await order.save();
    return { ok: true, orderLabel: orderDisplayNumber(order) };
  }

  async setQrUploadPromptMessageId(
    botId: string,
    staffTgId: string,
    promptMessageId: number,
    promptChatId?: string | number | null,
  ): Promise<void> {
    const key = qrUploadRedisKey(botId, staffTgId);
    const parsed = parsePendingPrompt(await this.deps.redis.get(key));
    if (!parsed) return;
    await this.deps.redis.set(
      key,
      JSON.stringify({ ...parsed, promptMessageId, promptChatId: promptChatId ?? parsed.promptChatId ?? null }),
      'EX',
      600,
    );
  }

  async getPendingQrUploadOrderId(botId: string, staffTgId: string): Promise<string | null> {
    const parsed = parsePendingPrompt(await this.deps.redis.get(qrUploadRedisKey(botId, staffTgId)));
    return parsed?.orderId ?? null;
  }

  async handleOperatorQrPhotoFileId(
    botId: string,
    staffTgId: string,
    fileId: string,
  ): Promise<(ManualActionResult & { promptMessageId?: number | null }) | null> {
    const parsed = parsePendingPrompt(await this.deps.redis.get(qrUploadRedisKey(botId, staffTgId)));
    if (!parsed) return null;
    try {
      const photoBase64 = await this.deps.registry.downloadBotFileBase64(botId, fileId);
      const res = await this.submitOperatorQrPhoto(botId, staffTgId, photoBase64, parsed.orderId);
      return { ...res, promptMessageId: parsed.promptMessageId };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to download QR image';
      return {
        ok: false,
        alert: `Failed to forward QR image: ${message}`,
        promptMessageId: parsed.promptMessageId,
      };
    }
  }

  async submitOperatorQrPhoto(
    botId: string,
    staffTgId: string,
    photoBase64: string,
    explicitOrderId?: string,
  ): Promise<ManualActionResult> {
    const key = qrUploadRedisKey(botId, staffTgId);
    const pending = parsePendingPrompt(await this.deps.redis.get(key));
    const orderId = explicitOrderId || pending?.orderId;
    if (!orderId) return { ok: false, alert: 'No pending QR upload for this operator.' };
    const auth = await this.deps.authorizeClaimer(botId, staffTgId, orderId);
    if (!auth.ok || !auth.order || !auth.staff) return auth;
    await this.deps.redis.del(key);

    const order = auth.order;
    const user = await this.deps.userModel
      .findById(order.userId)
      .select('telegramId')
      .lean()
      .exec();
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

    const orderLabel = orderDisplayNumber(order);
    await this.deps.notifications.enqueueCustomerMessage({
      chatId: user.telegramId,
      action: 'sendPhoto',
      photoBase64,
      photoFilename: `qr-${order.orderCode}.jpg`,
      replaceMessageId: order.customerMessageId ?? undefined,
      trackOrderCustomerMessage: true,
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

    const options = await this.deps.settings.getSettings();
    await this.deps.queue.enqueueOtpReminder(
      order.id,
      now.getTime(),
      options.customerOtpReminderMinutes * 60_000,
    );
    await this.deps.queue.enqueueOtpTimeout(
      order.id,
      now.getTime(),
      options.customerOtpTimeoutMinutes * 60_000,
    );
    await this.deps.refreshGroupCard(
      order,
      'QR code sent to customer. Waiting for scan confirmation.',
    );

    return { ok: true, alert: `QR code sent to customer for order ${orderLabel}.` };
  }

  async handleCustomerQrScanDone(
    userId: string,
    orderId: string,
  ): Promise<{ orderCode: string; orderLabel: string }> {
    const order = await this.deps.orderModel
      .findOne({ _id: orderId, userId, status: OrderStatus.IN_PROGRESS_MANUAL })
      .exec();
    if (!order) {
      throw new NotFoundException('This order is no longer active for QR confirmation');
    }

    const now = new Date();
    if (order.awaitingCustomerInfo && order.customerInfoRequestedAt) {
      order.slaPausedDurationMs += Math.max(
        0,
        now.getTime() - order.customerInfoRequestedAt.getTime(),
      );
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

    const orderLabel = orderDisplayNumber(order);
    await this.deps.notifyAssignedOperatorDm(
      order,
      `<b>QR Scan Done — Order ${escapeHtml(orderLabel)}</b>\nCustomer confirmed scanning the QR code. Please complete the top-up and tap <b>COMPLETED</b> on the group order card.`,
      'ORDER_QR_SCAN_DONE',
    );
    await this.deps.refreshGroupCard(order, 'Customer clicked Scan Done. Complete top-up now.');

    const options = await this.deps.settings.getSettings();
    const activeElapsed =
      now.getTime() - (order.claimedAt?.getTime() ?? now.getTime()) - order.slaPausedDurationMs;
    const remaining = Math.max(0, options.manualSlaMinutes * 60_000 - activeElapsed);
    await this.deps.queue.enqueueManualSlaWarning(order.id, remaining, now.getTime());

    return { orderCode: order.orderCode, orderLabel };
  }

  async handleCustomerQrExpired(
    userId: string,
    orderId: string,
  ): Promise<{ orderCode: string; orderLabel: string }> {
    const order = await this.deps.orderModel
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

    const orderLabel = orderDisplayNumber(order);
    await this.deps.notifyAssignedOperatorDm(
      order,
      `<b>QR Expired — Order ${escapeHtml(orderLabel)}</b>\nCustomer requested a new QR code. Tap <b>Send New QR</b> on the group order card.`,
      'ORDER_QR_EXPIRED_REQUEST',
    );
    await this.deps.refreshGroupCard(
      order,
      'Customer requested a new QR code (previous QR expired).',
    );

    return { orderCode: order.orderCode, orderLabel };
  }
}
