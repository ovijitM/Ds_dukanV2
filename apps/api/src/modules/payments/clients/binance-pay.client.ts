import { createHmac } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BinancePayTransactionRecord, IBinancePayClient } from '../payments.types';

export const BINANCE_PAY_FETCHER = 'BINANCE_PAY_FETCHER';

interface BinancePaySapiRawRow {
  transactionId?: unknown;
  orderId?: unknown;
  orderNo?: unknown;
  transactionTime?: unknown;
  amount?: unknown;
  currency?: unknown;
  note?: unknown;
  payerInfo?: {
    binanceId?: unknown;
  } | null;
  [key: string]: unknown;
}

interface BinancePaySapiResponse {
  code?: string;
  message?: string;
  msg?: string;
  success?: boolean;
  data?: unknown;
}

function toTrimmedString(value: unknown): string {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return '';
}

function normalizeTimestampMs(value: unknown): number | null {
  const num = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(num) || num <= 0) {
    return null;
  }
  return num < 1_000_000_000_000 ? Math.trunc(num * 1000) : Math.trunc(num);
}

/** Read-only Binance Pay SAPI client (`GET /sapi/v1/pay/transactions`) using HMAC-SHA256 signing. */
@Injectable()
export class BinancePayClient implements IBinancePayClient {
  private readonly logger = new Logger(BinancePayClient.name);

  constructor(
    @Optional() private readonly configService?: ConfigService,
    @Optional()
    @Inject(BINANCE_PAY_FETCHER)
    private readonly customFetcher?: typeof fetch,
  ) {}

  private getFetcher(): typeof fetch {
    return this.customFetcher ?? globalThis.fetch;
  }

  private getConfigString(key: string): string {
    return (this.configService?.get<string>(key) ?? process.env[key] ?? '').trim();
  }

  private getBaseUrl(): string {
    const raw = this.getConfigString('BINANCE_API_BASE_URL') || 'https://api.binance.com';
    return raw.replace(/\/+$/, '');
  }

  private getCredentialsOrThrow(): { apiKey: string; apiSecret: string } {
    const apiKey = this.getConfigString('BINANCE_RO_API_KEY');
    const apiSecret = this.getConfigString('BINANCE_RO_API_SECRET');
    if (!apiKey || !apiSecret) {
      throw new ServiceUnavailableException('Binance Pay read-only API credentials are not configured');
    }
    return { apiKey, apiSecret };
  }

  private buildQueryString(params: Record<string, string | number | undefined>): string {
    const searchParams = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) {
        searchParams.set(key, String(value));
      }
    }
    return searchParams.toString();
  }

  /** Returns true when both `BINANCE_RO_API_KEY` and `BINANCE_RO_API_SECRET` are non-empty. */
  isConfigured(): boolean {
    return (
      this.getConfigString('BINANCE_RO_API_KEY').length > 0 &&
      this.getConfigString('BINANCE_RO_API_SECRET').length > 0
    );
  }

  /** Computes standard Binance SAPI HMAC-SHA256 hex signature over URL-encoded query parameters. */
  signQuery(params: Record<string, string | number>, secret: string): string {
    const queryString = this.buildQueryString(params);
    return createHmac('sha256', secret).update(queryString).digest('hex');
  }

  /** Fetches recent Binance Pay transactions from `/sapi/v1/pay/transactions` using Read-Only API credentials. */
  async fetchRecentTransactions(params: {
    startTime?: number;
    endTime?: number;
    limit?: number;
  }): Promise<BinancePayTransactionRecord[]> {
    const { apiKey, apiSecret } = this.getCredentialsOrThrow();

    const queryParams: Record<string, string | number> = {};
    if (params.startTime !== undefined) {
      queryParams.startTime = Math.trunc(params.startTime);
    }
    if (params.endTime !== undefined) {
      queryParams.endTime = Math.trunc(params.endTime);
    }
    if (params.limit !== undefined) {
      queryParams.limit = Math.min(100, Math.max(1, Math.trunc(params.limit)));
    }
    queryParams.recvWindow = 10_000;
    queryParams.timestamp = Date.now();

    const queryString = this.buildQueryString(queryParams);
    const signature = this.signQuery(queryParams, apiSecret);
    const url = `${this.getBaseUrl()}/sapi/v1/pay/transactions?${queryString}&signature=${signature}`;

    let res: Response;
    try {
      res = await this.getFetcher()(url, {
        method: 'GET',
        headers: {
          'X-MBX-APIKEY': apiKey,
        },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Binance Pay SAPI network error: ${msg}`);
      throw new ServiceUnavailableException('Unable to reach Binance Pay API');
    }

    let payload: BinancePaySapiResponse | null = null;
    try {
      payload = (await res.json()) as BinancePaySapiResponse;
    } catch {
      payload = null;
    }

    if (!res.ok) {
      const errDetail = payload?.message ?? payload?.msg ?? `HTTP ${res.status}`;
      throw new ServiceUnavailableException(`Binance Pay API error: ${errDetail}`);
    }

    if (
      !payload ||
      payload.success === false ||
      (payload.code !== undefined && payload.code !== '000000')
    ) {
      throw new ServiceUnavailableException(
        `Binance Pay API rejected request (${payload?.code ?? 'unknown'}): ${payload?.message ?? payload?.msg ?? 'Unknown error'}`,
      );
    }

    if (!Array.isArray(payload.data)) {
      return [];
    }

    const records: BinancePayTransactionRecord[] = [];
    for (const item of payload.data) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      const row = item as BinancePaySapiRawRow;
      const rawTxId = toTrimmedString(row.transactionId);
      const rawOrderId = toTrimmedString(row.orderId) || toTrimmedString(row.orderNo);
      const transactionId = rawTxId || rawOrderId;
      const orderId = rawOrderId || rawTxId;
      const transactionTime = normalizeTimestampMs(row.transactionTime);
      const amount = toTrimmedString(row.amount);

      if (!transactionId || !orderId || transactionTime === null || !amount) {
        continue;
      }

      const currency = typeof row.currency === 'string' ? row.currency.trim().toUpperCase() : '';
      const note =
        typeof row.note === 'string' && row.note.trim().length > 0 ? row.note.trim() : null;
      const payerBinanceId = toTrimmedString(row.payerInfo?.binanceId) || null;

      records.push({
        transactionId,
        orderId,
        transactionTime,
        amount,
        currency,
        note,
        payerBinanceId,
        raw: row,
      });
    }

    return records;
  }
}
