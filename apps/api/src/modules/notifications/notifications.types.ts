import type { ConnectionOptions, RedisOptions } from 'bullmq';
import type { TelegramSendExtra } from './telegram-html.util';

export const NOTIFICATION_TRANSPORT = 'NOTIFICATION_TRANSPORT';
export const CUSTOMER_BOT_ID = 'customer';
export const TELEGRAM_QUEUE_PREFIX = 'tg-notify-';
export const TELEGRAM_WORKER_LIMITER = { max: 20, duration: 1000 } as const;

export interface NotificationMetadata {
  kind?: string;
  orderId?: string;
  userId?: string;
  txId?: string;
}

export interface TelegramNotificationJobData {
  botId: string;
  chatId: string;
  html: string;
  action?: 'sendMessage' | 'editMessageText' | 'sendPhoto';
  photoBase64?: string;
  photoFilename?: string;
  messageId?: number;
  replaceMessageId?: number;
  trackOrderCustomerMessage?: boolean;
  extra?: TelegramSendExtra;
  metadata?: NotificationMetadata;
}

export interface EnqueueCustomerMessageInput {
  chatId: string | number;
  html: string;
  action?: 'sendMessage' | 'editMessageText' | 'sendPhoto';
  photoBase64?: string;
  photoFilename?: string;
  messageId?: number;
  replaceMessageId?: number;
  trackOrderCustomerMessage?: boolean;
  extra?: TelegramSendExtra;
  jobId?: string;
  metadata?: NotificationMetadata;
}

export interface EnqueueBotMessageInput extends EnqueueCustomerMessageInput {
  botId: string;
}

export interface NotificationTransport {
  enqueue(job: TelegramNotificationJobData, options?: { jobId?: string }): Promise<void>;
  rateLimitBot?(botId: string, durationMs: number): Promise<void>;
  close?(): Promise<void>;
}

/** Parses a REDIS_URL into BullMQ ConnectionOptions with `maxRetriesPerRequest: null`. */
export function parseRedisConnectionOptions(redisUrl?: string): ConnectionOptions {
  const raw = redisUrl?.trim() || 'redis://127.0.0.1:6379';
  const url = new URL(raw);

  const options: RedisOptions = {
    host: url.hostname || '127.0.0.1',
    port: url.port ? Number(url.port) : 6379,
    maxRetriesPerRequest: null,
  };

  if (url.username) {
    options.username = decodeURIComponent(url.username);
  }
  if (url.password) {
    options.password = decodeURIComponent(url.password);
  }
  if (url.pathname && url.pathname.length > 1) {
    const dbNum = Number(url.pathname.slice(1));
    if (Number.isInteger(dbNum) && dbNum >= 0) {
      options.db = dbNum;
    }
  }
  if (url.protocol === 'rediss:') {
    options.tls = {};
  }

  return options;
}
