import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConnectionOptions, JobsOptions, Queue } from 'bullmq';
import { parseRedisConnectionOptions } from '../notifications/notifications.types';
import { IPaymentsQueueTransport, PAYMENTS_QUEUE_TRANSPORT } from './payments.types';

export const PAYMENTS_BEP20_QUEUE = 'payments-bep20';
export const PAYMENTS_POLL_QUEUE = 'payments-poll';
export const BEP20_VERIFY_JOB_NAME = 'verify-bep20';
export const BINANCE_POLL_JOB_NAME = 'poll-binance-pay';

export interface Bep20VerificationJobData {
  depositId: string;
}

export interface EnqueuedBep20VerificationRecord {
  depositId: string;
  delayMs?: number;
  enqueuedAt: Date;
}

/** Deterministic in-memory payments queue transport used when NODE_ENV === 'test'. */
export class InMemoryPaymentsQueueTransport implements IPaymentsQueueTransport {
  readonly records: EnqueuedBep20VerificationRecord[] = [];

  async enqueueBep20Verification(depositId: string, delayMs?: number): Promise<void> {
    this.records.push({
      depositId,
      delayMs,
      enqueuedAt: new Date(),
    });
  }

  getJobs(): EnqueuedBep20VerificationRecord[] {
    return [...this.records];
  }

  clear(): void {
    this.records.length = 0;
  }
}

/** BullMQ queue transport scheduling BEP-20 BSC verification & delayed confirmation rechecks. */
export class BullMqPaymentsQueueTransport implements IPaymentsQueueTransport, OnModuleDestroy {
  private readonly logger = new Logger(BullMqPaymentsQueueTransport.name);
  private queue: Queue<Bep20VerificationJobData> | null = null;
  private readonly connection: ConnectionOptions;

  constructor(redisUrl?: string) {
    this.connection = parseRedisConnectionOptions(redisUrl);
  }

  private getOrCreateQueue(): Queue<Bep20VerificationJobData> {
    if (this.queue) {
      return this.queue;
    }
    this.queue = new Queue<Bep20VerificationJobData>(PAYMENTS_BEP20_QUEUE, {
      connection: this.connection,
      defaultJobOptions: {
        attempts: 8,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: 500,
        removeOnFail: 1000,
      },
    });
    this.queue.on('error', (err) => {
      this.logger.error(`BullMQ queue error queue=${PAYMENTS_BEP20_QUEUE}: ${err.message}`);
    });
    return this.queue;
  }

  async enqueueBep20Verification(depositId: string, delayMs?: number): Promise<void> {
    const queue = this.getOrCreateQueue();
    const opts: JobsOptions | undefined =
      typeof delayMs === 'number' && delayMs > 0 ? { delay: Math.trunc(delayMs) } : undefined;
    await queue.add(BEP20_VERIFY_JOB_NAME, { depositId }, opts);
  }

  async close(): Promise<void> {
    if (!this.queue) {
      return;
    }
    const q = this.queue;
    this.queue = null;
    await q.close();
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }
}

@Injectable()
export class PaymentsQueueService {
  constructor(
    @Inject(PAYMENTS_QUEUE_TRANSPORT)
    private readonly transport: IPaymentsQueueTransport,
  ) {}

  /** Enqueues a BEP-20 on-chain verification job on `payments-bep20` with optional delay in ms. */
  async enqueueBep20Verification(depositId: string, delayMs?: number): Promise<void> {
    const normalizedId = depositId.trim();
    if (!normalizedId) {
      throw new Error('depositId is required');
    }
    await this.transport.enqueueBep20Verification(normalizedId, delayMs);
  }
}
