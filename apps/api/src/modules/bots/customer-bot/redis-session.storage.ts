import type { StorageAdapter } from 'grammy';
import type Redis from 'ioredis';

const DEFAULT_KEY_PREFIX = 'tg:sess:customer:';
const DEFAULT_TTL_SECONDS = 3600;

/** grammY StorageAdapter storing JSON session state in Redis with a rolling 1-hour EX TTL. */
export class RedisSessionStorage<T> implements StorageAdapter<T> {
  constructor(
    private readonly redis: Redis,
    private readonly keyPrefix = DEFAULT_KEY_PREFIX,
    private readonly ttlSeconds = DEFAULT_TTL_SECONDS,
  ) {}

  private formatKey(key: string): string {
    return `${this.keyPrefix}${key}`;
  }

  async read(key: string): Promise<T | undefined> {
    const raw = await this.redis.get(this.formatKey(key));
    if (raw === null || raw === undefined) {
      return undefined;
    }
    try {
      return JSON.parse(raw) as T;
    } catch {
      return undefined;
    }
  }

  async write(key: string, value: T): Promise<void> {
    await this.redis.set(this.formatKey(key), JSON.stringify(value), 'EX', this.ttlSeconds);
  }

  async delete(key: string): Promise<void> {
    await this.redis.del(this.formatKey(key));
  }
}
