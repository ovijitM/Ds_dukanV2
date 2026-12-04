import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import Redis from 'ioredis';
import { Connection } from 'mongoose';
import { REDIS_CLIENT } from '../../common/redis/redis.module';

export interface HealthResponse {
  status: 'ok';
  mongoReplicaSet: string;
  redis: 'ok';
}

@Controller('health')
export class HealthController {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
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

    return {
      status: 'ok',
      mongoReplicaSet: hello.setName,
      redis: 'ok',
    };
  }
}
