import { Global, Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env.js';

/**
 * Injection token for the shared Redis client. Every key gets REDIS_KEY_PREFIX, the API's prefix,
 * so the signed-out sessions the API writes are found under the same names. The Socket.IO adapter
 * uses its own connections (RedisIoAdapter).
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
        // Fail a command after a few retries instead of queueing it forever: sign-ins and typing
        // events then fail closed.
        const client = new Redis(env.REDIS_URL, {
          keyPrefix: env.REDIS_KEY_PREFIX,
          maxRetriesPerRequest: 3,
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
