import { randomBytes } from 'node:crypto';
import { testServerUrl } from '@bholtav/db/testing';
import { type Env, loadEnv } from '../../src/config/env.js';

export const TEST_GOOGLE_CLIENT_ID = 'test-google-client.apps.googleusercontent.com';
export const TEST_APPLE_CLIENT_ID = 'in.bholtav.app.test';
export const TEST_MUX_WEBHOOK_SECRET = 'test-only-mux-webhook-secret';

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
    ADMIN_MFA_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    SMS_PROVIDER: 'console',
    GOOGLE_CLIENT_IDS: TEST_GOOGLE_CLIENT_ID,
    APPLE_CLIENT_IDS: TEST_APPLE_CLIENT_ID,
    // The docker-compose MinIO.
    S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://localhost:9000',
    S3_FORCE_PATH_STYLE: 'true',
    S3_ACCESS_KEY_ID: 'bholtav',
    S3_SECRET_ACCESS_KEY: 'bholtav_local_only',
    MEDIA_PUBLIC_BASE_URL: 'http://localhost:9000/bholtav-media',
    MUX_TOKEN_ID: 'test-mux-token-id',
    MUX_TOKEN_SECRET: 'test-mux-token-secret',
    MUX_WEBHOOK_SECRET: TEST_MUX_WEBHOOK_SECRET,
    // The docker-compose OpenSearch, under an index prefix of this test's own.
    OPENSEARCH_URL: process.env.OPENSEARCH_URL ?? 'http://localhost:9200',
    OPENSEARCH_INDEX_PREFIX: `test-${randomBytes(6).toString('hex')}`,
    ...overrides,
  });
}
