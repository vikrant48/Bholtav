import { randomBytes } from 'node:crypto';
import { testServerUrl } from '@bholtav/db/testing';
import { type Env, loadEnv } from '../../src/config/env.js';

export const TEST_GOOGLE_CLIENT_ID = 'test-google-client.apps.googleusercontent.com';
export const TEST_APPLE_CLIENT_ID = 'in.bholtav.app.test';

/**
 * A validated test environment: the test database server (`TEST_DATABASE_URL` or the
 * docker-compose PostgreSQL), the docker-compose Redis under a unique key prefix (so rate limits
 * and OTP challenges never leak between test files), and test-only secrets.
 */
export function testEnv(overrides: Record<string, string> = {}): Env {
  return loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL: testServerUrl(),
    REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
    REDIS_KEY_PREFIX: `test-${randomBytes(6).toString('hex')}:`,
    JWT_ACCESS_SECRET: 'test-only-jwt-access-secret-0123456789abcdef',
    OTP_PEPPER: 'test-only-otp-pepper-0123456789abcdef0123',
    SMS_PROVIDER: 'console',
    GOOGLE_CLIENT_IDS: TEST_GOOGLE_CLIENT_ID,
    APPLE_CLIENT_IDS: TEST_APPLE_CLIENT_ID,
    ...overrides,
  });
}
