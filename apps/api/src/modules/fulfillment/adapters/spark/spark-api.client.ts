import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SparkPicks, canonicalizePicks } from './spark-uc.util';

export const DEFAULT_SPARK_API_URL = 'https://api.pubgredeemerbot.com';
export const SPARK_DEDUPE_WINDOW_MS = 120_000;

const GATEWAY_RETRY_STATUSES = new Set<number>([502, 503, 504, 520, 521, 522, 523, 524]);
const NON_GATEWAY_DETAIL_ERRORS = new Set<string>(['LOOKUP_FAILED', 'SERVICE_UNAVAILABLE']);

export interface SparkMeResponse {
  balance?: number | string;
  usdt_balance?: number | string;
  api_access?: 'full' | 'check_code' | string;
  has_api_subscription?: boolean;
  [key: string]: unknown;
}

export interface SparkQuotaResponse {
  daily_limit_combined?: number;
  usage_today?: number;
  daily_left_subscription?: number;
  trial_remaining?: number;
  total_requests_left_approx?: number;
  [key: string]: unknown;
}

export interface SparkStockSummaryResponse {
  by_denomination_uc?: Record<string, number>;
  denominations?: number[];
  [key: string]: unknown;
}

export interface SparkPlayerLookupResponse {
  player_name?: string;
  charac_name?: string;
  openid?: string;
  [key: string]: unknown;
}

export interface SparkJobRecord {
  job_id: string;
  status: string;
  type?: string;
  job_type?: string;
  player_id?: string;
  player_name?: string;
  picks?: Record<string, number>;
  payload?: { player_id?: string; picks?: Record<string, number> };
  created_at?: string | number;
  updated_at?: string | number;
  result?: unknown;
  error?: string | null;
  detail?: unknown;
  [key: string]: unknown;
}

export class SparkHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly detailError: string | null,
    public readonly detailMessage: string | null,
    public readonly rawBody: string,
  ) {
    super(
      detailMessage ||
        detailError ||
        `Spark API HTTP ${status}${rawBody ? `: ${rawBody.slice(0, 180)}` : ''}`,
    );
    this.name = 'SparkHttpError';
  }
}

export interface SparkClientRuntimeOptions {
  baseUrl?: string;
  apiKey?: string;
  retryBackoffMs?: number[];
  maxSubmitRetries?: number;
  defaultTimeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseDetailError(body: unknown): { error: string | null; message: string | null } {
  if (!body || typeof body !== 'object') return { error: null, message: null };
  const record = body as Record<string, unknown>;
  const detail = record.detail;
  if (detail && typeof detail === 'object') {
    const d = detail as Record<string, unknown>;
    const err =
      typeof d.error === 'string'
        ? d.error.trim().toUpperCase()
        : typeof d.code === 'string'
          ? d.code.trim().toUpperCase()
          : null;
    const msg =
      typeof d.message === 'string'
        ? d.message.trim()
        : typeof d.msg === 'string'
          ? d.msg.trim()
          : null;
    return { error: err || null, message: msg || null };
  }
  if (typeof detail === 'string') {
    const trimmed = detail.trim();
    return { error: trimmed.toUpperCase() || null, message: trimmed || null };
  }
  const topErr = typeof record.error === 'string' ? record.error.trim().toUpperCase() : null;
  const topMsg = typeof record.message === 'string' ? record.message.trim() : null;
  return { error: topErr || null, message: topMsg || null };
}

function parseTimestampMs(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw < 1e12 ? Math.trunc(raw * 1000) : Math.trunc(raw);
  }
  if (typeof raw === 'string' && raw.trim()) {
    const asNumber = Number(raw);
    if (Number.isFinite(asNumber)) {
      return asNumber < 1e12 ? Math.trunc(asNumber * 1000) : Math.trunc(asNumber);
    }
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

@Injectable()
export class SparkApiClient {
  private readonly logger = new Logger(SparkApiClient.name);
  private readonly retryBackoffMs: number[];
  private readonly maxSubmitRetries: number;
  private readonly defaultTimeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly explicitBaseUrl?: string;
  private readonly explicitApiKey?: string;

  constructor(
    @Optional() private readonly config?: ConfigService,
    @Optional() options?: SparkClientRuntimeOptions,
  ) {
    this.explicitBaseUrl = options?.baseUrl;
    this.explicitApiKey = options?.apiKey;
    this.retryBackoffMs = options?.retryBackoffMs ?? [1500, 3000];
    this.maxSubmitRetries = options?.maxSubmitRetries ?? 2;
    this.defaultTimeoutMs = options?.defaultTimeoutMs ?? 15_000;
    this.sleep = options?.sleep ?? defaultSleep;
    this.now = options?.now ?? (() => Date.now());
  }

  getBaseUrl(): string {
    const raw =
      this.explicitBaseUrl ??
      this.config?.get<string>('SPARK_API_URL') ??
      process.env.SPARK_API_URL ??
      DEFAULT_SPARK_API_URL;
    return raw.trim().replace(/\/+$/, '') || DEFAULT_SPARK_API_URL;
  }

  getApiKey(): string {
    const raw =
      this.explicitApiKey ??
      this.config?.get<string>('SPARK_API_KEY') ??
      process.env.SPARK_API_KEY ??
      '';
    return raw.trim();
  }

  isConfigured(): boolean {
    return this.getApiKey().length > 0;
  }

  /** GET /v1/me (0 quota cost) */
  getMe(): Promise<SparkMeResponse> {
    return this.requestJson<SparkMeResponse>('GET', '/v1/me', { timeoutMs: 10_000 });
  }

  /** GET /v1/quota (0 quota cost) */
  getQuota(): Promise<SparkQuotaResponse> {
    return this.requestJson<SparkQuotaResponse>('GET', '/v1/quota', { timeoutMs: 10_000 });
  }

  /** GET /v1/stock/summary (0 quota cost) */
  getStockSummary(): Promise<SparkStockSummaryResponse> {
    return this.requestJson<SparkStockSummaryResponse>('GET', '/v1/stock/summary', {
      timeoutMs: 10_000,
    });
  }

  /** GET /v1/player/lookup?player_id=<digits> (0.25 quota on HTTP 200 only) */
  lookupPlayer(playerId: string): Promise<SparkPlayerLookupResponse> {
    const query = new URLSearchParams({ player_id: playerId.trim() }).toString();
    return this.requestJson<SparkPlayerLookupResponse>('GET', `/v1/player/lookup?${query}`, {
      timeoutMs: 12_000,
    });
  }

  /** GET /v1/jobs?limit=10 (used for gateway retry deduplication) */
  async listRecentJobs(limit = 10): Promise<SparkJobRecord[]> {
    const payload = await this.requestJson<unknown>('GET', `/v1/jobs?limit=${limit}`, {
      timeoutMs: 10_000,
    });
    if (Array.isArray(payload)) return payload as SparkJobRecord[];
    if (payload && typeof payload === 'object') {
      const record = payload as Record<string, unknown>;
      if (Array.isArray(record.jobs)) return record.jobs as SparkJobRecord[];
      if (Array.isArray(record.items)) return record.items as SparkJobRecord[];
      if (Array.isArray(record.data)) return record.data as SparkJobRecord[];
    }
    return [];
  }

  /** GET /v1/jobs/{job_id}?wait=<seconds> (long-poll until terminal or wait timeout) */
  getJob(jobId: string, waitSeconds = 25): Promise<SparkJobRecord> {
    const clampedWait = Math.max(0, Math.min(30, Math.trunc(waitSeconds)));
    const timeoutMs = (clampedWait + 15) * 1000;
    return this.requestJson<SparkJobRecord>(
      'GET',
      `/v1/jobs/${encodeURIComponent(jobId)}?wait=${clampedWait}`,
      { timeoutMs },
    );
  }

  /**
   * POST /v1/jobs/stock-redeem with gateway retry deduplication.
   *
   * On 502/503/504/520-524 (without JSON detail.error of LOOKUP_FAILED or
   * SERVICE_UNAVAILABLE) or network errors, waits with backoff and checks
   * GET /v1/jobs?limit=10 for a matching stock_redeem job (player_id + picks
   * created within 120s) before retrying so vouchers are never double-redeemed.
   */
  async submitStockRedeem(playerId: string, picks: SparkPicks): Promise<SparkJobRecord> {
    const normalizedPlayerId = playerId.trim();
    const targetPicksSig = canonicalizePicks(picks);
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.maxSubmitRetries; attempt += 1) {
      try {
        return await this.requestJson<SparkJobRecord>('POST', '/v1/jobs/stock-redeem', {
          body: { player_id: normalizedPlayerId, picks },
          timeoutMs: 20_000,
        });
      } catch (error) {
        lastError = error;
        if (!this.shouldDedupeAndRetry(error)) {
          throw error;
        }

        const backoffMs =
          this.retryBackoffMs[Math.min(attempt, this.retryBackoffMs.length - 1)] ?? 2000;
        this.logger.warn(
          `Spark stock-redeem transient gateway/network error (attempt ${attempt + 1}): ${
            error instanceof Error ? error.message : String(error)
          }; checking recent jobs for deduplication after ${backoffMs}ms`,
        );

        await this.sleep(backoffMs);

        const existing = await this.findMatchingRecentStockRedeemJob(
          normalizedPlayerId,
          targetPicksSig,
        );
        if (existing) {
          this.logger.log(
            `Spark stock-redeem deduplicated to existing job_id=${existing.job_id} for player_id=${normalizedPlayerId}`,
          );
          return existing;
        }

        if (attempt >= this.maxSubmitRetries) {
          break;
        }
      }
    }

    throw lastError;
  }

  private shouldDedupeAndRetry(error: unknown): boolean {
    if (error instanceof SparkHttpError) {
      if (!GATEWAY_RETRY_STATUSES.has(error.status)) {
        return false;
      }
      if (error.detailError && NON_GATEWAY_DETAIL_ERRORS.has(error.detailError)) {
        return false;
      }
      return true;
    }
    // Network errors, DNS drops, fetch TypeError, AbortError timeouts
    return true;
  }

  private async findMatchingRecentStockRedeemJob(
    playerId: string,
    targetPicksSig: string,
  ): Promise<SparkJobRecord | null> {
    try {
      const jobs = await this.listRecentJobs(10);
      const nowMs = this.now();
      for (const job of jobs) {
        const jobType = String(job.type ?? job.job_type ?? '').toLowerCase();
        if (jobType && jobType !== 'stock_redeem' && jobType !== 'stock-redeem') {
          continue;
        }
        const jobPlayerId = String(job.player_id ?? job.payload?.player_id ?? '').trim();
        if (jobPlayerId !== playerId) continue;

        const jobPicks = job.picks ?? job.payload?.picks;
        if (canonicalizePicks(jobPicks) !== targetPicksSig) continue;

        const createdAtMs = parseTimestampMs(job.created_at ?? job.updated_at);
        if (createdAtMs !== null && Math.abs(nowMs - createdAtMs) > SPARK_DEDUPE_WINDOW_MS) {
          continue;
        }
        if (job.job_id) {
          return job;
        }
      }
    } catch (err) {
      this.logger.warn(
        `Spark dedupe job lookup failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return null;
  }

  private async requestJson<T>(
    method: 'GET' | 'POST',
    path: string,
    options: { body?: unknown; timeoutMs?: number } = {},
  ): Promise<T> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new Error('SPARK_API_KEY is not configured');
    }

    const url = `${this.getBaseUrl()}${path}`;
    const controller = new AbortController();
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        method,
        headers: {
          'X-API-Key': apiKey,
          Accept: 'application/json',
          ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
        signal: controller.signal,
      });

      const rawText = await response.text();
      let parsed: unknown = null;
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }

      if (!response.ok) {
        const { error: detailError, message: detailMessage } = parseDetailError(parsed);
        throw new SparkHttpError(response.status, detailError, detailMessage, rawText);
      }

      return (parsed ?? {}) as T;
    } finally {
      clearTimeout(timer);
    }
  }
}
