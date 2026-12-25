import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import { parseRedisConnectionOptions } from '../notifications/notifications.types';
import { ReferralsService } from './referrals.service';

export const REFERRALS_PAYOUT_QUEUE = 'referrals-payout';
export const REFERRALS_WEEKLY_DISTRIBUTE_JOB = 'referrals-weekly-distribute';
const DEFAULT_WEEKLY_PAYOUT_CRON = '0 0 * * 1'; // Every Monday 00:00 UTC

@Injectable()
export class ReferralsWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReferralsWorker.name);
  private queue?: Queue;
  private worker?: Worker;

  constructor(
    private readonly config: ConfigService,
    private readonly referralsService: ReferralsService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.config.get<string>('NODE_ENV') === 'test') return;

    const connection = parseRedisConnectionOptions(this.config.get<string>('REDIS_URL'));
    const pattern =
      this.config.get<string>('REFERRAL_WEEKLY_PAYOUT_CRON')?.trim() || DEFAULT_WEEKLY_PAYOUT_CRON;

    this.queue = new Queue(REFERRALS_PAYOUT_QUEUE, { connection });
    await this.queue.upsertJobScheduler(
      REFERRALS_WEEKLY_DISTRIBUTE_JOB,
      { pattern, tz: 'UTC' },
      { name: REFERRALS_WEEKLY_DISTRIBUTE_JOB, data: {} },
    );

    this.worker = new Worker(
      REFERRALS_PAYOUT_QUEUE,
      async (job) => {
        if (job.name === REFERRALS_WEEKLY_DISTRIBUTE_JOB) {
          const result = await this.referralsService.distributePendingWeeklyCommissions();
          this.logger.log(
            `Weekly referral payout completed batch=${result.batchCode} referrers=${result.paidReferrers} orders=${result.paidOrders} distributed=${result.totalDistributedUsdt} USDT skippedRestricted=${result.skippedRestrictedReferrers}`,
          );
        }
      },
      { connection, concurrency: 1 },
    );

    this.worker.on('failed', (job, error) =>
      this.logger.warn(
        `Referrals payout job failed job=${job?.name ?? 'unknown'}: ${error.message}`,
      ),
    );
    this.worker.on('error', (error) =>
      this.logger.error(`Referrals payout worker error: ${error.message}`),
    );
  }

  async onModuleDestroy(): Promise<void> {
    const close = [this.worker?.close(), this.queue?.close()].filter(
      (value): value is Promise<void> => Boolean(value),
    );
    this.worker = undefined;
    this.queue = undefined;
    await Promise.allSettled(close);
  }
}
