import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Worker } from 'bullmq';
import { Api, InputFile } from 'grammy';
import { BullMqNotificationTransport } from './notifications.service';
import {
  CUSTOMER_BOT_ID,
  NOTIFICATION_TRANSPORT,
  NotificationTransport,
  parseRedisConnectionOptions,
  TelegramNotificationJobData,
} from './notifications.types';
import { withButtonIcons } from './button-icons';
import {
  editHtmlWithEmojiFallback,
  executeWithEmojiFallback,
  extractTelegramErrorInfo,
  sendHtmlWithEmojiFallback,
  TelegramHtmlApi,
} from './telegram-html.util';

export interface OrderCustomerMessageTracker {
  getCustomerMessageId(orderId: string): Promise<number | null>;
  setCustomerMessageId(orderId: string, messageId: number): Promise<void>;
}

function extractMessageId(result: unknown): number | null {
  if (typeof result === 'object' && result !== null && 'message_id' in result) {
    const id = (result as { message_id?: unknown }).message_id;
    return typeof id === 'number' ? id : null;
  }
  return null;
}

@Injectable()
export class NotificationsWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsWorker.name);
  private readonly workers = new Map<string, Worker<TelegramNotificationJobData>>();
  private readonly apis = new Map<string, Api>();
  private readonly tokenResolvers = new Map<string, () => string | undefined>();
  private orderMessageTracker?: OrderCustomerMessageTracker;

  constructor(
    private readonly configService: ConfigService,
    @Optional()
    @Inject(NOTIFICATION_TRANSPORT)
    private readonly transport?: NotificationTransport,
  ) {}

  onModuleInit(): void {
    if (this.configService.get<string>('NODE_ENV') === 'test') {
      return;
    }
    this.ensureWorkerForBot(CUSTOMER_BOT_ID);
  }

  /** Registers a dynamic token lookup for an Order Bot queue in later phases. */
  registerBotTokenResolver(botId: string, resolver: () => string | undefined): void {
    this.tokenResolvers.set(botId.trim(), resolver);
  }

  /** Registers an order customer-message tracker so async updates replace the single order card. */
  registerOrderMessageTracker(tracker: OrderCustomerMessageTracker): void {
    this.orderMessageTracker = tracker;
  }

  /** Starts (or returns) the per-bot rate-limited BullMQ worker for `tg-notify-<botId>`. */
  ensureWorkerForBot(botId: string): Worker<TelegramNotificationJobData> {
    const queueName = BullMqNotificationTransport.queueNameForBot(botId);
    const existing = this.workers.get(queueName);
    if (existing) {
      return existing;
    }

    const connection = parseRedisConnectionOptions(
      this.configService.get<string>('REDIS_URL', 'redis://127.0.0.1:6379'),
    );
    const worker = new Worker<TelegramNotificationJobData>(
      queueName,
      async (job) => this.dispatchJob(job),
      BullMqNotificationTransport.workerOptions(connection),
    );

    worker.on('failed', (job, err) => {
      this.logger.warn(
        `Notification job failed queue=${queueName} jobId=${job?.id ?? 'unknown'}: ${err.message}`,
      );
    });
    worker.on('error', (err) => {
      this.logger.error(`BullMQ worker error queue=${queueName}: ${err.message}`);
    });

    this.workers.set(queueName, worker);
    return worker;
  }

  private resolveApiForBot(botId: string): TelegramHtmlApi {
    const token =
      botId === CUSTOMER_BOT_ID
        ? this.configService.get<string>('CUSTOMER_BOT_TOKEN')?.trim()
        : this.tokenResolvers.get(botId)?.()?.trim();

    if (!token) {
      throw new Error(`No Telegram bot token configured for botId="${botId}"`);
    }

    const cacheKey = `${botId}:${token}`;
    let api = this.apis.get(cacheKey);
    if (!api) {
      api = new Api(token);
      this.apis.set(cacheKey, api);
    }
    return api;
  }

  /** Sends or edits a queued HTML Telegram notification with 400 emoji fallback, 403 skip, and 429 pacing. */
  async dispatchJob(
    job: { id?: string; data: TelegramNotificationJobData },
    apiOverride?: TelegramHtmlApi,
  ): Promise<void> {
    const {
      botId,
      chatId,
      html,
      action,
      photoBase64,
      photoFilename,
      messageId,
      replaceMessageId,
      trackOrderCustomerMessage,
      extra: rawExtra,
      metadata,
    } = job.data;
    const extra = botId === CUSTOMER_BOT_ID ? withButtonIcons(rawExtra) : rawExtra;
    const api = apiOverride ?? this.resolveApiForBot(botId);

    try {
      if (action === 'editMessageText' && typeof messageId === 'number') {
        await editHtmlWithEmojiFallback(api, chatId, messageId, html, extra);
        return;
      }

      const trackedOrderId =
        trackOrderCustomerMessage && botId === CUSTOMER_BOT_ID && metadata?.orderId
          ? metadata.orderId
          : null;

      let messageIdToDelete = typeof replaceMessageId === 'number' ? replaceMessageId : null;
      if (trackedOrderId && this.orderMessageTracker) {
        const latestTracked = await this.orderMessageTracker
          .getCustomerMessageId(trackedOrderId)
          .catch(() => null);
        if (typeof latestTracked === 'number') {
          messageIdToDelete = latestTracked;
        }
      }

      if (typeof messageIdToDelete === 'number' && typeof api.deleteMessage === 'function') {
        await api.deleteMessage(chatId, messageIdToDelete).catch(() => undefined);
      }

      let sentResult: unknown;
      if (action === 'sendPhoto' && photoBase64) {
        const photoApi = api as unknown as {
          sendPhoto?: (
            targetChatId: string | number,
            photo: InputFile,
            other?: Record<string, unknown>,
          ) => Promise<unknown>;
        };
        if (typeof photoApi.sendPhoto === 'function') {
          const sendPhoto = photoApi.sendPhoto.bind(photoApi);
          sentResult = await executeWithEmojiFallback(html, extra, (caption, resolvedExtra) =>
            sendPhoto(
              chatId,
              new InputFile(Buffer.from(photoBase64, 'base64'), photoFilename || 'qr-login.jpg'),
              { caption, parse_mode: 'HTML', ...(resolvedExtra ?? {}) },
            ),
          );
        } else {
          sentResult = await sendHtmlWithEmojiFallback(api, chatId, html, extra);
        }
      } else {
        sentResult = await sendHtmlWithEmojiFallback(api, chatId, html, extra);
      }

      const newMessageId = extractMessageId(sentResult);
      if (trackedOrderId && typeof newMessageId === 'number' && this.orderMessageTracker) {
        await this.orderMessageTracker
          .setCustomerMessageId(trackedOrderId, newMessageId)
          .catch(() => undefined);
      }
    } catch (err: unknown) {
      const info = extractTelegramErrorInfo(err);

      const isPermanentSkip =
        info.errorCode === 403 ||
        (info.errorCode === 400 &&
          (/chat not found|user is deactivated|message is not modified/i.test(info.description) ||
            (action === 'editMessageText' &&
              /message to edit not found|message can't be edited|there is no text in the message to edit/i.test(
                info.description,
              ))));
      if (isPermanentSkip) {
        this.logger.warn(
          `Skipping non-retryable Telegram notification bot=${botId} chatId=${chatId} jobId=${job.id ?? 'n/a'}: ${info.errorCode} ${info.description}`,
        );
        return;
      }

      if (info.errorCode === 429) {
        const descMatch = info.description.match(/retry after\s+(\d+)/i);
        const retryAfterSec =
          info.retryAfterSeconds ?? (descMatch ? Number(descMatch[1]) : 5);
        const retryAfterMs = Math.max(1000, Math.ceil((retryAfterSec || 5) * 1000));

        this.logger.warn(
          `Telegram 429 rate limit on bot=${botId} jobId=${job.id ?? 'n/a'}; throttling queue for ${retryAfterMs}ms`,
        );
        if (this.transport?.rateLimitBot) {
          await this.transport.rateLimitBot(botId, retryAfterMs);
        }
        throw Worker.RateLimitError();
      }

      this.logger.error(
        `Telegram notification dispatch error bot=${botId} chatId=${chatId} jobId=${job.id ?? 'n/a'}: ${info.errorCode ?? 'ERR'} ${info.description || (err instanceof Error ? err.message : String(err))}`,
      );
      throw err;
    }
  }

  async onModuleDestroy(): Promise<void> {
    const activeWorkers = Array.from(this.workers.values());
    this.workers.clear();
    this.apis.clear();
    await Promise.allSettled(activeWorkers.map((worker) => worker.close()));
  }
}
