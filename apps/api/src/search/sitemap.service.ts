import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { listingsAlias, type SearchClient } from '@bholtav/search';
import {
  createCursorCodec,
  SearchErrorCode,
  SITEMAP_PAGE_SIZE,
  SITEMAP_SHARD_COUNT,
  type SitemapListingsPage,
  type SitemapShards,
  ValidationMessage,
} from '@bholtav/validation';
import { z } from 'zod';
import { createValidationException } from '../common/validation-exception.js';
import { ENV, type Env } from '../config/env.js';
import { SEARCH_CLIENT } from './search-client.provider.js';

/** Last listing ID of a page, for `search_after`. Not secret, checked on decode. */
const cursorCodec = createCursorCodec(z.object({ id: z.uuid() }));

const shardsResponseSchema = z.object({
  aggregations: z.object({
    shards: z.object({
      buckets: z.array(
        z.object({
          key: z.number(),
          doc_count: z.number(),
          lastModified: z.object({ value: z.number().nullable() }),
        }),
      ),
    }),
  }),
});

const pageResponseSchema = z.object({
  hits: z.object({
    hits: z.array(
      z.object({
        _source: z.object({
          id: z.string(),
          title: z.string(),
          updatedAt: z.string(),
          coverPhoto: z.object({ url: z.string() }).nullable().optional(),
        }),
      }),
    ),
  }),
});

/**
 * Listing data for the website's split sitemaps (Step 12), read from the search index: it holds
 * exactly the listings that are public and indexable (active, active seller), so the sitemaps
 * and search always agree and PostgreSQL is not scanned. Shards keep each sitemap file under the
 * 50,000-URL limit.
 */
@Injectable()
export class SitemapService {
  private readonly logger = new Logger(SitemapService.name);

  constructor(
    @Inject(SEARCH_CLIENT) private readonly client: SearchClient,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private get index(): string {
    return listingsAlias(this.env.OPENSEARCH_INDEX_PREFIX);
  }

  /** The shards that have listings, with their size and latest change. */
  async shards(): Promise<SitemapShards> {
    // Typed loosely, like the search package's bodies: the client's aggregation types lag behind.
    const request: Record<string, unknown> = {
      size: 0,
      track_total_hits: false,
      aggs: {
        shards: {
          terms: { field: 'sitemapShard', size: SITEMAP_SHARD_COUNT },
          aggs: { lastModified: { max: { field: 'updatedAt' } } },
        },
      },
    };
    const body = await this.request(() => this.client.search({ index: this.index, body: request }));
    const parsed = shardsResponseSchema.parse(body);
    return {
      shards: parsed.aggregations.shards.buckets
        .toSorted((a, b) => a.key - b.key)
        .map((bucket) => ({
          shard: bucket.key,
          count: bucket.doc_count,
          lastModified:
            bucket.lastModified.value === null
              ? null
              : new Date(bucket.lastModified.value).toISOString(),
        })),
    };
  }

  /** One page of a shard's listings, in ID order. */
  async listings(shard: number, cursor: string | undefined): Promise<SitemapListingsPage> {
    let after: string | undefined;
    if (cursor !== undefined) {
      const decoded = cursorCodec.decode(cursor);
      if (decoded === null) {
        throw createValidationException([
          { path: ['cursor'], message: ValidationMessage.CursorInvalid },
        ]);
      }
      after = decoded.id;
    }
    const body = await this.request(() =>
      this.client.search({
        index: this.index,
        body: {
          size: SITEMAP_PAGE_SIZE,
          track_total_hits: false,
          query: { bool: { filter: [{ term: { sitemapShard: shard } }] } },
          sort: [{ id: 'asc' }],
          _source: ['id', 'title', 'updatedAt', 'coverPhoto.url'],
          ...(after === undefined ? {} : { search_after: [after] }),
        },
      }),
    );
    const hits = pageResponseSchema.parse(body).hits.hits;
    const items = hits.map(({ _source: source }) => ({
      id: source.id,
      title: source.title,
      updatedAt: source.updatedAt,
      imageUrl: source.coverPhoto?.url ?? null,
    }));
    const last = items.at(-1);
    return {
      items,
      nextCursor:
        items.length === SITEMAP_PAGE_SIZE && last !== undefined
          ? cursorCodec.encode({ id: last.id })
          : null,
    };
  }

  /** Runs an OpenSearch request; any failure is a 503 the client can retry. */
  private async request<T extends { body: unknown }>(call: () => Promise<T>): Promise<T['body']> {
    try {
      return (await call()).body;
    } catch (error) {
      this.logger.error(`OpenSearch request failed: ${(error as Error).message}`);
      throw new ServiceUnavailableException(SearchErrorCode.Unavailable);
    }
  }
}
