import { describe, expect, it } from 'vitest';
import { searchEnvSchema } from './env.js';

describe('searchEnvSchema', () => {
  it('has local defaults', () => {
    expect(searchEnvSchema.parse({})).toEqual({
      OPENSEARCH_URL: 'http://localhost:9200',
      OPENSEARCH_INDEX_PREFIX: 'bholtav',
    });
  });

  it('checks the prefix and the credential pair', () => {
    expect(searchEnvSchema.safeParse({ OPENSEARCH_INDEX_PREFIX: 'Bad Prefix' }).success).toBe(
      false,
    );
    expect(searchEnvSchema.safeParse({ OPENSEARCH_USERNAME: 'admin' }).success).toBe(false);
    expect(
      searchEnvSchema.safeParse({ OPENSEARCH_USERNAME: 'admin', OPENSEARCH_PASSWORD: 'x' }).success,
    ).toBe(true);
  });
});
