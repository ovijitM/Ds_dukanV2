import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import * as os from 'node:os';
import { REDIS_CLIENT } from '../../common/redis/redis.module';
import {
  WORKER_HEARTBEAT_INTERVAL_MS,
  WORKER_HEARTBEAT_KEY,
  WORKER_HEARTBEAT_TTL_SECONDS,
  WorkerHeartbeatStatus,
} from './observability.types';

@Injectable()
export class WorkerHeartbeatService implements OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  /** Publishes a single worker liveness heartbeat with TTL to Redis. */
  async publishHeartbeat(now: Date = new Date()): Promise<void> {
    const payload = JSON.stringify({
      timestamp: now.toISOString(),
      hostname: os.hostname(),
    });
    await this.redis.set(WORKER_HEARTBEAT_KEY, payload, 'EX', WORKER_HEARTBEAT_TTL_SECONDS);
  }

  /** Starts periodic heartbeat publishing (invoked by WorkerModule). */
  startPublishing(): void {
    if (this.timer) return;
    void this.publishHeartbeat();
    this.timer = setInterval(() => {
      void this.publishHeartbeat();
    }, WORKER_HEARTBEAT_INTERVAL_MS);
    this.timer.unref();
  }

  /** Reads the latest worker heartbeat and reports ok, stale, or unknown. */
  async getStatus(now: Date = new Date()): Promise<WorkerHeartbeatStatus> {
    const raw = await this.redis.get(WORKER_HEARTBEAT_KEY);
    if (!raw) {
      return { status: 'unknown', lastSeenAt: null };
    }
    try {
      const parsed = JSON.parse(raw) as { timestamp?: string };
      if (!parsed.timestamp) {
        return { status: 'unknown', lastSeenAt: null };
      }
      const seenMs = Date.parse(parsed.timestamp);
      if (Number.isNaN(seenMs)) {
        return { status: 'unknown', lastSeenAt: null };
      }
      const ageMs = now.getTime() - seenMs;
      return {
        status: ageMs <= WORKER_HEARTBEAT_TTL_SECONDS * 1000 ? 'ok' : 'stale',
        lastSeenAt: parsed.timestamp,
      };
    } catch {
      return { status: 'unknown', lastSeenAt: null };
    }
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
