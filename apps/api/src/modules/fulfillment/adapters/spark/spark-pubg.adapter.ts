import { Injectable, Logger } from '@nestjs/common';
import {
  ITopupProviderAdapter,
  NicknameCheckResult,
  TopupParams,
  TopupPollContext,
  TopupStatusResult,
  TopupSubmitResult,
} from '../topup-adapter.interface';
import { SparkApiClient, SparkHttpError } from './spark-api.client';
import {
  SPARK_PERMANENT_PLAYER_ERRORS,
  decomposeUcToPicks,
  evaluateSparkJobResult,
  parsePackageUnitUc,
} from './spark-uc.util';

const DIGITS_ONLY_RE = /^\d{5,20}$/;

@Injectable()
export class SparkPubgAdapter implements ITopupProviderAdapter {
  readonly providerKey = 'spark_pubg';
  private readonly logger = new Logger(SparkPubgAdapter.name);

  constructor(private readonly sparkClient: SparkApiClient) {}

  /**
   * Player UID Lookup (0.25 quota on HTTP 200 only).
   * ONLY rejects customer UID on 404 PLAYER_NOT_FOUND, 403 PLAYER_BANNED,
   * or 400 INVALID_PLAYER_ID. All transient/quota/gateway errors return
   * UNAVAILABLE so checkout proceeds safely.
   */
  async checkNickname(params: TopupParams): Promise<NicknameCheckResult> {
    const playerId = params.playerId.trim();
    if (!DIGITS_ONLY_RE.test(playerId)) {
      return {
        status: 'NOT_FOUND',
        message: 'Invalid Player ID. Please enter a valid numeric PUBG UID.',
      };
    }

    if (!this.sparkClient.isConfigured()) {
      return { status: 'UNAVAILABLE', reason: 'Spark API key is not configured' };
    }

    try {
      const res = await this.sparkClient.lookupPlayer(playerId);
      const nested =
        res.data && typeof res.data === 'object' ? (res.data as Record<string, unknown>) : null;
      const rawName =
        res.player_name ??
        res.charac_name ??
        (typeof res.nickname === 'string' ? res.nickname : undefined) ??
        (typeof res.name === 'string' ? res.name : undefined) ??
        (typeof nested?.player_name === 'string' ? nested.player_name : undefined) ??
        (typeof nested?.charac_name === 'string' ? nested.charac_name : undefined) ??
        '';
      const name = String(rawName).trim();
      if (!name) {
        return {
          status: 'UNAVAILABLE',
          reason: 'Spark lookup succeeded without player name',
        };
      }
      return { status: 'FOUND', nickname: name };
    } catch (error) {
      if (error instanceof SparkHttpError) {
        if (error.status === 404 || error.detailError === 'PLAYER_NOT_FOUND') {
          return {
            status: 'NOT_FOUND',
            message: 'Player Not Found. Please check the PUBG UID and try again.',
          };
        }
        if (error.status === 403 || error.detailError === 'PLAYER_BANNED') {
          return {
            status: 'NOT_FOUND',
            message: 'This PUBG player account is banned and cannot receive UC.',
          };
        }
        if (error.status === 400 || error.detailError === 'INVALID_PLAYER_ID') {
          return {
            status: 'NOT_FOUND',
            message: 'Invalid Player ID. Please double-check your numeric PUBG UID.',
          };
        }
        // Transient errors: 502 LOOKUP_FAILED, 503, 429 quota, 5xx -> allow checkout
        this.logger.warn(
          `Spark lookup transient failure for uid=${playerId}: HTTP ${error.status} (${error.detailError ?? error.message})`,
        );
        return {
          status: 'UNAVAILABLE',
          reason: `Spark lookup unavailable (HTTP ${error.status}${error.detailError ? ` ${error.detailError}` : ''})`,
        };
      }

      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Spark lookup network/timeout failure for uid=${playerId}: ${reason}`);
      return { status: 'UNAVAILABLE', reason };
    }
  }

  /**
   * Paid-order Spark UC submission:
   * 1) Computes total UC (unitUc * quantity) & greedily decomposes into picks (max 10 codes).
   * 2) Runs 0-quota pre-check (GET /v1/stock/summary + GET /v1/quota in parallel).
   * 3) If stock or quota is insufficient -> skips Spark and returns FALLBACK_MANUAL.
   * 4) Submits a single POST /v1/jobs/stock-redeem job (with 502/503/504/520-524 retry dedupe)
   *    and immediately returns PENDING_JOB with job_id so the worker persists externalApiRef
   *    before long-polling.
   */
  async submitTopup(params: TopupParams): Promise<TopupSubmitResult> {
    if (!this.sparkClient.isConfigured()) {
      return {
        status: 'FALLBACK_MANUAL',
        reason: 'Spark API key is not configured',
      };
    }

    const playerId = params.playerId.trim();
    if (!DIGITS_ONLY_RE.test(playerId)) {
      return {
        status: 'REJECTED',
        reason: 'Invalid numeric PUBG Player UID',
      };
    }

    const unitUc = parsePackageUnitUc(params.packageCode, params.packageName);
    const quantity = Math.max(1, Math.trunc(params.quantity ?? 1));
    if (!unitUc) {
      return {
        status: 'FALLBACK_MANUAL',
        reason: `Unable to determine UC amount from package (${params.packageCode ?? params.packageName ?? 'unknown'})`,
      };
    }

    const totalUc = unitUc * quantity;
    const decomposed = decomposeUcToPicks(totalUc);
    if (!decomposed.ok) {
      return {
        status: 'FALLBACK_MANUAL',
        reason: decomposed.reason,
      };
    }

    // 0-quota parallel pre-check for stock + quota
    try {
      const [stock, quota] = await Promise.all([
        this.sparkClient.getStockSummary(),
        this.sparkClient.getQuota(),
      ]);

      const stockMap = stock.by_denomination_uc ?? {};
      const shortages: string[] = [];
      for (const [denom, qty] of Object.entries(decomposed.picks)) {
        const available = Number(stockMap[denom] ?? 0);
        if (!Number.isFinite(available) || available < qty) {
          shortages.push(`${denom} UC (need ${qty}, have ${Number.isFinite(available) ? available : 0})`);
        }
      }
      if (shortages.length > 0) {
        return {
          status: 'FALLBACK_MANUAL',
          reason: `Spark stock insufficient: ${shortages.join(', ')}`,
        };
      }

      const requestsLeft = Number(quota.total_requests_left_approx ?? 0);
      if (!Number.isFinite(requestsLeft) || requestsLeft < decomposed.totalCodes) {
        return {
          status: 'FALLBACK_MANUAL',
          reason: `Spark quota insufficient (need ${decomposed.totalCodes}, approx left ${Number.isFinite(requestsLeft) ? requestsLeft : 0})`,
        };
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Spark pre-check failed for order=${params.orderCode}: ${msg}`);
      return {
        status: 'FALLBACK_MANUAL',
        reason: `Spark pre-check failed: ${msg}`,
      };
    }

    // Submit single job for all single/combo codes
    try {
      const job = await this.sparkClient.submitStockRedeem(playerId, decomposed.picks);
      if (!job.job_id) {
        return {
          status: 'FALLBACK_MANUAL',
          reason: 'Spark stock-redeem did not return a job_id',
        };
      }

      return {
        status: 'PENDING_JOB',
        externalApiRef: job.job_id,
        meta: {
          sparkJobId: job.job_id,
          sparkPicks: decomposed.picks,
          targetUc: decomposed.targetUc,
          expectedCodes: decomposed.totalCodes,
        },
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.error(`Spark stock-redeem failed for order=${params.orderCode}: ${msg}`);
      return {
        status: 'FALLBACK_MANUAL',
        reason: `Spark job submission failed: ${msg}`,
      };
    }
  }

  /**
   * Long-polls GET /v1/jobs/{job_id}?wait=25 and applies 3-layer row validation
   * once Spark reaches terminal status ("done" or "failed").
   */
  async pollStatus(_orderCode: string, context?: TopupPollContext): Promise<TopupStatusResult> {
    const jobId = context?.externalApiRef?.trim();
    if (!jobId) {
      return {
        status: 'FALLBACK_MANUAL',
        reason: 'Missing Spark job_id for status poll',
      };
    }

    const waitSeconds = context?.waitSeconds ?? 25;
    let job;
    try {
      job = await this.sparkClient.getJob(jobId, waitSeconds);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Spark poll error for job=${jobId}: ${msg}`);
      return {
        status: 'PENDING_JOB',
        externalApiRef: jobId,
        reason: `Transient poll error: ${msg}`,
      };
    }

    const jobStatus = String(job.status ?? '').trim().toLowerCase();
    if (jobStatus === 'pending' || jobStatus === 'running' || jobStatus === 'processing' || jobStatus === 'queued') {
      return {
        status: 'PENDING_JOB',
        externalApiRef: jobId,
        reason: `Spark job is ${jobStatus}`,
      };
    }

    if (jobStatus === 'failed' || jobStatus === 'error' || jobStatus === 'cancelled') {
      const reason =
        (typeof job.error === 'string' && job.error.trim()) ||
        `Spark job terminated with status "${jobStatus}"`;
      return {
        status: 'FALLBACK_MANUAL',
        externalApiRef: jobId,
        reason,
      };
    }

    if (jobStatus !== 'done' && jobStatus !== 'completed') {
      return {
        status: 'PENDING_JOB',
        externalApiRef: jobId,
        reason: `Spark job status "${jobStatus || 'unknown'}"`,
      };
    }

    // 3-layer validation on status === "done"
    const targetUc = context?.targetUc ?? 0;
    const expectedCodes = context?.expectedCodes ?? 1;
    const evaluation = evaluateSparkJobResult({
      result: job.result,
      targetUc,
      expectedCodes,
      fallbackCharacName: job.player_name ?? null,
    });

    if (evaluation.outcome === 'FULL_SUCCESS') {
      const noteParts: string[] = [`Spark Job: ${jobId}`];
      if (evaluation.characName) noteParts.push(`Player: ${evaluation.characName}`);
      if (evaluation.midasbuyOrderNumbers.length > 0) {
        noteParts.push(`Midasbuy Ref: ${evaluation.midasbuyOrderNumbers.join(', ')}`);
      }
      return {
        status: 'SUCCESS',
        externalApiRef: jobId,
        deliveredNote: noteParts.join(' | '),
        midasbuyOrderNumbers: evaluation.midasbuyOrderNumbers,
        ...(evaluation.characName ? { characName: evaluation.characName } : {}),
        creditedUc: evaluation.creditedUc,
      };
    }

    if (evaluation.outcome === 'PARTIAL_SUCCESS') {
      return {
        status: 'PARTIAL_MANUAL',
        externalApiRef: jobId,
        targetUc: evaluation.targetUc,
        creditedUc: evaluation.creditedUc,
        remainingUc: evaluation.remainingUc,
        midasbuyOrderNumbers: evaluation.midasbuyOrderNumbers,
        ...(evaluation.characName ? { characName: evaluation.characName } : {}),
        errorCodes: evaluation.errorCodes,
        reason: evaluation.reason,
      };
    }

    // Full failure: permanent player errors auto-reject (when product.autoRefundOnApiReject is on);
    // all operational/code/risk/stock errors escalate to Admin Panel fallback.
    const isPermanentPlayerError =
      evaluation.errorCodes.length > 0 &&
      evaluation.errorCodes.every((code) => SPARK_PERMANENT_PLAYER_ERRORS.has(code));

    if (isPermanentPlayerError) {
      return {
        status: 'REJECTED',
        reason: evaluation.reason,
      };
    }

    return {
      status: 'FALLBACK_MANUAL',
      externalApiRef: jobId,
      errorCodes: evaluation.errorCodes,
      reason: evaluation.reason,
    };
  }
}
