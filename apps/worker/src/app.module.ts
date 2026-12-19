import { type DynamicModule, Module } from '@nestjs/common';
import { ENV, type Env } from './config/env.js';
import { HealthModule } from './health/health.module.js';
import { RedisModule } from './redis/redis.module.js';

/**
 * Worker root module. BullMQ queues and processors are registered here as features need them
 * (media processing in Step 7, search indexing in Step 10, expiries in Step 15, ...).
 */
@Module({})
export class AppModule {
  static register(env: Env): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [RedisModule, HealthModule],
      providers: [{ provide: ENV, useValue: env }],
      exports: [ENV],
    };
  }
}
