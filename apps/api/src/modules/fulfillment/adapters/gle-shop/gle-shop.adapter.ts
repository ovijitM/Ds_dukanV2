import { Injectable, Logger } from '@nestjs/common';
import {
  ITopupProviderAdapter,
  NicknameCheckResult,
  TopupParams,
  TopupPollContext,
  TopupStatusResult,
  TopupSubmitResult,
} from '../topup-adapter.interface';
import {
  GleShopApiClient,
  GleShopHttpError,
  GleShopOrderData,
  GleShopOrderItemResult,
} from './gle-shop-api.client';

const RECOVERY_ERROR_CODES = new Set([
  'ORDER_ALREADY_EXISTS',
  'ORDER_NOT_SAVED',
  'SERVICE_UNAVAILABLE',
]);

function extractVoucherStrings(items?: GleShopOrderItemResult[]): string[] {
  if (!Array.isArray(items)) return [];
  const out: string[] = [];
  for (const item of items) {
    if (!Array.isArray(item.vouchers)) continue;
    for (const v of item.vouchers) {
      if (typeof v === 'string' && v.trim()) {
        out.push(v.trim());
      } else if (v && typeof v === 'object') {
        const parts = [v.code, v.pin, v.serial].filter(
          (p): p is string => typeof p === 'string' && p.trim().length > 0,
        );
        if (parts.length > 0) out.push(parts.join(' | '));
      }
    }
  }
  return out;
}

@Injectable()
export class GleShopAdapter implements ITopupProviderAdapter {
  readonly providerKey = 'gle_shop';
  private readonly logger = new Logger(GleShopAdapter.name);

  constructor(private readonly client: GleShopApiClient) {}

  /** GLE Shop does not expose a player nickname check API; return UNAVAILABLE so checkout proceeds. */
  async checkNickname(_params: TopupParams): Promise<NicknameCheckResult> {
    return {
      status: 'UNAVAILABLE',
      reason: 'Nickname lookup is not provided by GLE Shop',
    };
  }

  async submitTopup(params: TopupParams): Promise<TopupSubmitResult> {
    if (!this.client.isConfigured()) {
      return {
        status: 'FALLBACK_MANUAL',
        reason: 'GLE_SHOP_API_KEY is not configured',
        errorCodes: ['API_KEY_MISSING'],
      };
    }

    const packageCode = params.packageCode?.trim();
    if (!packageCode) {
      return {
        status: 'FALLBACK_MANUAL',
        reason: 'GLE Shop product_code (apiPackageCode) is missing on package',
        errorCodes: ['PACKAGE_CODE_MISSING'],
      };
    }

    const quantity = Math.max(1, Math.trunc(params.quantity ?? 1));
    const userId = params.playerId.trim();
    const server = params.server?.trim();
    const webhookUrl = this.client.getWebhookUrl();

    try {
      const response = await this.client.placeOrder({
        merchant_order_id: params.orderCode,
        items: [{ product_code: packageCode, quantity }],
        ...(userId ? { user_id: userId } : {}),
        ...(server ? { server } : {}),
        ...(webhookUrl ? { webhook_url: webhookUrl } : {}),
      });

      const orderId = response.data?.order_id ?? response.order_id ?? '';
      return this.mapOrderData(orderId, response.data, response.message);
    } catch (error) {
      if (error instanceof GleShopHttpError) {
        const code = error.errorCode?.toUpperCase() ?? null;

        // Idempotent recovery: NEVER generate a new merchant_order_id when the order might already exist
        if (
          error.status === 409 ||
          error.status === 503 ||
          error.status === 502 ||
          error.status === 504 ||
          (code !== null && RECOVERY_ERROR_CODES.has(code))
        ) {
          this.logger.warn(
            `GLE Shop submit returned HTTP ${error.status} (${code ?? error.message}) for ${params.orderCode}; checking order_status before failing`,
          );
          const recovered = await this.tryRecoverByMerchantOrderId(params.orderCode);
          if (recovered) return recovered;

          return {
            status: 'AMBIGUOUS',
            reason: `GLE Shop transient error (${code ?? `HTTP ${error.status}`}): ${error.message}`,
          };
        }

        if (error.status === 429) {
          return {
            status: 'AMBIGUOUS',
            reason: `GLE Shop rate limited${error.retryAfterSeconds ? ` (retry after ${error.retryAfterSeconds}s)` : ''}`,
          };
        }

        // Known non-charged failure / stock / balance / price / auth / validation errors -> Admin escalation
        return {
          status: 'FALLBACK_MANUAL',
          reason: `GLE Shop ${code ?? `HTTP ${error.status}`}: ${error.message}`,
          errorCodes: code ? [code] : [`HTTP_${error.status}`],
        };
      }

      // Network timeout / dropped connection: check order_status with same merchant_order_id first!
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `GLE Shop network/timeout error on submit for ${params.orderCode}: ${msg}; checking order_status`,
      );
      const recovered = await this.tryRecoverByMerchantOrderId(params.orderCode);
      if (recovered) return recovered;

      return {
        status: 'AMBIGUOUS',
        reason: `GLE Shop network error: ${msg}`,
      };
    }
  }

  async pollStatus(orderCode: string, context?: TopupPollContext): Promise<TopupStatusResult> {
    if (!this.client.isConfigured()) {
      return {
        status: 'FALLBACK_MANUAL',
        reason: 'GLE_SHOP_API_KEY is not configured',
        errorCodes: ['API_KEY_MISSING'],
      };
    }

    const externalRef = context?.externalApiRef?.trim();
    try {
      const response = await this.client.getOrderStatus(
        externalRef ? { orderId: externalRef } : { merchantOrderId: orderCode },
      );
      const orderId = response.data?.order_id ?? externalRef ?? orderCode;
      return this.mapOrderData(orderId, response.data, response.message);
    } catch (error) {
      if (error instanceof GleShopHttpError) {
        const code = error.errorCode?.toUpperCase() ?? null;
        if (error.status === 400 && (code === 'PRICE_NOT_MATCH' || code === 'PRICE_MISMATCH')) {
          return {
            status: 'FALLBACK_MANUAL',
            externalApiRef: externalRef || undefined,
            reason: `GLE Shop ${code}: ${error.message}`,
            errorCodes: [code],
          };
        }
        if (error.status === 404) {
          return {
            status: 'AMBIGUOUS',
            reason: `GLE Shop order not found yet (${orderCode}): ${error.message}`,
          };
        }
        return {
          status: 'AMBIGUOUS',
          reason: `GLE Shop status check HTTP ${error.status}: ${error.message}`,
        };
      }
      return {
        status: 'AMBIGUOUS',
        reason: `GLE Shop status check failed: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }

  private async tryRecoverByMerchantOrderId(
    merchantOrderId: string,
  ): Promise<TopupSubmitResult | null> {
    try {
      const statusRes = await this.client.getOrderStatus({ merchantOrderId });
      if (statusRes.data?.order_id || statusRes.data?.order_status) {
        const orderId = statusRes.data.order_id ?? merchantOrderId;
        return this.mapOrderData(orderId, statusRes.data, statusRes.message);
      }
      return null;
    } catch {
      return null;
    }
  }

  private mapOrderData(
    orderId: string,
    data?: GleShopOrderData,
    message?: string,
  ): TopupSubmitResult {
    const orderStatus = (data?.order_status ?? '').trim().toUpperCase();
    const ref = orderId || data?.order_id || data?.merchant_order_id || 'gle-order';

    if (orderStatus === 'SUCCESS') {
      const vouchers = extractVoucherStrings(data?.items);
      return {
        status: 'SUCCESS',
        externalApiRef: ref,
        ...(vouchers.length > 0 ? { deliveredNote: vouchers.join('\n') } : {}),
      };
    }

    if (
      orderStatus === 'PENDING' ||
      orderStatus === 'PROCESSING' ||
      orderStatus === 'PAID' ||
      orderStatus === ''
    ) {
      return {
        status: 'PENDING_JOB',
        externalApiRef: ref,
        reason: message || `GLE Shop order ${orderStatus || 'PENDING'}`,
      };
    }

    if (orderStatus === 'PARTIALLY_COMPLETED') {
      const summary = (data?.items ?? [])
        .map(
          (item) =>
            `${item.product_code ?? 'item'}: ${item.fulfilled_quantity ?? 0}/${item.requested_quantity ?? item.quantity ?? 1} (${item.item_status ?? 'UNKNOWN'})`,
        )
        .join('; ');
      return {
        status: 'FALLBACK_MANUAL',
        externalApiRef: ref,
        reason: `GLE Shop PARTIALLY_COMPLETED (${ref})${summary ? ` — ${summary}` : ''}`,
        errorCodes: ['PARTIALLY_COMPLETED'],
      };
    }

    if (
      orderStatus === 'REFUNDED' ||
      orderStatus === 'CANCELLED' ||
      orderStatus === 'PRICE_MISMATCH'
    ) {
      return {
        status: 'FALLBACK_MANUAL',
        externalApiRef: ref,
        reason: `GLE Shop order ${orderStatus} (${ref})${message ? `: ${message}` : ''}`,
        errorCodes: [orderStatus],
      };
    }

    return {
      status: 'AMBIGUOUS',
      reason: `GLE Shop unexpected order_status=${orderStatus || 'UNKNOWN'} (${ref})`,
    };
  }
}
