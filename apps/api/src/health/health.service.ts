import { Inject, Injectable } from '@nestjs/common';
import type { Database } from '@bholtav/db';
import type { DependencyCheck, HealthResponse } from '@bholtav/shared-types';
import { DATABASE } from '../database/database.module.js';
import { SERVICE_VERSION } from '../version.js';

@Injectable()
export class HealthService {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  /**
   * The process is up and its dependencies answer. `degraded` when any check is down.
   * Further checks (Redis, OpenSearch) are added in the steps that introduce them.
   */
  async getHealth(): Promise<HealthResponse> {
    const checks: Record<string, DependencyCheck> = {
      database: await this.check(() => this.database.ping('primary')),
    };
    if (this.database.hasReplica) {
      checks.databaseReplica = await this.check(() => this.database.ping('replica'));
    }
    return {
      status: Object.values(checks).every((check) => check.status === 'up') ? 'ok' : 'degraded',
      service: 'api',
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
      // The reason stays out of the public response (it can name hosts and users).
      return { status: 'down' };
    }
  }
}
