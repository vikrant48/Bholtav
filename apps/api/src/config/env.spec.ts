import { loadEnv } from './env.js';

const DATABASE_URL = 'postgres://bholtav:secret@localhost:5432/bholtav';

describe('loadEnv', () => {
  it('applies defaults', () => {
    const env = loadEnv({ DATABASE_URL });
    expect(env).toEqual({
      NODE_ENV: 'development',
      HOST: '0.0.0.0',
      PORT: 4000,
      SWAGGER_ENABLED: false,
      DATABASE_URL,
      DATABASE_POOL_MAX: 10,
      DATABASE_READ_POOL_MAX: 10,
      DATABASE_STATEMENT_TIMEOUT_MS: 10_000,
    });
  });

  it('parses provided values', () => {
    const env = loadEnv({
      PORT: '5000',
      SWAGGER_ENABLED: 'true',
      NODE_ENV: 'production',
      DATABASE_URL,
      DATABASE_READ_URL: 'postgresql://reader:secret@replica:5432/bholtav',
    });
    expect(env.PORT).toBe(5000);
    expect(env.SWAGGER_ENABLED).toBe(true);
    expect(env.NODE_ENV).toBe('production');
    expect(env.DATABASE_READ_URL).toBe('postgresql://reader:secret@replica:5432/bholtav');
  });

  it('rejects invalid values with a readable error', () => {
    expect(() => loadEnv({ PORT: 'not-a-port', DATABASE_URL })).toThrow(
      /Invalid environment configuration/,
    );
  });

  it('requires a PostgreSQL database URL', () => {
    expect(() => loadEnv({})).toThrow(/DATABASE_URL/);
    expect(() => loadEnv({ DATABASE_URL: 'mysql://localhost/bholtav' })).toThrow(/DATABASE_URL/);
    expect(() => loadEnv({ DATABASE_URL, DATABASE_POOL_MAX: '0' })).toThrow(/DATABASE_POOL_MAX/);
  });
});
