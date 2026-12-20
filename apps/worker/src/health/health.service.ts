import { Inject, Injectable } from '@nestjs/common';
import type { Database } from '@bholtav/db';
import type { DependencyCheck, HealthResponse } from '@bholtav/shared-types';
import type { Redis } from 'ioredis';
import { DATABASE } from '../database/database.module.js';
import { REDIS } from '../redis/redis.module.js';
import { SERVICE_VERSION } from '../version.js';

@Injectable()
export class HealthService {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(DATABASE) private readonly database: Database,
  ) {}

  /** `degraded` when any dependency is down. */
  async getHealth(): Promise<HealthResponse> {
    const [redis, database] = await Promise.all([
      this.check(async () => {
        const started = performance.now();
        await this.redis.ping();
        return Math.round(performance.now() - started);
      }),
      this.check(() => this.database.ping('primary')),
    ]);
    const checks: Record<string, DependencyCheck> = { redis, database };
    return {
      status: Object.values(checks).every((check) => check.status === 'up') ? 'ok' : 'degraded',
      service: 'worker',
      version: SERVICE_VERSION,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      checks,
    };
  }

  private async check(ping: () => Promise<number>): Promise<DependencyCheck> {
    try {
      return { status: 'up', latencyMs: await ping() };
    } catch {
      return { status: 'down' };
    }
  }
}
