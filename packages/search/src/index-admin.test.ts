import { errors } from '@opensearch-project/opensearch';
import { describe, expect, it, vi } from 'vitest';
import type { SearchClient } from './client.js';
import { createListingsIndex } from './index-admin.js';

const NOW = new Date('2026-12-24T10:11:12Z');
const NAME = 'test-listings-v3-20261224101112';

function responseError(type: string): errors.ResponseError {
  return new errors.ResponseError({
    body: { error: { type } },
    statusCode: 400,
    headers: {},
    warnings: null,
    meta: {} as never,
  });
}

function fakeClient(create: (params: { index: string }) => Promise<unknown>) {
  const spy = vi.fn(create);
  return { client: { indices: { create: spy } } as unknown as SearchClient, create: spy };
}

describe('createListingsIndex', () => {
  it('takes the next free name when another creator got the same second', async () => {
    const { client, create } = fakeClient(({ index }) =>
      index === NAME
        ? Promise.reject(responseError('resource_already_exists_exception'))
        : Promise.resolve({}),
    );
    await expect(createListingsIndex(client, 'test', {}, NOW)).resolves.toBe(`${NAME}-2`);
    expect(create.mock.calls.map(([params]) => params.index)).toEqual([NAME, `${NAME}-2`]);
  });

  it('still fails on any other error', async () => {
    const { client, create } = fakeClient(() =>
      Promise.reject(responseError('illegal_argument_exception')),
    );
    await expect(createListingsIndex(client, 'test', {}, NOW)).rejects.toBeInstanceOf(
      errors.ResponseError,
    );
    expect(create).toHaveBeenCalledTimes(1);
  });
});
