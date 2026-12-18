import type { Context, MiddlewareFn } from 'grammy';

export const ORDER_BOT_TELEGRAM_CLIENT = 'ORDER_BOT_TELEGRAM_CLIENT';
export const ORDER_BOTS_PUBSUB_CHANNEL = 'ORDER_BOTS_PUBSUB_CHANNEL';

export interface TelegramBotIdentity {
  id: number;
  username: string;
  firstName?: string;
}

export interface IOrderBotTelegramClient {
  getMe(token: string): Promise<TelegramBotIdentity>;
  setWebhook(token: string, url: string, secretToken: string): Promise<void>;
  deleteWebhook(token: string): Promise<void>;
  sendTestMessage(token: string, chatId: string, html: string, threadId?: number | null): Promise<void>;
}

export type OrderBotContext = Context & { orderBotId: string };

export interface RuntimeOrderBot {
  botId: string;
  telegramId: string;
  username: string;
  bot: import('grammy').Bot<OrderBotContext>;
}

export type OrderBotUpdateHandler = MiddlewareFn<OrderBotContext>;

export interface OrderBotSafeView {
  id: string;
  name: string;
  botTelegramId: string;
  botUsername: string;
  status: string;
  isWebhookEnabled: boolean;
  lastError: string | null;
  lastHealthCheckAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
