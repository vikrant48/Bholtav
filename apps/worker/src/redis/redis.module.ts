import { Global, Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env.js';

/**
 * Injection token for the shared Redis client (keys under REDIS_KEY_PREFIX, shared with the API).
 * BullMQ uses its own connections (QueueService).
 */
export const REDIS = Symbol('REDIS');

@Global()
@Module({
  providers: [
    {
      provide: REDIS,
      inject: [ENV],
      useFactory: (env: Env): Redis => {
        const logger = new Logger('Redis');
        const client = new Redis(env.REDIS_URL, {
          maxRetriesPerRequest: 3,
          keyPrefix: env.REDIS_KEY_PREFIX,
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
    if (this.redis.status !== 'end') {
      await this.redis.quit();
    }
  }
}
