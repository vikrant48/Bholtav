import { testServerUrl } from '@bholtav/db/testing';
import { type Env, loadEnv } from '../../src/config/env.js';

/**
 * A validated test environment. The database is the test server's (`TEST_DATABASE_URL` or the
 * docker-compose PostgreSQL) unless overridden; tests that write data create their own database.
 */
export function testEnv(overrides: Record<string, string> = {}): Env {
  return loadEnv({ NODE_ENV: 'test', DATABASE_URL: testServerUrl(), ...overrides });
}
