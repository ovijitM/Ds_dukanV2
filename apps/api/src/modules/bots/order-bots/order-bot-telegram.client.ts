import { Injectable } from '@nestjs/common';
import { Api } from 'grammy';
import { IOrderBotTelegramClient, TelegramBotIdentity } from './order-bot.types';

@Injectable()
export class OrderBotTelegramClient implements IOrderBotTelegramClient {
  async getMe(token: string): Promise<TelegramBotIdentity> {
    const me = await new Api(token).getMe();
    if (!me.username) throw new Error('Telegram bot must have a username');
    return { id: me.id, username: me.username };
  }

  async setWebhook(token: string, url: string, secretToken: string): Promise<void> {
    await new Api(token).setWebhook(url, { secret_token: secretToken });
  }

  async deleteWebhook(token: string): Promise<void> {
    await new Api(token).deleteWebhook();
  }

  async sendTestMessage(
    token: string,
    chatId: string,
    html: string,
    threadId?: number | null,
  ): Promise<void> {
    await new Api(token).sendMessage(chatId, html, {
      parse_mode: 'HTML',
      ...(threadId ? { message_thread_id: threadId } : {}),
    });
  }
}
