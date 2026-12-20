import { randomBytes } from 'node:crypto';
import { testServerUrl } from '@bholtav/db/testing';
import { type Env, loadEnv } from '../../src/config/env.js';

/**
 * A validated test environment: the docker-compose Redis (or `REDIS_URL`) under a unique queue
 * prefix, so tests never see each other's jobs or real ones, and the test database server.
 */
export function testEnv(overrides: Record<string, string> = {}): Env {
  return loadEnv({
    NODE_ENV: 'test',
    REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
    DATABASE_URL: testServerUrl(),
    QUEUE_PREFIX: `test-${randomBytes(6).toString('hex')}`,
    ...overrides,
  });
}
