import { Controller, Get, Inject, Optional, ServiceUnavailableException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import Redis from 'ioredis';
import { Connection } from 'mongoose';
import { REDIS_CLIENT } from '../../common/redis/redis.module';
import { OrderBotRegistryService } from '../bots/order-bots/order-bot-registry.service';

export interface HealthResponse {
  status: 'ok';
  mongoReplicaSet: string;
  redis: 'ok';
  orderBots?: { total: number; active: number; webhookError: number };
}

@Controller('health')
export class HealthController {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Optional() private readonly orderBotRegistry?: OrderBotRegistryService,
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

    const orderBots = await this.orderBotRegistry?.getHealthCounts();
    return {
      status: 'ok',
      mongoReplicaSet: hello.setName,
      redis: 'ok',
      ...(orderBots ? { orderBots } : {}),
    };
  }
}
