import { Global, Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env.js';

/** Injection token for the shared Redis client (every key gets `REDIS_KEY_PREFIX`). */
export const REDIS = Symbol('REDIS');

@Global()
@Module({
  providers: [
    {
      provide: REDIS,
      inject: [ENV],
      useFactory: (env: Env): Redis => {
        const logger = new Logger('Redis');
        // Fail a command after a few retries instead of queueing it forever: callers answer 503.
        const client = new Redis(env.REDIS_URL, {
          keyPrefix: env.REDIS_KEY_PREFIX,
          maxRetriesPerRequest: 3,
          lazyConnect: true,
        });
        client.on('error', (error: Error) => {
          logger.error(`Redis connection error: ${error.message}`);
        });
        return client;
      },
    },
  ],
  exports: [REDIS],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async onApplicationShutdown(): Promise<void> {
    if (this.redis.status === 'ready' || this.redis.status === 'connect') {
      await this.redis.quit();
    } else {
      this.redis.disconnect();
    }
  }
}
