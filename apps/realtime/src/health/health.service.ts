import { Inject, Injectable } from '@nestjs/common';
import type { DependencyCheck, HealthResponse } from '@bholtav/shared-types';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';
import { SERVICE_VERSION } from '../version.js';

@Injectable()
export class HealthService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async getHealth(): Promise<HealthResponse> {
    const redis = await this.checkRedis();
    return {
      status: redis.status === 'up' ? 'ok' : 'degraded',
      service: 'realtime',
      version: SERVICE_VERSION,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      checks: { redis },
    };
  }

  private async checkRedis(): Promise<DependencyCheck> {
    const started = performance.now();
    try {
      await this.redis.ping();
      return { status: 'up', latencyMs: Math.round(performance.now() - started) };
    } catch {
      return { status: 'down' };
    }
  }
}
