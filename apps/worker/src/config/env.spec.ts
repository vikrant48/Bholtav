import { loadEnv } from './env.js';

describe('loadEnv', () => {
  it('applies defaults', () => {
    const env = loadEnv({ REDIS_URL: 'redis://localhost:6379' });
    expect(env.PORT).toBe(4002);
    expect(env.HOST).toBe('0.0.0.0');
  });

  it('requires REDIS_URL', () => {
    expect(() => loadEnv({})).toThrow(/REDIS_URL/);
  });
});
