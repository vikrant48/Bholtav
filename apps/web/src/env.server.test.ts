import { describe, expect, it } from 'vitest';
import { readServerEnv } from './env.server';

describe('server env', () => {
  it('defaults API_URL to the local API', () => {
    expect(readServerEnv({}).API_URL).toBe('http://localhost:4000');
  });

  it('accepts an origin and strips a trailing slash', () => {
    expect(readServerEnv({ API_URL: 'https://api.bhavbol.com/' }).API_URL).toBe(
      'https://api.bhavbol.com',
    );
  });

  it('rejects paths and other protocols', () => {
    expect(() => readServerEnv({ API_URL: 'http://localhost:4000/v1' })).toThrow();
    expect(() => readServerEnv({ API_URL: 'ftp://localhost' })).toThrow();
  });
});
