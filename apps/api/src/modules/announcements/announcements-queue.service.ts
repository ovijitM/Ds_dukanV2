import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConnectionOptions, Queue } from 'bullmq';
import { parseRedisConnectionOptions } from '../notifications/notifications.types';
import {
  ANNOUNCEMENTS_DISPATCH_JOB,
  ANNOUNCEMENTS_QUEUE,
  ANNOUNCEMENTS_QUEUE_TRANSPORT,
  AnnouncementJob,
  AnnouncementQueueTransport,
} from './announcements.types';

export class InMemoryAnnouncementQueueTransport implements AnnouncementQueueTransport {
  readonly enqueuedIds: string[] = [];

  async enqueue(announcementId: string): Promise<void> {
    this.enqueuedIds.push(announcementId);
  }

  clear(): void {
    this.enqueuedIds.length = 0;
  }
}

export class BullMqAnnouncementQueueTransport
  implements AnnouncementQueueTransport, OnModuleDestroy
{
  private readonly logger = new Logger(BullMqAnnouncementQueueTransport.name);
  private readonly connection: ConnectionOptions;
  private queue?: Queue<AnnouncementJob>;

  constructor(redisUrl?: string) {
    this.connection = parseRedisConnectionOptions(redisUrl);
  }

  async enqueue(announcementId: string): Promise<void> {
    const target = this.getQueue();
    await target.add(
      ANNOUNCEMENTS_DISPATCH_JOB,
      { announcementId },
      {
        jobId: `${ANNOUNCEMENTS_DISPATCH_JOB}_${announcementId}`,
        attempts: 1,
        removeOnComplete: 200,
        removeOnFail: 200,
      },
    );
  }

  async close(): Promise<void> {
    const q = this.queue;
    this.queue = undefined;
    if (q) {
      await q.close().catch(() => undefined);
    }
  }

  onModuleDestroy(): Promise<void> {
    return this.close();
  }

  private getQueue(): Queue<AnnouncementJob> {
    if (this.queue) return this.queue;
    const queue = new Queue<AnnouncementJob>(ANNOUNCEMENTS_QUEUE, {
      connection: this.connection,
    });
    queue.on('error', (err) => {
      this.logger.error(`BullMQ announcements queue error: ${err.message}`);
    });
    this.queue = queue;
    return queue;
  }
}

@Injectable()
export class AnnouncementsQueueService {
  constructor(
    @Inject(ANNOUNCEMENTS_QUEUE_TRANSPORT)
    private readonly transport: AnnouncementQueueTransport,
  ) {}

  enqueueBroadcast(announcementId: string): Promise<void> {
    return this.transport.enqueue(announcementId);
  }
}

export function announcementQueueTransportFactory(
  config: ConfigService,
): AnnouncementQueueTransport {
  if (config.get<string>('NODE_ENV') === 'test') {
    return new InMemoryAnnouncementQueueTransport();
  }
  return new BullMqAnnouncementQueueTransport(
    config.get<string>('REDIS_URL', 'redis://127.0.0.1:6379'),
  );
}
