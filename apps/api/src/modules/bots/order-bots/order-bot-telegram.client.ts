import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Api } from 'grammy';
import { IOrderBotTelegramClient, TelegramBotIdentity } from './order-bot.types';

@Injectable()
export class OrderBotTelegramClient implements IOrderBotTelegramClient {
  constructor(@Optional() private readonly configService?: ConfigService) {}

  private createApi(token: string): Api {
    const raw = Number(this.configService?.get<string>('TELEGRAM_API_TIMEOUT_MS', '8000') ?? 8000);
    const timeoutMs = Number.isFinite(raw) && raw > 0 ? Math.trunc(raw) : 8000;
    return new Api(token, {
      timeoutSeconds: Math.max(1, Math.ceil(timeoutMs / 1000)),
    });
  }

  async getMe(token: string): Promise<TelegramBotIdentity> {
    const me = await this.createApi(token).getMe();
    if (!me.username) throw new Error('Telegram bot must have a username');
    return { id: me.id, username: me.username, firstName: me.first_name };
  }

  async setWebhook(token: string, url: string, secretToken: string): Promise<void> {
    await this.createApi(token).setWebhook(url, { secret_token: secretToken });
  }

  async deleteWebhook(token: string): Promise<void> {
    await this.createApi(token).deleteWebhook();
  }

  async sendTestMessage(
    token: string,
    chatId: string,
    html: string,
    threadId?: number | null,
  ): Promise<void> {
    await this.createApi(token).sendMessage(chatId, html, {
      parse_mode: 'HTML',
      ...(threadId ? { message_thread_id: threadId } : {}),
    });
  }
}
