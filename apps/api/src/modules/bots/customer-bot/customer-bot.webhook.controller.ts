import { createHash, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Update } from 'grammy/types';
import { CustomerBotService } from './customer-bot.service';

function verifyWebhookSecret(
  providedHeader: string | string[] | undefined,
  expectedSecret: string | undefined,
): boolean {
  const normalizedExpected = expectedSecret?.trim();
  if (!normalizedExpected) {
    return false;
  }
  const provided = Array.isArray(providedHeader) ? providedHeader[0] : providedHeader;
  if (typeof provided !== 'string' || provided.length === 0) {
    return false;
  }
  const expectedDigest = createHash('sha256').update(normalizedExpected, 'utf8').digest();
  const providedDigest = createHash('sha256').update(provided, 'utf8').digest();
  return timingSafeEqual(expectedDigest, providedDigest);
}

@Controller('webhooks/telegram/customer')
export class CustomerBotWebhookController {
  constructor(
    private readonly configService: ConfigService,
    private readonly customerBotService: CustomerBotService,
  ) {}

  /** Receives Telegram webhook updates after constant-time secret header verification. */
  @Post()
  @HttpCode(HttpStatus.OK)
  async handleWebhook(
    @Headers('x-telegram-bot-api-secret-token') secretToken: string | string[] | undefined,
    @Body() body: unknown,
  ): Promise<{ ok: true }> {
    const expectedSecret = this.configService.get<string>('CUSTOMER_BOT_WEBHOOK_SECRET');
    if (!verifyWebhookSecret(secretToken, expectedSecret)) {
      throw new UnauthorizedException('Invalid Telegram webhook secret token');
    }

    if (
      typeof body !== 'object' ||
      body === null ||
      typeof (body as Partial<Update>).update_id !== 'number'
    ) {
      throw new BadRequestException('Invalid Telegram update payload');
    }

    await this.customerBotService.processUpdate(body as Update);
    return { ok: true };
  }
}
