import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConnectionOptions, Queue, WorkerOptions } from 'bullmq';
import {
  CUSTOMER_BOT_ID,
  EnqueueBotMessageInput,
  EnqueueCustomerMessageInput,
  NOTIFICATION_TRANSPORT,
  NotificationTransport,
  parseRedisConnectionOptions,
  TELEGRAM_QUEUE_PREFIX,
  TELEGRAM_WORKER_LIMITER,
  TelegramNotificationJobData,
} from './notifications.types';

export interface EnqueuedNotificationRecord extends TelegramNotificationJobData {
  jobId?: string;
  enqueuedAt: Date;
}

/** Deterministic in-memory notification transport used when NODE_ENV === 'test'. */
export class InMemoryNotificationTransport implements NotificationTransport {
  readonly records: EnqueuedNotificationRecord[] = [];
  readonly rateLimits: Array<{ botId: string; durationMs: number; at: Date }> = [];

  async enqueue(
    job: TelegramNotificationJobData,
    options?: { jobId?: string },
  ): Promise<void> {
    this.records.push({
      ...job,
      jobId: options?.jobId,
      enqueuedAt: new Date(),
    });
  }

  async rateLimitBot(botId: string, durationMs: number): Promise<void> {
    this.rateLimits.push({ botId, durationMs, at: new Date() });
  }

  getJobs(): EnqueuedNotificationRecord[] {
    return [...this.records];
  }

  clear(): void {
    this.records.length = 0;
    this.rateLimits.length = 0;
  }
}

/** Per-bot BullMQ notification transport enforcing `< 25 msg/sec` pacing (`max: 20 / 1000ms`). */
export class BullMqNotificationTransport implements NotificationTransport, OnModuleDestroy {
  static readonly WORKER_LIMITER = TELEGRAM_WORKER_LIMITER;

  private readonly queues = new Map<string, Queue<TelegramNotificationJobData>>();
  private readonly connection: ConnectionOptions;

  constructor(redisUrl?: string) {
    this.connection = parseRedisConnectionOptions(redisUrl);
  }

  /** Returns the canonical BullMQ queue name (`tg-notify-<botId>`) for a bot identifier. */
  static queueNameForBot(botId: string): string {
    const normalized = botId.trim();
    if (!normalized || normalized.includes(':')) {
      throw new Error(`Invalid botId for notification queue: "${botId}"`);
    }
    return `${TELEGRAM_QUEUE_PREFIX}${normalized}`;
  }

  /** Returns shared BullMQ WorkerOptions configured with `< 25 msg/sec` per-bot limiter. */
  static workerOptions(connection: ConnectionOptions): WorkerOptions {
    return {
      connection,
      limiter: { ...BullMqNotificationTransport.WORKER_LIMITER },
      concurrency: 5,
    };
  }

  private getOrCreateQueue(botId: string): Queue<TelegramNotificationJobData> {
    const queueName = BullMqNotificationTransport.queueNameForBot(botId);
    const existing = this.queues.get(queueName);
    if (existing) {
      return existing;
    }

    const queue = new Queue<TelegramNotificationJobData>(queueName, {
      connection: this.connection,
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 500,
        removeOnFail: 1000,
      },
    });
    this.queues.set(queueName, queue);
    return queue;
  }

  async enqueue(
    job: TelegramNotificationJobData,
    options?: { jobId?: string },
  ): Promise<void> {
    const queue = this.getOrCreateQueue(job.botId);
    const sanitizedJobId = options?.jobId?.trim().replace(/:/g, '_');
    const jobName = job.metadata?.kind ?? 'telegram-notify';
    await queue.add(jobName, job, sanitizedJobId ? { jobId: sanitizedJobId } : undefined);
  }

  async rateLimitBot(botId: string, durationMs: number): Promise<void> {
    const queue = this.getOrCreateQueue(botId);
    await queue.rateLimit(durationMs);
  }

  async close(): Promise<void> {
    const queues = Array.from(this.queues.values());
    this.queues.clear();
    await Promise.allSettled(queues.map((queue) => queue.close()));
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }
}

@Injectable()
export class NotificationsService {
  constructor(
    @Inject(NOTIFICATION_TRANSPORT)
    private readonly transport: NotificationTransport,
  ) {}

  /** Enqueues an outbound HTML Telegram notification on a specific bot's rate-limited queue. */
  async enqueueBotMessage(input: EnqueueBotMessageInput): Promise<void> {
    const botId = input.botId.trim();
    const chatId = String(input.chatId).trim();
    if (!botId) {
      throw new Error('botId is required');
    }
    if (!chatId) {
      throw new Error('chatId is required');
    }
    if (!input.html) {
      throw new Error('Notification HTML body cannot be empty');
    }

    const job: TelegramNotificationJobData = {
      botId,
      chatId,
      html: input.html,
      action: input.action,
      photoBase64: input.photoBase64,
      photoFilename: input.photoFilename,
      messageId: input.messageId,
      replaceMessageId: input.replaceMessageId,
      trackOrderCustomerMessage: input.trackOrderCustomerMessage,
      extra: input.extra,
      metadata: input.metadata,
    };

    await this.transport.enqueue(job, input.jobId ? { jobId: input.jobId } : undefined);
  }

  /** Enqueues an outbound HTML notification onto the Main Customer Bot queue (`tg-notify-customer`). */
  async enqueueCustomerMessage(input: EnqueueCustomerMessageInput): Promise<void> {
    await this.enqueueBotMessage({
      ...input,
      botId: CUSTOMER_BOT_ID,
    });
  }
}
