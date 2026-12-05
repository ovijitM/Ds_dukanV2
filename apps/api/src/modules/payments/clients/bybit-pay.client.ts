import { createHmac } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BybitInternalDepositRecord, IBybitPayClient } from '../payments.types';

export const BYBIT_PAY_FETCHER = 'BYBIT_PAY_FETCHER';

interface BybitV5InternalRow {
  txID?: unknown;
  fromMemberId?: unknown;
  coin?: unknown;
  amount?: unknown;
  status?: unknown;
  createdTime?: unknown;
  [key: string]: unknown;
}

interface BybitV5InternalResponse {
  retCode?: number;
  retMsg?: string;
  result?: {
    rows?: unknown;
  } | null;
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

/** Read-only Bybit Master V5 internal deposit client (`GET /v5/asset/deposit/query-internal-record`). */
@Injectable()
export class BybitPayClient implements IBybitPayClient {
  private readonly logger = new Logger(BybitPayClient.name);

  constructor(
    @Optional() private readonly configService?: ConfigService,
    @Optional()
    @Inject(BYBIT_PAY_FETCHER)
    private readonly customFetcher?: typeof fetch,
  ) {}

  private getFetcher(): typeof fetch {
    return this.customFetcher ?? globalThis.fetch;
  }

  private getConfigString(key: string): string {
    return (this.configService?.get<string>(key) ?? process.env[key] ?? '').trim();
  }

  private getBaseUrl(): string {
    const raw = this.getConfigString('BYBIT_API_BASE_URL') || 'https://api.bybit.com';
    return raw.replace(/\/+$/, '');
  }

  private getCredentialsOrThrow(): { apiKey: string; apiSecret: string } {
    const apiKey = this.getConfigString('BYBIT_RO_API_KEY');
    const apiSecret = this.getConfigString('BYBIT_RO_API_SECRET');
    if (!apiKey || !apiSecret) {
      throw new ServiceUnavailableException('Bybit Pay read-only API credentials are not configured');
    }
    return { apiKey, apiSecret };
  }

  /** Returns true when both `BYBIT_RO_API_KEY` and `BYBIT_RO_API_SECRET` are non-empty. */
  isConfigured(): boolean {
    return (
      this.getConfigString('BYBIT_RO_API_KEY').length > 0 &&
      this.getConfigString('BYBIT_RO_API_SECRET').length > 0
    );
  }

  /** Computes Bybit V5 GET HMAC-SHA256 hex signature over `timestamp + apiKey + recvWindow + queryString`. */
  signV5Get(params: {
    timestamp: string;
    apiKey: string;
    recvWindow: string;
    queryString: string;
    secret: string;
  }): string {
    const payload = `${params.timestamp}${params.apiKey}${params.recvWindow}${params.queryString}`;
    return createHmac('sha256', params.secret).update(payload).digest('hex');
  }

  /** Queries Bybit V5 `/v5/asset/deposit/query-internal-record` for an exact `txID` match. */
  async queryInternalDepositByTxId(txId: string): Promise<BybitInternalDepositRecord | null> {
    const { apiKey, apiSecret } = this.getCredentialsOrThrow();
    const normalizedTxId = txId.trim();
    if (!normalizedTxId) {
      return null;
    }

    const timestamp = String(Date.now());
    const recvWindow = '5000';
    const queryString = `txID=${encodeURIComponent(normalizedTxId)}`;
    const sign = this.signV5Get({
      timestamp,
      apiKey,
      recvWindow,
      queryString,
      secret: apiSecret,
    });
    const url = `${this.getBaseUrl()}/v5/asset/deposit/query-internal-record?${queryString}`;

    let res: Response;
    try {
      res = await this.getFetcher()(url, {
        method: 'GET',
        headers: {
          'X-BAPI-API-KEY': apiKey,
          'X-BAPI-TIMESTAMP': timestamp,
          'X-BAPI-RECV-WINDOW': recvWindow,
          'X-BAPI-SIGN': sign,
        },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Bybit V5 API network error: ${msg}`);
      throw new ServiceUnavailableException('Unable to reach Bybit Pay API');
    }

    let payload: BybitV5InternalResponse | null = null;
    try {
      payload = (await res.json()) as BybitV5InternalResponse;
    } catch {
      payload = null;
    }

    if (!res.ok) {
      const errDetail = payload?.retMsg ?? `HTTP ${res.status}`;
      throw new ServiceUnavailableException(`Bybit Pay API error: ${errDetail}`);
    }

    if (!payload || payload.retCode !== 0) {
      throw new ServiceUnavailableException(
        `Bybit Pay API rejected request (${payload?.retCode ?? 'unknown'}): ${payload?.retMsg ?? 'Unknown error'}`,
      );
    }

    const rows = payload.result?.rows;
    if (!Array.isArray(rows)) {
      return null;
    }

    for (const item of rows) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      const row = item as BybitV5InternalRow;
      if (toTrimmedString(row.txID) !== normalizedTxId) {
        continue;
      }

      const fromMemberId = toTrimmedString(row.fromMemberId);
      const coin = toTrimmedString(row.coin).toUpperCase();
      const amount = toTrimmedString(row.amount);
      const rawStatus = typeof row.status === 'number' ? row.status : Number(toTrimmedString(row.status));
      const createdTime = normalizeTimestampMs(row.createdTime);

      if (createdTime === null || !Number.isFinite(rawStatus) || !amount) {
        continue;
      }

      return {
        txID: normalizedTxId,
        fromMemberId,
        coin,
        amount,
        status: rawStatus,
        createdTime,
        raw: row,
      };
    }

    return null;
  }
}
