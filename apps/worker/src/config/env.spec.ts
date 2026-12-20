import { loadEnv } from './env.js';

const required = {
  REDIS_URL: 'redis://localhost:6379',
  DATABASE_URL: 'postgres://bholtav:secret@localhost:5432/bholtav',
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
