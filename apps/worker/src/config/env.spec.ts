import { loadEnv } from './env.js';

const required = {
  REDIS_URL: 'redis://localhost:6379',
  DATABASE_URL: 'postgres://bholtav:secret@localhost:5432/bholtav',
  MEDIA_PUBLIC_BASE_URL: 'http://localhost:9000/bholtav-media/',
};

describe('loadEnv', () => {
  it('applies defaults', () => {
    const env = loadEnv(required);
    expect(env.PORT).toBe(4002);
    expect(env.HOST).toBe('0.0.0.0');
    expect(env.QUEUE_PREFIX).toBe('bholtav');
    expect(env.OUTBOX_POLL_INTERVAL_MS).toBe(1_000);
    expect(env.OUTBOX_BATCH_SIZE).toBe(100);
    expect(env.OUTBOX_MAX_ATTEMPTS).toBe(10);
    expect(env.DATABASE_POOL_MAX).toBe(10);
    expect(env.S3_BUCKET).toBe('bholtav-media');
    expect(env.MEDIA_PUBLIC_BASE_URL).toBe('http://localhost:9000/bholtav-media');
    expect(env.MEDIA_IMAGE_CONCURRENCY).toBe(2);
    expect(env.REDIS_KEY_PREFIX).toBe('bholtav:');
    expect(env.LISTING_ACTIVE_DAYS).toBe(30);
    expect(env.OPENSEARCH_URL).toBe('http://localhost:9200');
    expect(env.OPENSEARCH_INDEX_PREFIX).toBe('bholtav');
    expect(env.OPENSEARCH_REPLICAS).toBe(0);
    expect(env.SEARCH_REINDEX_BATCH_SIZE).toBe(500);
  });

  it('validates the search settings', () => {
    expect(() => loadEnv({ ...required, OPENSEARCH_USERNAME: 'admin' })).toThrow(
      /OPENSEARCH_USERNAME/,
    );
    expect(() => loadEnv({ ...required, OPENSEARCH_INDEX_PREFIX: 'Bad*Prefix' })).toThrow(
      /OPENSEARCH_INDEX_PREFIX/,
    );
    expect(() => loadEnv({ ...required, OPENSEARCH_URL: 'ftp://search' })).toThrow(
      /OPENSEARCH_URL/,
    );
    expect(() => loadEnv({ ...required, SEARCH_REINDEX_BATCH_SIZE: '1' })).toThrow(
      /SEARCH_REINDEX_BATCH_SIZE/,
    );
  });

  it('validates the listing settings', () => {
    expect(loadEnv({ ...required, LISTING_ACTIVE_DAYS: '45' }).LISTING_ACTIVE_DAYS).toBe(45);
    expect(() => loadEnv({ ...required, LISTING_ACTIVE_DAYS: '0' })).toThrow(/LISTING_ACTIVE_DAYS/);
    expect(() => loadEnv({ ...required, REDIS_KEY_PREFIX: 'bholtav' })).toThrow(/REDIS_KEY_PREFIX/);
  });

  it('requires credential pairs and refuses local credentials in production', () => {
    expect(() => loadEnv({ ...required, S3_ACCESS_KEY_ID: 'key' })).toThrow(/S3_ACCESS_KEY_ID/);
    expect(() => loadEnv({ ...required, MUX_TOKEN_ID: 'id' })).toThrow(/MUX_TOKEN_ID/);
    expect(() =>
      loadEnv({
        ...required,
        NODE_ENV: 'production',
        S3_ACCESS_KEY_ID: 'bholtav',
        S3_SECRET_ACCESS_KEY: 'bholtav_local_only',
      }),
    ).toThrow(/S3_SECRET_ACCESS_KEY/);
  });

  it('requires REDIS_URL and DATABASE_URL', () => {
    expect(() => loadEnv({ DATABASE_URL: required.DATABASE_URL })).toThrow(/REDIS_URL/);
    expect(() => loadEnv({ REDIS_URL: required.REDIS_URL })).toThrow(/DATABASE_URL/);
  });

  it('rejects out-of-range outbox settings and unsafe queue prefixes', () => {
    expect(() => loadEnv({ ...required, OUTBOX_BATCH_SIZE: '0' })).toThrow(/OUTBOX_BATCH_SIZE/);
    expect(() => loadEnv({ ...required, OUTBOX_POLL_INTERVAL_MS: '10' })).toThrow(
      /OUTBOX_POLL_INTERVAL_MS/,
    );
    expect(() => loadEnv({ ...required, QUEUE_PREFIX: 'bull:x' })).toThrow(/QUEUE_PREFIX/);
  });
});
