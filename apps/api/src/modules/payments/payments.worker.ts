import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import { parseRedisConnectionOptions } from '../notifications/notifications.types';
import {
  Bep20VerificationJobData,
  BINANCE_POLL_JOB_NAME,
  PAYMENTS_BEP20_QUEUE,
  PAYMENTS_POLL_QUEUE,
  PaymentsQueueService,
} from './payments-queue.service';
import { BinancePollSummary, PaymentsService } from './payments.service';
import { DepositVerificationResult } from './payments.types';

export const MIN_BINANCE_POLL_INTERVAL_MS = 15_000;
export const MAX_BINANCE_POLL_INTERVAL_MS = 20_000;
export const DEFAULT_BINANCE_POLL_INTERVAL_MS = 15_000;
export const BEP20_RECHECK_DELAY_MS = 15_000;

export function resolveBinancePollIntervalMs(raw?: string | number | null): number {
  if (raw === undefined || raw === null) {
    return DEFAULT_BINANCE_POLL_INTERVAL_MS;
  }
  const trimmed = String(raw).trim();
  if (!trimmed) {
    return DEFAULT_BINANCE_POLL_INTERVAL_MS;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_BINANCE_POLL_INTERVAL_MS;
  }
  return Math.min(
    MAX_BINANCE_POLL_INTERVAL_MS,
    Math.max(MIN_BINANCE_POLL_INTERVAL_MS, Math.trunc(parsed)),
  );
}

/**
 * Standalone BullMQ worker running inside `WorkerModule` (`worker.ts`):
 * - Polls Binance Pay SAPI every `BINANCE_POLL_INTERVAL_MS` (`15000..20000ms`)
 * - Processes `payments-bep20` verification jobs and reschedules `CONFIRMING` deposits after `15000ms`
 */
@Injectable()
export class PaymentsWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PaymentsWorker.name);
  private pollQueue: Queue<Record<string, never>> | null = null;
  private pollWorker: Worker<Record<string, never>> | null = null;
  private bep20Worker: Worker<Bep20VerificationJobData> | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly paymentsService: PaymentsService,
    private readonly paymentsQueueService: PaymentsQueueService,
  ) {}

  getBinancePollIntervalMs(): number {
    const raw =
      this.configService.get<string | number>('BINANCE_POLL_INTERVAL_MS') ??
      process.env.BINANCE_POLL_INTERVAL_MS;
    return resolveBinancePollIntervalMs(raw);
  }

  async onModuleInit(): Promise<void> {
    if (this.configService.get<string>('NODE_ENV') === 'test') {
      return;
    }
    await this.startWorkers();
  }

  private async startWorkers(): Promise<void> {
    const connection = parseRedisConnectionOptions(
      this.configService.get<string>('REDIS_URL', 'redis://127.0.0.1:6379'),
    );
    const pollIntervalMs = this.getBinancePollIntervalMs();

    this.pollQueue = new Queue<Record<string, never>>(PAYMENTS_POLL_QUEUE, {
      connection,
      defaultJobOptions: {
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    });
    this.pollQueue.on('error', (err) => {
      this.logger.error(`BullMQ queue error queue=${PAYMENTS_POLL_QUEUE}: ${err.message}`);
    });

    await this.pollQueue.upsertJobScheduler(
      BINANCE_POLL_JOB_NAME,
      { every: pollIntervalMs },
      { name: BINANCE_POLL_JOB_NAME, data: {} },
    );

    this.pollWorker = new Worker<Record<string, never>>(
      PAYMENTS_POLL_QUEUE,
      async () => this.processBinancePollJob(),
      { connection, concurrency: 1 },
    );
    this.pollWorker.on('failed', (job, err) => {
      this.logger.warn(
        `Binance poll job failed queue=${PAYMENTS_POLL_QUEUE} jobId=${job?.id ?? 'unknown'}: ${err.message}`,
      );
    });
    this.pollWorker.on('error', (err) => {
      this.logger.error(`BullMQ worker error queue=${PAYMENTS_POLL_QUEUE}: ${err.message}`);
    });

    this.bep20Worker = new Worker<Bep20VerificationJobData>(
      PAYMENTS_BEP20_QUEUE,
      async (job) => this.processBep20Job(job),
      { connection, concurrency: 5 },
    );
    this.bep20Worker.on('failed', (job, err) => {
      this.logger.warn(
        `BEP-20 verification job failed queue=${PAYMENTS_BEP20_QUEUE} jobId=${job?.id ?? 'unknown'}: ${err.message}`,
      );
    });
    this.bep20Worker.on('error', (err) => {
      this.logger.error(`BullMQ worker error queue=${PAYMENTS_BEP20_QUEUE}: ${err.message}`);
    });
  }

  /** Executes one Binance Pay read-only SAPI polling cycle. */
  async processBinancePollJob(): Promise<BinancePollSummary> {
    return this.paymentsService.pollBinancePayDeposits();
  }

  /** Verifies a BEP-20 deposit and schedules a `15000ms` delayed recheck when still `CONFIRMING`. */
  async processBep20Job(job: {
    id?: string;
    data: Bep20VerificationJobData;
  }): Promise<DepositVerificationResult> {
    const result = await this.paymentsService.verifyBep20Deposit(job.data.depositId, undefined, {
      scheduleRecheck: false,
    });
    if (result.outcome === 'CONFIRMING') {
      await this.paymentsQueueService.enqueueBep20Verification(
        job.data.depositId,
        BEP20_RECHECK_DELAY_MS,
      );
    }
    return result;
  }

  async onModuleDestroy(): Promise<void> {
    const closables: Array<Promise<unknown>> = [];
    if (this.bep20Worker) {
      const worker = this.bep20Worker;
      this.bep20Worker = null;
      closables.push(worker.close());
    }
    if (this.pollWorker) {
      const worker = this.pollWorker;
      this.pollWorker = null;
      closables.push(worker.close());
    }
    if (this.pollQueue) {
      const queue = this.pollQueue;
      this.pollQueue = null;
      closables.push(queue.close());
    }
    await Promise.allSettled(closables);
  }
}
