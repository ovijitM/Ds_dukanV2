import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Worker } from 'bullmq';
import { parseRedisConnectionOptions } from '../notifications/notifications.types';
import {
  ANNOUNCEMENTS_DISPATCH_JOB,
  ANNOUNCEMENTS_QUEUE,
  AnnouncementJob,
} from './announcements.types';
import { AnnouncementsService } from './announcements.service';

@Injectable()
export class AnnouncementsWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AnnouncementsWorker.name);
  private worker?: Worker<AnnouncementJob>;

  constructor(
    private readonly config: ConfigService,
    private readonly announcementsService: AnnouncementsService,
  ) {}

  onModuleInit(): void {
    if (this.config.get<string>('NODE_ENV') === 'test') {
      return;
    }
    const connection = parseRedisConnectionOptions(this.config.get<string>('REDIS_URL'));
    this.worker = new Worker<AnnouncementJob>(
      ANNOUNCEMENTS_QUEUE,
      async (job) => {
        if (job.name === ANNOUNCEMENTS_DISPATCH_JOB && job.data.announcementId) {
          await this.announcementsService.processBroadcast(job.data.announcementId);
        }
      },
      { connection, concurrency: 1 },
    );

    this.worker.on('failed', (job, err) => {
      this.logger.warn(
        `Announcements job failed id=${job?.id ?? 'unknown'}: ${err.message}`,
      );
    });
    this.worker.on('error', (err) => {
      this.logger.error(`Announcements worker error: ${err.message}`);
    });
  }

  async onModuleDestroy(): Promise<void> {
    const active = this.worker;
    this.worker = undefined;
    if (active) {
      await active.close().catch(() => undefined);
    }
  }
}
