import { Controller, Get, Inject, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection } from '@nestjs/mongoose';
import Redis from 'ioredis';
import { Connection } from 'mongoose';
import { REDIS_CLIENT } from '../../common/redis/redis.module';
import { CustomerBotService } from '../bots/customer-bot/customer-bot.service';
import { OrderBotRegistryService } from '../bots/order-bots/order-bot-registry.service';
import { WorkerHeartbeatStatus } from '../observability/observability.types';
import { WorkerHeartbeatService } from '../observability/worker-heartbeat.service';

export interface HealthResponse {
  status: 'ok';
  mongoReplicaSet: string;
  redis: 'ok';
  customerBot: {
    configured: boolean;
    initialized: boolean;
  };
  orderBots?: { total: number; active: number; webhookError: number };
  worker: WorkerHeartbeatStatus;
}

@Controller('health')
export class HealthController {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly configService: ConfigService,
    @Optional() private readonly customerBot?: CustomerBotService,
    @Optional() private readonly orderBotRegistry?: OrderBotRegistryService,
    @Optional() private readonly workerHeartbeat?: WorkerHeartbeatService,
  ) {}

  @Get()
  async check(): Promise<HealthResponse> {
    const db = this.connection.db;
    if (!db) {
      throw new ServiceUnavailableException('MongoDB connection unavailable');
    }

    const hello = await db.admin().command({ hello: 1 });
    if (typeof hello.setName !== 'string' || hello.setName.length === 0) {
      throw new ServiceUnavailableException('MongoDB replica set inactive');
    }

    const ping = await this.redis.ping();
    if (ping !== 'PONG') {
      throw new ServiceUnavailableException('Redis ping failed');
    }

    const configured = Boolean(this.configService.get<string>('CUSTOMER_BOT_TOKEN')?.trim());
    const initialized = Boolean(this.customerBot?.getBot());
    const [orderBots, worker] = await Promise.all([
      this.orderBotRegistry?.getHealthCounts(),
      this.workerHeartbeat
        ? this.workerHeartbeat.getStatus()
        : Promise.resolve<WorkerHeartbeatStatus>({ status: 'unknown', lastSeenAt: null }),
    ]);

    return {
      status: 'ok',
      mongoReplicaSet: hello.setName,
      redis: 'ok',
      customerBot: { configured, initialized },
      ...(orderBots ? { orderBots } : {}),
      worker,
    };
  }
}
