// Module 22 (task 220): a small Redis cache. The database stays the source of truth.
import { createRedis } from './queue.js';

export class RedisCache {
  private readonly redis;

  constructor(
    redisUrl: string,
    private readonly prefix = 'cache:',
  ) {
    this.redis = createRedis(redisUrl, { maxRetriesPerRequest: 1, commandTimeout: 2000 });
  }

  /** Returns undefined when the value is missing or Redis cannot be reached. */
  async get<T>(key: string): Promise<T | undefined> {
    try {
      const text = await this.redis.get(this.name(key));
      return text === null ? undefined : (JSON.parse(text) as T);
    } catch {
      return undefined;
    }
  }

  /** Every value expires, so a forgotten one cannot stay wrong for ever. */
  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1) {
      throw new Error('ttlSeconds must be a whole number, 1 or more');
    }
    const text = JSON.stringify(value);
    if (text === undefined) throw new Error('This value cannot be cached');
    await this.redis.set(this.name(key), text, 'EX', ttlSeconds);
  }

  /** Fails loudly: silently keeping an old value would be worse. */
  async delete(key: string): Promise<void> {
    await this.redis.del(this.name(key));
  }

  close(): void {
    this.redis.disconnect();
  }

  private name(key: string): string {
    if (!key) throw new Error('A cache key is needed');
    return this.prefix + key;
  }
}
