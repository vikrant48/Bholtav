/** Overall status reported by a service's health endpoint. */
export type HealthStatus = 'ok' | 'degraded';

/** Result of checking one dependency (e.g. Redis) from a health endpoint. */
export interface DependencyCheck {
  status: 'up' | 'down';
  /** Round-trip time of the check in milliseconds, when the dependency answered. */
  latencyMs?: number;
}

/** Body returned by every backend service's health endpoint. */
export interface HealthResponse {
  status: HealthStatus;
  service: 'api' | 'realtime' | 'worker';
  version: string;
  /** Seconds since the process started. */
  uptimeSeconds: number;
  timestamp: string;
  checks: Record<string, DependencyCheck>;
}
