import { Injectable } from '@nestjs/common';
import type { HealthResponse } from '@bholtav/shared-types';
import { SERVICE_VERSION } from '../version.js';

@Injectable()
export class HealthService {
  /**
   * Liveness: the process is up and serving HTTP.
   * Dependency checks (PostgreSQL, Redis, OpenSearch) are added in the steps that introduce them.
   */
  getHealth(): HealthResponse {
    return {
      status: 'ok',
      service: 'api',
      version: SERVICE_VERSION,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      checks: {},
    };
  }
}
