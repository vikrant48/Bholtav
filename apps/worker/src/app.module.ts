import { type DynamicModule, Module } from '@nestjs/common';
import { ENV, type Env } from './config/env.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { MaintenanceModule } from './maintenance/maintenance.module.js';
import { OutboxModule } from './outbox/outbox.module.js';
import { QueueModule } from './queue/queue.module.js';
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
      imports: [
        RedisModule,
        DatabaseModule,
        QueueModule,
        HealthModule,
        OutboxModule,
        MaintenanceModule,
      ],
      providers: [{ provide: ENV, useValue: env }],
      exports: [ENV],
    };
  }
}
