import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import { parseRedisConnectionOptions } from '../notifications/notifications.types';
import {
  FULFILLMENT_API_DISPATCH,
  FULFILLMENT_API_POLL,
  FULFILLMENT_API_QUEUE,
  FULFILLMENT_API_RECONCILE,
  FULFILLMENT_CREDENTIAL_PURGE,
  FULFILLMENT_MANUAL_DISPATCH,
  FULFILLMENT_OTP_REMINDER,
  FULFILLMENT_OTP_TIMEOUT,
  FULFILLMENT_SLA_WARNING,
  FULFILLMENT_SLA_QUEUE,
  FulfillmentJob,
} from './fulfillment.types';
import { FulfillmentService } from './fulfillment.service';
import { ManualFulfillmentService } from './manual-fulfillment.service';

@Injectable()
export class FulfillmentWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FulfillmentWorker.name);
  private apiWorker?: Worker<FulfillmentJob>;
  private slaWorker?: Worker<FulfillmentJob>;
  private slaQueue?: Queue<FulfillmentJob>;

  constructor(
    private readonly config: ConfigService,
    private readonly fulfillment: FulfillmentService,
    private readonly manual: ManualFulfillmentService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.config.get<string>('NODE_ENV') === 'test') return;
    const connection = parseRedisConnectionOptions(this.config.get<string>('REDIS_URL'));
    this.slaQueue = new Queue<FulfillmentJob>(FULFILLMENT_SLA_QUEUE, { connection });
    await this.slaQueue.upsertJobScheduler(
      FULFILLMENT_CREDENTIAL_PURGE,
      { every: 24 * 60 * 60 * 1000 },
      { name: FULFILLMENT_CREDENTIAL_PURGE, data: {} },
    );
    await this.slaQueue.upsertJobScheduler(
      FULFILLMENT_API_RECONCILE,
      { every: 2 * 60 * 1000 },
      { name: FULFILLMENT_API_RECONCILE, data: {} },
    );
    this.apiWorker = new Worker<FulfillmentJob>(FULFILLMENT_API_QUEUE, async (job) => {
      if (job.name === FULFILLMENT_API_DISPATCH && job.data.orderId) {
        await this.fulfillment.processApiOrder(job.data.orderId);
      } else if (job.name === FULFILLMENT_API_POLL && job.data.orderId) {
        await this.fulfillment.pollApiOrder(job.data.orderId, job.data.attempt ?? 1);
      }
    }, { connection, concurrency: 5, lockDuration: 90_000, stalledInterval: 60_000 });
    this.slaWorker = new Worker<FulfillmentJob>(FULFILLMENT_SLA_QUEUE, async (job) => {
      if (job.name === FULFILLMENT_CREDENTIAL_PURGE) await this.fulfillment.purgeExpiredCustomerInputs();
      else if (job.name === FULFILLMENT_API_RECONCILE) await this.fulfillment.reconcileStuckApiOrders();
      else if (job.name === FULFILLMENT_MANUAL_DISPATCH && job.data.orderId) await this.manual.dispatchManualOrder(job.data.orderId);
      else if (job.name === FULFILLMENT_SLA_WARNING && job.data.orderId) await this.manual.processSlaWarningJob(job.data.orderId);
      else if (job.name === FULFILLMENT_OTP_REMINDER && job.data.orderId && job.data.requestedAtMs) {
        await this.manual.processOtpReminderJob(job.data.orderId, job.data.requestedAtMs);
      } else if (job.name === FULFILLMENT_OTP_TIMEOUT && job.data.orderId && job.data.requestedAtMs) {
        await this.manual.processOtpTimeoutJob(job.data.orderId, job.data.requestedAtMs);
      }
    }, { connection, concurrency: 2 });
    this.apiWorker.on('failed', (job, error) => this.logger.warn(`Fulfillment job failed job=${job?.name ?? 'unknown'}: ${error.message}`));
    this.slaWorker.on('failed', (job, error) => this.logger.warn(`Fulfillment SLA job failed job=${job?.name ?? 'unknown'}: ${error.message}`));
    this.apiWorker.on('error', (error) => this.logger.error(`Fulfillment API worker error: ${error.message}`));
    this.slaWorker.on('error', (error) => this.logger.error(`Fulfillment SLA worker error: ${error.message}`));
  }

  async onModuleDestroy(): Promise<void> {
    const close = [this.apiWorker?.close(), this.slaWorker?.close(), this.slaQueue?.close()].filter(
      (value): value is Promise<void> => Boolean(value),
    );
    this.apiWorker = undefined;
    this.slaWorker = undefined;
    this.slaQueue = undefined;
    await Promise.allSettled(close);
  }
}
