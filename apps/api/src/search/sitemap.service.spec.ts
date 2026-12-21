import type { SearchClient } from '@bholtav/search';
import { SITEMAP_PAGE_SIZE } from '@bholtav/validation';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import type { Env } from '../config/env.js';
import { SitemapService } from './sitemap.service.js';

const env = { OPENSEARCH_INDEX_PREFIX: 'test' } as Env;

function serviceWith(search: (request: unknown) => Promise<{ body: unknown }>) {
  const calls: unknown[] = [];
  const client = {
    search: (request: unknown) => {
      calls.push(request);
      return search(request);
    },
  } as unknown as SearchClient;
  return { service: new SitemapService(client, env), calls };
}

const id = (n: number) => `0193f5a2-7c1e-7d40-9a51-${n.toString(16).padStart(12, '0')}`;

describe('SitemapService', () => {
  it('lists the shards in order with their latest change', async () => {
    const { service, calls } = serviceWith(() =>
      Promise.resolve({
        body: {
          aggregations: {
            shards: {
              buckets: [
                { key: 7, doc_count: 2, lastModified: { value: Date.UTC(2026, 11, 20) } },
                { key: 1, doc_count: 5, lastModified: { value: null } },
              ],
            },
          },
        },
      }),
    );
    await expect(service.shards()).resolves.toEqual({
      shards: [
        { shard: 1, count: 5, lastModified: null },
        { shard: 7, count: 2, lastModified: '2026-12-20T00:00:00.000Z' },
      ],
    });
    expect(calls[0]).toMatchObject({ index: 'test-listings' });
  });

  it('pages a shard in ID order with a cursor', async () => {
    const hits = Array.from({ length: SITEMAP_PAGE_SIZE }, (_, n) => ({
      _source: {
        id: id(n),
        title: `Item ${String(n)}`,
        updatedAt: '2026-12-20T00:00:00.000Z',
        coverPhoto: n === 0 ? { url: 'https://cdn.example.test/a.webp' } : null,
      },
    }));
    const { service, calls } = serviceWith(() => Promise.resolve({ body: { hits: { hits } } }));
    const first = await service.listings(9, undefined);
    expect(first.items).toHaveLength(SITEMAP_PAGE_SIZE);
    expect(first.items[0]?.imageUrl).toBe('https://cdn.example.test/a.webp');
    expect(first.nextCursor).not.toBeNull();

    await service.listings(9, first.nextCursor ?? undefined);
    expect(calls[1]).toMatchObject({
      body: {
        query: { bool: { filter: [{ term: { sitemapShard: 9 } }] } },
        sort: [{ id: 'asc' }],
        search_after: [id(SITEMAP_PAGE_SIZE - 1)],
      },
    });
  });

  it('ends without a cursor on a short page', async () => {
    const { service } = serviceWith(() => Promise.resolve({ body: { hits: { hits: [] } } }));
    await expect(service.listings(0, undefined)).resolves.toEqual({ items: [], nextCursor: null });
  });

  it('refuses a cursor it did not make', async () => {
    const { service } = serviceWith(() => Promise.resolve({ body: { hits: { hits: [] } } }));
    await expect(service.listings(0, 'bm90LWEtY3Vyc29y')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('answers 503 when OpenSearch fails', async () => {
    const { service } = serviceWith(() => Promise.reject(new Error('down')));
    await expect(service.shards()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
