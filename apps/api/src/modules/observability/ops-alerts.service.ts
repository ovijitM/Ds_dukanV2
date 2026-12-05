import { Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS_CLIENT } from '../../common/redis/redis.module';
import { NotificationsService } from '../notifications/notifications.service';
import { escapeHtml } from '../notifications/telegram-html.util';
import { SettingsService } from '../settings/settings.service';
import { OpsAlertInput } from './observability.types';

@Injectable()
export class OpsAlertsService {
  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly settingsService: SettingsService,
    private readonly notificationsService: NotificationsService,
  ) {}

  /** Dispatches a Redis-throttled HTML operations alert to settings.opsAlertChatId. */
  async sendAlert(input: OpsAlertInput): Promise<{ sent: boolean; reason?: string }> {
    const cooldown = Math.max(10, Math.trunc(input.cooldownSeconds ?? 300));
    const dedupRedisKey = `ops:alert:${input.dedupKey}`;
    const acquired = await this.redis.set(dedupRedisKey, '1', 'EX', cooldown, 'NX');
    if (acquired !== 'OK') {
      return { sent: false, reason: 'throttled' };
    }

    const settings = await this.settingsService.getSettings();
    const chatId = settings.opsAlertChatId?.trim();
    if (!chatId) {
      return { sent: false, reason: 'ops_chat_not_configured' };
    }

    const severity = (input.severity ?? 'warning').toUpperCase();
    const html = [
      `<b>[${escapeHtml(severity)}] ${escapeHtml(input.title)}</b>`,
      escapeHtml(input.detail),
    ].join('\n');

    await this.notificationsService.enqueueCustomerMessage({
      chatId,
      html,
      metadata: {
        kind: 'ops_alert',
        dedupKey: input.dedupKey,
        severity,
      },
    });

    return { sent: true };
  }
}
