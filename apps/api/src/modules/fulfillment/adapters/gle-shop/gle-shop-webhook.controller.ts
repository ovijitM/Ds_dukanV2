import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Order, OrderDocument } from '../../../orders/schemas/order.schema';
import { FulfillmentQueueService } from '../../fulfillment-queue.service';
import { GleShopApiClient } from './gle-shop-api.client';

const MAX_WEBHOOK_AGE_SECONDS = 300;

export function verifyGleShopWebhookSignature(params: {
  rawBody: string;
  timestampHeader: string | string[] | undefined;
  signatureHeader: string | string[] | undefined;
  secret: string;
  nowMs?: number;
}): boolean {
  const secret = params.secret.trim();
  if (!secret) return false;

  const timestampRaw = Array.isArray(params.timestampHeader)
    ? params.timestampHeader[0]
    : params.timestampHeader;
  const signatureRaw = Array.isArray(params.signatureHeader)
    ? params.signatureHeader[0]
    : params.signatureHeader;
  if (!timestampRaw || !signatureRaw) return false;

  const timestampSec = Number(timestampRaw);
  if (!Number.isFinite(timestampSec)) return false;

  const nowSec = (params.nowMs ?? Date.now()) / 1000;
  if (Math.abs(nowSec - timestampSec) > MAX_WEBHOOK_AGE_SECONDS) {
    return false;
  }

  const expected =
    'sha256=' +
    createHmac('sha256', secret)
      .update(`${timestampRaw}.${params.rawBody}`)
      .digest('hex');

  const gotBuf = Buffer.from(signatureRaw, 'utf8');
  const wantBuf = Buffer.from(expected, 'utf8');
  return gotBuf.length === wantBuf.length && timingSafeEqual(gotBuf, wantBuf);
}

interface GleWebhookBody {
  event?: string;
  data?: {
    order_id?: string;
    merchant_order_id?: string;
    order_status?: string;
  };
}

@Controller('webhooks/gle-shop')
export class GleShopWebhookController {
  private readonly logger = new Logger(GleShopWebhookController.name);

  constructor(
    private readonly gleClient: GleShopApiClient,
    private readonly queue: FulfillmentQueueService,
    @InjectModel(Order.name) private readonly orderModel: Model<OrderDocument>,
  ) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async handleWebhook(
    @Req() req: { rawBody?: string },
    @Headers('x-webhook-timestamp') timestampHeader: string | string[] | undefined,
    @Headers('x-webhook-signature') signatureHeader: string | string[] | undefined,
    @Headers('x-order-id') orderIdHeader: string | string[] | undefined,
    @Body() body: GleWebhookBody,
  ): Promise<{ ok: true }> {
    const secret = this.gleClient.getWebhookSecret();
    const rawBody = typeof req?.rawBody === 'string' ? req.rawBody : JSON.stringify(body ?? {});

    if (
      !verifyGleShopWebhookSignature({
        rawBody,
        timestampHeader,
        signatureHeader,
        secret,
      })
    ) {
      throw new UnauthorizedException('Invalid GLE Shop webhook signature');
    }

    if (!body || typeof body !== 'object') {
      throw new BadRequestException('Invalid GLE Shop webhook payload');
    }

    const rawMerchantOrderId = body.data?.merchant_order_id?.trim() ?? '';
    // Handle quantity-split webhooks like ORDER-1001-q1 by stripping trailing -qN if needed
    const baseMerchantOrderId = rawMerchantOrderId.replace(/-q\d+$/i, '');
    const gleOrderId =
      body.data?.order_id?.trim() ||
      (Array.isArray(orderIdHeader) ? orderIdHeader[0] : orderIdHeader)?.trim() ||
      '';

    const queryOr: Array<Record<string, unknown>> = [];
    if (baseMerchantOrderId) queryOr.push({ orderCode: baseMerchantOrderId });
    if (rawMerchantOrderId && rawMerchantOrderId !== baseMerchantOrderId) {
      queryOr.push({ orderCode: rawMerchantOrderId });
    }
    if (gleOrderId) queryOr.push({ externalApiRef: gleOrderId });

    if (queryOr.length > 0) {
      const order = await this.orderModel.findOne({ $or: queryOr }).select('_id orderCode').exec();
      if (order) {
        const key = `gle-wh-${Date.now()}`;
        await this.queue.enqueueApiStatusPoll(order.id, 1, 0, key).catch((err: unknown) => {
          this.logger.warn(
            `Failed enqueuing poll from GLE webhook for order=${order.orderCode}: ${err instanceof Error ? err.message : String(err)}`,
          );
        });
      }
    }

    return { ok: true };
  }
}
