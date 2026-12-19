import { loadEnv } from './env.js';

describe('loadEnv', () => {
  it('applies defaults', () => {
    const env = loadEnv({});
    expect(env).toEqual({
      NODE_ENV: 'development',
      HOST: '0.0.0.0',
      PORT: 4000,
      SWAGGER_ENABLED: false,
    });
  });

  it('parses provided values', () => {
    const env = loadEnv({ PORT: '5000', SWAGGER_ENABLED: 'true', NODE_ENV: 'production' });
    expect(env.PORT).toBe(5000);
    expect(env.SWAGGER_ENABLED).toBe(true);
    expect(env.NODE_ENV).toBe('production');
  });

  it('rejects invalid values with a readable error', () => {
    expect(() => loadEnv({ PORT: 'not-a-port' })).toThrow(/Invalid environment configuration/);
  });
});
