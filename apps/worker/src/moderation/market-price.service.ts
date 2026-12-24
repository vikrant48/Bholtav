import { Inject, Injectable, Logger } from '@nestjs/common';
import { listingsAlias, type SearchClient } from '@bholtav/search';
import { z } from 'zod';
import { ENV, type Env } from '../config/env.js';
import { SEARCH_CLIENT } from '../search/search-client.provider.js';

/** The median asking price of comparable active listings (null: unknown or skipped). */
export interface MarketPrice {
  readonly medianPaise: number | null;
  readonly samples: number;
}

/** What makes listings comparable: the same category, and the same brand / model when present. */
export interface MarketPriceQuery {
  readonly listingId: string;
  readonly categoryId: string;
  readonly details: Readonly<Record<string, unknown>>;
  /** Comparables needed before a narrower (brand + model) median is used. */
  readonly minSamples: number;
}

export const UNKNOWN_MARKET_PRICE: MarketPrice = Object.freeze({ medianPaise: null, samples: 0 });

/** Category detail keys that narrow the comparison when the listing has them. */
const BRAND_KEY = 'brand';
const MODEL_KEY = 'model';
const MAX_DETAIL_LENGTH = 100;

const percentilesResponseSchema = z.object({
  hits: z.object({ total: z.union([z.number(), z.object({ value: z.number() })]) }),
  aggregations: z.object({
    price: z.object({ values: z.record(z.string(), z.number().nullable()) }),
  }),
});

type Query = Record<string, unknown>;

function detailText(details: Readonly<Record<string, unknown>>, key: string): string | null {
  const value = details[key];
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' || trimmed.length > MAX_DETAIL_LENGTH ? null : trimmed;
}

/**
 * "Price far below market" (Step 19): the median asking price of comparable ACTIVE listings from
 * the search index (only active listings of active sellers are in it), with an OpenSearch
 * percentiles aggregation. Comparable = same category, plus the same brand (a filterable choice)
 * and model (free text, all words must match) when the listing has them; when brand + model has
 * too few samples, brand alone is used. The listing itself is excluded.
 *
 * Never throws: when OpenSearch is unavailable the check is skipped (unknown median).
 */
@Injectable()
export class MarketPriceService {
  private readonly logger = new Logger('MarketPrice');

  constructor(
    @Inject(SEARCH_CLIENT) private readonly client: SearchClient,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async median(query: MarketPriceQuery): Promise<MarketPrice> {
    const brand = detailText(query.details, BRAND_KEY);
    const model = detailText(query.details, MODEL_KEY);
    const base: Query[] = [
      { term: { status: 'active' } },
      { term: { categoryId: query.categoryId } },
    ];
    const brandFilter: Query[] =
      brand === null
        ? []
        : [
            {
              nested: {
                path: 'attributes',
                query: {
                  bool: {
                    filter: [
                      { term: { 'attributes.key': BRAND_KEY } },
                      { term: { 'attributes.value': brand } },
                    ],
                  },
                },
              },
            },
          ];
    const modelFilter: Query[] =
      model === null ? [] : [{ match: { attributeText: { query: model, operator: 'and' } } }];

    try {
      if (model !== null) {
        const narrow = await this.percentile(query.listingId, [
          ...base,
          ...brandFilter,
          ...modelFilter,
        ]);
        if (narrow.samples >= query.minSamples || brand === null) return narrow;
      }
      return await this.percentile(query.listingId, [...base, ...brandFilter]);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Market price of listing ${query.listingId} skipped: ${detail}`);
      return UNKNOWN_MARKET_PRICE;
    }
  }

  private async percentile(listingId: string, filter: readonly Query[]): Promise<MarketPrice> {
    // Typed loosely, like the search package's bodies: the client's aggregation types lag behind.
    const body: Record<string, unknown> = {
      size: 0,
      track_total_hits: true,
      query: { bool: { filter, must_not: [{ term: { id: listingId } }] } },
      aggs: { price: { percentiles: { field: 'pricePaise', percents: [50] } } },
    };
    const response = await this.client.search({
      index: listingsAlias(this.env.OPENSEARCH_INDEX_PREFIX),
      body,
    });
    const parsed = percentilesResponseSchema.parse(response.body);
    const total = parsed.hits.total;
    const samples = typeof total === 'number' ? total : total.value;
    const values = Object.values(parsed.aggregations.price.values);
    const median = values[0] ?? null;
    return {
      medianPaise: samples === 0 || median === null ? null : Math.round(median),
      samples,
    };
  }
}
