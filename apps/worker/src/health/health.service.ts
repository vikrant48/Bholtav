import { Inject, Injectable } from '@nestjs/common';
import type { Database } from '@bholtav/db';
import type { SearchClient } from '@bholtav/search';
import type { DependencyCheck, HealthResponse } from '@bholtav/shared-types';
import type { Redis } from 'ioredis';
import { DATABASE } from '../database/database.module.js';
import { REDIS } from '../redis/redis.module.js';
import { SEARCH_CLIENT } from '../search/search-client.provider.js';
import { SERVICE_VERSION } from '../version.js';

@Injectable()
export class HealthService {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(DATABASE) private readonly database: Database,
    @Inject(SEARCH_CLIENT) private readonly search: SearchClient,
  ) {}

  /**
   * `degraded` when Redis or PostgreSQL is down. OpenSearch is reported but does not count: only
   * search indexing needs it (its jobs retry), and the other jobs must keep running.
   */
  async getHealth(): Promise<HealthResponse> {
    const [redis, database, opensearch] = await Promise.all([
      this.check(async () => {
        const started = performance.now();
        await this.redis.ping();
        return Math.round(performance.now() - started);
      }),
      this.check(() => this.database.ping('primary')),
      this.check(async () => {
        const started = performance.now();
        const response = await this.search.cluster.health({ timeout: '2s' });
        if (response.body.status === 'red') throw new Error('OpenSearch cluster is red');
        return Math.round(performance.now() - started);
      }),
    ]);
    const critical: DependencyCheck[] = [redis, database];
    const checks: Record<string, DependencyCheck> = { redis, database, opensearch };
    return {
      status: critical.every((check) => check.status === 'up') ? 'ok' : 'degraded',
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
