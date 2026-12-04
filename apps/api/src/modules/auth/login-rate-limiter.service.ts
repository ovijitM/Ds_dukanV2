import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS_CLIENT } from '../../common/redis/redis.module';

const MAX_FAILED_ATTEMPTS = 5;
const BLOCK_WINDOW_SECONDS = 900;

@Injectable()
export class LoginRateLimiterService {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  private buildKey(email: string, ip: string): string {
    return `auth:login:fail:${email.trim().toLowerCase()}:${ip || 'unknown'}`;
  }

  /** Rejects further login attempts with HTTP 429 once threshold is reached. */
  async assertNotBlocked(email: string, ip: string): Promise<void> {
    const countStr = await this.redis.get(this.buildKey(email, ip));
    if (countStr && Number(countStr) >= MAX_FAILED_ATTEMPTS) {
      throw new HttpException(
        'Too many failed login attempts. Try again in 15 minutes.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async recordFailure(email: string, ip: string): Promise<void> {
    const key = this.buildKey(email, ip);
    const count = await this.redis.incr(key);
    if (count === 1) {
      await this.redis.expire(key, BLOCK_WINDOW_SECONDS);
    }
  }

  async clear(email: string, ip: string): Promise<void> {
    await this.redis.del(this.buildKey(email, ip));
  }
}
