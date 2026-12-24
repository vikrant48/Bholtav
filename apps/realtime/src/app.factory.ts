import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { socketIoRedisKey } from '@bholtav/validation';
import { AppModule } from './app.module.js';
import type { Env } from './config/env.js';
import { RedisIoAdapter } from './redis/redis-io.adapter.js';

/** Builds the Nest application. Shared by `main.ts` and the e2e tests. */
export async function createApp(env: Env): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(env),
    // X-Forwarded-For is believed only from the reverse proxy (private network, TRUSTED_PROXIES).
    new FastifyAdapter({ trustProxy: [...env.TRUSTED_PROXIES] }),
  );

  const ioAdapter = new RedisIoAdapter(
    app,
    env.REDIS_URL,
    env.CORS_ORIGINS,
    socketIoRedisKey(env.REDIS_KEY_PREFIX),
  );
  await ioAdapter.connectToRedis();
  app.useWebSocketAdapter(ioAdapter);
  app.enableShutdownHooks();

  return app;
}
