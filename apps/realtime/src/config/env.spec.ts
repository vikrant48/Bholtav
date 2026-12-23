import { loadEnv } from './env.js';

const BASE = {
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'local_only_jwt_access_secret_do_not_use_in_production',
  DATABASE_URL: 'postgres://bholtav:bholtav_local_only@localhost:5432/bholtav',
};

describe('loadEnv', () => {
  it('parses Redis URL, CORS origins and defaults', () => {
    const env = loadEnv({
      ...BASE,
      CORS_ORIGINS: 'http://localhost:3000, http://localhost:3001',
    });
    expect(env.PORT).toBe(4001);
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:3000', 'http://localhost:3001']);
    expect(env.REDIS_KEY_PREFIX).toBe('bholtav:');
    expect(env.CHAT_MEMBERS_CACHE_SECONDS).toBe(300);
    expect(env.TYPING_EVENTS_PER_SECOND).toBe(2);
  });

  it('requires REDIS_URL, the access-token key and the database', () => {
    expect(() => loadEnv({})).toThrow(/REDIS_URL/);
    expect(() => loadEnv({ ...BASE, JWT_ACCESS_SECRET: undefined })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => loadEnv({ ...BASE, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
  });

  it('rejects a non-redis URL and a short key', () => {
    expect(() => loadEnv({ ...BASE, REDIS_URL: 'http://localhost:6379' })).toThrow(
      /Invalid environment configuration/,
    );
    expect(() => loadEnv({ ...BASE, JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('refuses the local key in production', () => {
    expect(() => loadEnv({ ...BASE, NODE_ENV: 'production' })).toThrow(/local development value/);
    expect(
      loadEnv({ ...BASE, NODE_ENV: 'production', JWT_ACCESS_SECRET: 'x'.repeat(48) }).NODE_ENV,
    ).toBe('production');
  });
});
