import { loadEnv } from './env.js';

describe('loadEnv', () => {
  it('parses Redis URL and CORS origins', () => {
    const env = loadEnv({
      REDIS_URL: 'redis://localhost:6379',
      CORS_ORIGINS: 'http://localhost:3000, http://localhost:3001',
    });
    expect(env.PORT).toBe(4001);
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:3000', 'http://localhost:3001']);
  });

  it('requires REDIS_URL', () => {
    expect(() => loadEnv({})).toThrow(/REDIS_URL/);
  });

  it('rejects a non-redis URL', () => {
    expect(() => loadEnv({ REDIS_URL: 'http://localhost:6379' })).toThrow(
      /Invalid environment configuration/,
    );
  });
});
