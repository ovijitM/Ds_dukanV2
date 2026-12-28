import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const DEFAULT_GLE_SHOP_API_URL = 'https://reseller.gle-shop.com';
const DEFAULT_TIMEOUT_MS = 20_000;

export interface GleShopMerchantInfo {
  id: number;
  name: string;
  storeName?: string;
  level?: string;
  status?: string;
}

export interface GleShopBalanceResponse {
  success: boolean;
  merchant?: GleShopMerchantInfo;
  balance: number;
  currency?: string;
  formattedBalance?: string;
  ipWhitelistActive?: boolean;
  clientIp?: string;
  timestamp?: string;
}

export interface GleShopInputField {
  parameter: string;
  label?: string;
  type?: string;
  required?: boolean;
  options?: string[];
}

export interface GleShopPackageInfo {
  name?: string;
  slug?: string;
  product_name: string;
  product_code: string;
  price: string;
  process_time?: number;
  inputs?: GleShopInputField[];
  status?: string;
}

export interface GleShopOrderItemResult {
  product_code?: string;
  product_name?: string;
  quantity?: number;
  requested_quantity?: number;
  fulfilled_quantity?: number;
  price?: string;
  total?: string;
  item_status?: string;
  vouchers?: Array<string | { code?: string; serial?: string; pin?: string }>;
}

export interface GleShopOrderData {
  order_id?: string;
  merchant_order_id?: string;
  user_id?: string;
  server?: string;
  order_status?: string;
  total_amount?: string;
  items?: GleShopOrderItemResult[];
  refund_details?: unknown;
  fulfilled_at?: string;
  created_at?: string;
}

export interface GleShopPlaceOrderRequest {
  merchant_order_id: string;
  items: Array<{ product_code: string; quantity: number }>;
  user_id?: string;
  server?: string;
  additional_field1?: string;
  additional_field2?: string;
  webhook_url?: string;
}

export interface GleShopPlaceOrderResponse {
  success?: boolean;
  status?: string;
  code?: number;
  message?: string;
  order_id?: string;
  merchant_order_id?: string;
  total_paid?: string;
  data?: GleShopOrderData;
}

export interface GleShopOrderStatusResponse {
  status?: string;
  success?: boolean;
  code?: number;
  message?: string;
  data?: GleShopOrderData;
}

export class GleShopHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly errorCode: string | null,
    public readonly retryAfterSeconds: number | null,
    public readonly rawBody: unknown,
    message: string,
  ) {
    super(message);
    this.name = 'GleShopHttpError';
  }
}

@Injectable()
export class GleShopApiClient {
  constructor(@Optional() private readonly configService?: ConfigService) {}

  getBaseUrl(): string {
    const raw =
      this.configService?.get<string>('GLE_SHOP_API_URL') ??
      process.env.GLE_SHOP_API_URL ??
      DEFAULT_GLE_SHOP_API_URL;
    return raw.trim().replace(/\/+$/, '') || DEFAULT_GLE_SHOP_API_URL;
  }

  getApiKey(): string {
    return (
      this.configService?.get<string>('GLE_SHOP_API_KEY') ??
      process.env.GLE_SHOP_API_KEY ??
      ''
    ).trim();
  }

  getWebhookUrl(): string | null {
    const raw = (
      this.configService?.get<string>('GLE_SHOP_WEBHOOK_URL') ??
      process.env.GLE_SHOP_WEBHOOK_URL ??
      ''
    ).trim();
    if (!raw || !/^https:\/\//i.test(raw)) return null;
    return raw;
  }

  getWebhookSecret(): string {
    return (
      this.configService?.get<string>('GLE_SHOP_WEBHOOK_SECRET') ??
      process.env.GLE_SHOP_WEBHOOK_SECRET ??
      ''
    ).trim();
  }

  isConfigured(): boolean {
    return this.getApiKey().length > 0;
  }

  async getBalance(): Promise<GleShopBalanceResponse> {
    return this.request<GleShopBalanceResponse>('GET', '/v1/balance');
  }

  async getProductPackages(slug: string): Promise<GleShopPackageInfo[]> {
    const raw = await this.request<{ data?: GleShopPackageInfo[] } & Partial<GleShopPackageInfo>>(
      'GET',
      `/v1/products?slug=${encodeURIComponent(slug.trim())}`,
    );
    if (Array.isArray(raw?.data)) return raw.data;
    if (raw?.product_code) return [raw as GleShopPackageInfo];
    return [];
  }

  async placeOrder(payload: GleShopPlaceOrderRequest): Promise<GleShopPlaceOrderResponse> {
    return this.request<GleShopPlaceOrderResponse>('POST', '/v1/order', payload);
  }

  async getOrderStatus(query: {
    orderId?: string;
    merchantOrderId?: string;
  }): Promise<GleShopOrderStatusResponse> {
    const params = new URLSearchParams();
    if (query.orderId?.trim()) params.set('order_id', query.orderId.trim());
    else if (query.merchantOrderId?.trim()) {
      params.set('merchant_order_id', query.merchantOrderId.trim());
    }
    return this.request<GleShopOrderStatusResponse>('GET', `/v1/order_status?${params.toString()}`);
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new GleShopHttpError(0, 'API_KEY_MISSING', null, null, 'GLE_SHOP_API_KEY is not configured');
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

    try {
      const res = await fetch(`${this.getBaseUrl()}${path}`, {
        method,
        headers: {
          'x-api-key': apiKey,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      const text = await res.text();
      let parsed: unknown = null;
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = text;
        }
      }

      if (!res.ok) {
        const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
        const errorCode =
          typeof obj?.error_code === 'string'
            ? obj.error_code
            : typeof obj?.error === 'string'
              ? obj.error
              : null;
        const message =
          typeof obj?.message === 'string'
            ? obj.message
            : `GLE Shop HTTP ${res.status}`;
        const retryHeader = res.headers.get('retry-after');
        const retryAfterSeconds = retryHeader ? Number.parseInt(retryHeader, 10) : null;
        throw new GleShopHttpError(
          res.status,
          errorCode,
          Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : null,
          parsed,
          message,
        );
      }

      return parsed as T;
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
