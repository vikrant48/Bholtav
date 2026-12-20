import { randomBytes } from 'node:crypto';
import { testServerUrl } from '@bholtav/db/testing';
import { createSearchClient } from '@bholtav/search';
import { type Env, loadEnv } from '../../src/config/env.js';

/**
 * A validated test environment: the docker-compose Redis (or `REDIS_URL`) under a unique queue
 * prefix, so tests never see each other's jobs or real ones, the test database server, and the
 * docker-compose OpenSearch (or `OPENSEARCH_URL`) under a unique index prefix.
 */
export function testEnv(overrides: Record<string, string> = {}): Env {
  return loadEnv({
    NODE_ENV: 'test',
    REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
    DATABASE_URL: testServerUrl(),
    QUEUE_PREFIX: `test-${randomBytes(6).toString('hex')}`,
    REDIS_KEY_PREFIX: `test-${randomBytes(6).toString('hex')}:`,
    // The docker-compose MinIO.
    S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://localhost:9000',
    S3_FORCE_PATH_STYLE: 'true',
    S3_ACCESS_KEY_ID: 'bholtav',
    S3_SECRET_ACCESS_KEY: 'bholtav_local_only',
    MEDIA_PUBLIC_BASE_URL: 'http://localhost:9000/bholtav-media',
    OPENSEARCH_URL: process.env.OPENSEARCH_URL ?? 'http://localhost:9200',
    OPENSEARCH_INDEX_PREFIX: `test-${randomBytes(6).toString('hex')}`,
    ...overrides,
  });
}

/** Deletes the search indices a test created under its own index prefix. */
export async function dropTestSearchIndices(env: Env): Promise<void> {
  const client = createSearchClient({ url: env.OPENSEARCH_URL });
  try {
    await client.indices.delete({
      index: `${env.OPENSEARCH_INDEX_PREFIX}-*`,
      ignore_unavailable: true,
      allow_no_indices: true,
      expand_wildcards: 'all',
    });
  } finally {
    await client.close();
  }
}
