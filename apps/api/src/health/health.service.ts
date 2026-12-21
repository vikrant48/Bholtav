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
    @Inject(DATABASE) private readonly database: Database,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(SEARCH_CLIENT) private readonly search: SearchClient,
  ) {}

  /**
   * The process is up and its dependencies answer. `degraded` (503) when PostgreSQL or Redis is
   * down. OpenSearch is reported but does not count: without it only search and the home feed fail
   * (503 `search.unavailable`), and taking every API instance out of the load balancer for that
   * would break sign-in, selling and chat too.
   */
  async getHealth(): Promise<HealthResponse> {
    const checks: Record<string, DependencyCheck> = {
      database: await this.check(() => this.database.ping('primary')),
      redis: await this.check(async () => {
        const started = performance.now();
        await this.redis.ping();
        return Math.round(performance.now() - started);
      }),
    };
    const opensearch = await this.check(async () => {
      const started = performance.now();
      const response = await this.search.cluster.health({ timeout: '2s' });
      // Yellow (missing replicas, e.g. one local node) still serves searches.
      if (response.body.status === 'red') throw new Error('OpenSearch cluster is red');
      return Math.round(performance.now() - started);
    });
    if (this.database.hasReplica) {
      checks.databaseReplica = await this.check(() => this.database.ping('replica'));
    }
    const status = Object.values(checks).every((check) => check.status === 'up')
      ? 'ok'
      : 'degraded';
    return {
      status,
      service: 'api',
      version: SERVICE_VERSION,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      checks: { ...checks, opensearch },
    };
  }

  private async check(ping: () => Promise<number>): Promise<DependencyCheck> {
    try {
      return { status: 'up', latencyMs: await ping() };
    } catch {
      // The reason stays out of the public response (it can name hosts and users).
      return { status: 'down' };
    }
  }
}
