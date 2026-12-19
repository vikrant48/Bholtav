import { type DynamicModule, Module } from '@nestjs/common';
import { ENV, type Env } from './config/env.js';
import { EventsModule } from './events/events.module.js';
import { HealthModule } from './health/health.module.js';
import { RedisModule } from './redis/redis.module.js';

@Module({})
export class AppModule {
  static register(env: Env): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [RedisModule, HealthModule, EventsModule],
      providers: [{ provide: ENV, useValue: env }],
      exports: [ENV],
    };
  }
}
