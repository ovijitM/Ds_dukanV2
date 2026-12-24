import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConnectionOptions, JobsOptions, Queue } from 'bullmq';
import { parseRedisConnectionOptions } from '../notifications/notifications.types';
import {
  FULFILLMENT_API_DISPATCH,
  FULFILLMENT_API_POLL,
  FULFILLMENT_API_QUEUE,
  FULFILLMENT_CREDENTIAL_PURGE,
  FULFILLMENT_MANUAL_DISPATCH,
  FULFILLMENT_OTP_REMINDER,
  FULFILLMENT_OTP_TIMEOUT,
  FULFILLMENT_QUEUE_TRANSPORT,
  FULFILLMENT_SLA_QUEUE,
  FULFILLMENT_SLA_WARNING,
  FulfillmentJob,
  FulfillmentQueueTransport,
} from './fulfillment.types';

export class InMemoryFulfillmentQueueTransport implements FulfillmentQueueTransport {
  readonly records: Array<{ queue: 'api' | 'sla'; name: string; data: FulfillmentJob; delayMs?: number }> = [];
  async enqueue(queue: 'api' | 'sla', name: string, data: FulfillmentJob, delayMs?: number): Promise<void> {
    this.records.push({ queue, name, data, delayMs });
  }
}

export class BullMqFulfillmentQueueTransport implements FulfillmentQueueTransport, OnModuleDestroy {
  private readonly logger = new Logger(BullMqFulfillmentQueueTransport.name);
  private readonly connection: ConnectionOptions;
  private readonly queues = new Map<'api' | 'sla', Queue<FulfillmentJob>>();

  constructor(redisUrl?: string) {
    this.connection = parseRedisConnectionOptions(redisUrl);
  }

  async enqueue(queue: 'api' | 'sla', name: string, data: FulfillmentJob, delayMs?: number): Promise<void> {
    const target = this.getQueue(queue);
    const options: JobsOptions = {
      ...(delayMs && delayMs > 0 ? { delay: Math.trunc(delayMs) } : {}),
      ...(data.orderId
        ? { jobId: `${name}:${data.orderId}:${data.attempt ?? data.requestedAtMs ?? data.scheduleKey ?? 'once'}` }
        : {}),
    };
    await target.add(name, data, options);
  }

  async close(): Promise<void> {
    const queues = [...this.queues.values()];
    this.queues.clear();
    await Promise.allSettled(queues.map((queue) => queue.close()));
  }

  onModuleDestroy(): Promise<void> { return this.close(); }

  private getQueue(kind: 'api' | 'sla'): Queue<FulfillmentJob> {
    const current = this.queues.get(kind);
    if (current) return current;
    const name = kind === 'api' ? FULFILLMENT_API_QUEUE : FULFILLMENT_SLA_QUEUE;
    const queue = new Queue<FulfillmentJob>(name, {
      connection: this.connection,
      defaultJobOptions: { attempts: 5, backoff: { type: 'exponential', delay: 3000 }, removeOnComplete: 500, removeOnFail: 1000 },
    });
    queue.on('error', (error) => this.logger.error(`BullMQ queue error queue=${name}: ${error.message}`));
    this.queues.set(kind, queue);
    return queue;
  }
}

@Injectable()
export class FulfillmentQueueService {
  constructor(@Inject(FULFILLMENT_QUEUE_TRANSPORT) private readonly transport: FulfillmentQueueTransport) {}

  enqueueApiDispatch(orderId: string, scheduleKey?: string | number): Promise<void> {
    return this.transport.enqueue('api', FULFILLMENT_API_DISPATCH, {
      orderId,
      ...(scheduleKey !== undefined ? { scheduleKey } : {}),
    });
  }
  enqueueApiStatusPoll(
    orderId: string,
    attempt: number,
    delayMs: number,
    scheduleKey?: string | number,
  ): Promise<void> {
    return this.transport.enqueue(
      'api',
      FULFILLMENT_API_POLL,
      { orderId, attempt, ...(scheduleKey !== undefined ? { scheduleKey } : {}) },
      delayMs,
    );
  }
  enqueueManualDispatch(orderId: string): Promise<void> {
    return this.transport.enqueue('sla', FULFILLMENT_MANUAL_DISPATCH, { orderId });
  }
  enqueueManualSlaWarning(orderId: string, delayMs: number, scheduleKey: string | number = Date.now()): Promise<void> {
    return this.transport.enqueue('sla', FULFILLMENT_SLA_WARNING, { orderId, scheduleKey }, delayMs);
  }
  enqueueOtpReminder(orderId: string, requestedAtMs: number, delayMs: number): Promise<void> {
    return this.transport.enqueue('sla', FULFILLMENT_OTP_REMINDER, { orderId, requestedAtMs }, delayMs);
  }
  enqueueOtpTimeout(orderId: string, requestedAtMs: number, delayMs: number): Promise<void> {
    return this.transport.enqueue('sla', FULFILLMENT_OTP_TIMEOUT, { orderId, requestedAtMs }, delayMs);
  }
  enqueueCredentialPurge(): Promise<void> {
    return this.transport.enqueue('sla', FULFILLMENT_CREDENTIAL_PURGE, {}, 0);
  }
}

export function fulfillmentQueueTransportFactory(config: ConfigService): FulfillmentQueueTransport {
  if (config.get<string>('NODE_ENV') === 'test') return new InMemoryFulfillmentQueueTransport();
  return new BullMqFulfillmentQueueTransport(config.get<string>('REDIS_URL', 'redis://127.0.0.1:6379'));
}
