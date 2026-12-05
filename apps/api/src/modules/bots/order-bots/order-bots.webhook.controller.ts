import { BadRequestException, Body, Controller, Headers, HttpCode, HttpStatus, Param, Post, UnauthorizedException } from '@nestjs/common';
import { OrderBotRegistryService } from './order-bot-registry.service';

@Controller('webhooks/telegram/order-bot')
export class OrderBotsWebhookController {
  constructor(private readonly registry: OrderBotRegistryService) {}

  @Post(':botId')
  @HttpCode(HttpStatus.OK)
  async receive(
    @Param('botId') botId: string,
    @Headers('x-telegram-bot-api-secret-token') secret: string | undefined,
    @Body() update: unknown,
  ): Promise<{ ok: true }> {
    if (!(await this.registry.verifyWebhookSecret(botId, secret))) {
      throw new UnauthorizedException('Invalid Telegram webhook secret');
    }
    if (!this.isTelegramUpdate(update)) throw new BadRequestException('Invalid Telegram update payload');
    await this.registry.processUpdate(botId, update);
    return { ok: true };
  }

  private isTelegramUpdate(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value) &&
      typeof (value as Record<string, unknown>).update_id === 'number';
  }
}
