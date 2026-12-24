/*
 * OpenSearch requests for listing search and the home feed (Step 11), as pure functions so they
 * can be unit-tested without a cluster. The API decides what to ask (validated parameters,
 * category fields); this module knows how the index is laid out.
 */

export type ListingSortName =
  | 'relevance'
  | 'nearest'
  | 'newest'
  | 'price_asc'
  | 'price_desc'
  /** Home feed "recommended": proximity, freshness and listing quality. */
  | 'recommended';

export type PostedWithinWindow = '24h' | '7d' | '30d';

export interface GeoOrigin {
  readonly lat: number;
  readonly lng: number;
}

/** A category field filter, already checked against the category's filterable fields. */
export interface ResolvedAttributeFilter {
  readonly key: string;
  /** Choices, or "true"/"false" for yes/no fields. */
  readonly values?: readonly string[];
  readonly min?: number;
  readonly max?: number;
}

/** A filterable category field to count in the facets. */
export interface FacetAttribute {
  readonly key: string;
  readonly kind: 'choice' | 'range';
}

/**
 * Which listings a search matches: text and filters, without "posted within", sorting, scoring or
 * paging. A saved search stores these (Step 13) and new listings are matched against them.
 */
export interface ListingMatchParams {
  readonly text?: string | undefined;
  /** Leaf or parent category: matches the listing's category and its parent. */
  readonly categoryId?: string | undefined;
  readonly attributes?: readonly ResolvedAttributeFilter[];
  readonly priceMin?: number | undefined;
  readonly priceMax?: number | undefined;
  readonly conditions?: readonly string[];
  readonly verifiedOnly?: boolean;
  readonly origin?: GeoOrigin | undefined;
  readonly radiusKm?: number | undefined;
  readonly excludeSellerId?: string | undefined;
  /**
   * Sellers whose listings are left out (Step 19: users the caller blocked or who blocked the
   * caller). Not stored in saved searches.
   */
  readonly excludeSellerIds?: readonly string[] | undefined;
}

export interface ListingSearchParams extends ListingMatchParams {
  readonly postedWithin?: PostedWithinWindow | undefined;
  readonly sort: ListingSortName;
  readonly size: number;
  /** Sort values of the last hit of the previous page. */
  readonly searchAfter?: readonly (string | number)[] | undefined;
  /** Facets to compute (first page only), or undefined for none. */
  readonly facets?: { readonly attributes: readonly FacetAttribute[] } | undefined;
  /** "Now" for freshness scoring and "posted within" (rounded by the caller for caching). */
  readonly now: Date;
}

/** Fields a result card needs; nothing else is read back from the index. */
export const LISTING_CARD_SOURCE_FIELDS = [
  'id',
  'sellerId',
  'categoryId',
  'title',
  'pricePaise',
  'openToOffers',
  'condition',
  'coverPhoto',
  'photoCount',
  'hasVideo',
  'locality',
  'approxLocation',
  'sellerVerified',
  'publishedAt',
] as const;

/** Above this many matches the total is reported as "at least" (counting more costs time). */
export const TRACK_TOTAL_HITS_UP_TO = 1_000;

const POSTED_WITHIN_MS: Readonly<Record<PostedWithinWindow, number>> = {
  '24h': 24 * 3600_000,
  '7d': 7 * 24 * 3600_000,
  '30d': 30 * 24 * 3600_000,
};
const POSTED_WITHIN_WINDOWS = Object.keys(POSTED_WITHIN_MS) as PostedWithinWindow[];

/** Text fields and weights. Sub-fields: English/Hindi stemming; translit for Hinglish spellings. */
const TEXT_FIELDS = [
  'title^4',
  'title.en^2',
  'title.hi^2',
  'attributeText^2',
  'attributeText.en',
  'attributeText.hi',
  'description',
  'description.en',
  'description.hi',
  'locality',
] as const;
const TRANSLIT_FIELDS = [
  'title.translit^2',
  'attributeText.translit',
  'locality.translit',
] as const;

type Query = Record<string, unknown>;

function geoPoint(origin: GeoOrigin): { lat: number; lon: number } {
  return { lat: origin.lat, lon: origin.lng };
}

/** Matches the text in any language: exact words (with synonyms) or close Hinglish spellings. */
export function textQuery(text: string): Query {
  return {
    bool: {
      should: [
        {
          multi_match: {
            query: text,
            type: 'most_fields',
            fields: [...TEXT_FIELDS],
            minimum_should_match: '2<75%',
          },
        },
        {
          multi_match: {
            query: text,
            type: 'best_fields',
            fields: [...TRANSLIT_FIELDS],
            fuzziness: 'AUTO',
            prefix_length: 1,
            max_expansions: 20,
            minimum_should_match: '2<75%',
          },
        },
        // Typing as you go: "sams" finds "Samsung".
        {
          match_phrase_prefix: {
            title: { query: text, max_expansions: 20 },
          },
        },
      ],
      minimum_should_match: 1,
    },
  };
}

/** Filters that narrow the result set itself (not shown as facets). */
function baseFilters(params: ListingMatchParams): { filter: Query[]; mustNot: Query[] } {
  const filter: Query[] = [];
  const mustNot: Query[] = [];
  if (params.categoryId !== undefined) filter.push({ term: { categoryIds: params.categoryId } });
  if (params.origin !== undefined && params.radiusKm !== undefined) {
    filter.push({
      geo_distance: {
        distance: `${String(params.radiusKm)}km`,
        approxLocation: geoPoint(params.origin),
      },
    });
  }
  if (params.excludeSellerId !== undefined) {
    mustNot.push({ term: { sellerId: params.excludeSellerId } });
  }
  if (params.excludeSellerIds !== undefined && params.excludeSellerIds.length > 0) {
    mustNot.push({ terms: { sellerId: [...params.excludeSellerIds] } });
  }
  return { filter, mustNot };
}

/**
 * Facet-able filters by name, so each facet can be counted without its own filter. "Posted within"
 * only applies to searches (it needs "now"); saved-search matching leaves it out.
 */
function facetFilters(
  params: ListingMatchParams,
  posted: { readonly window: PostedWithinWindow; readonly now: Date } | undefined,
): Map<string, Query> {
  const filters = new Map<string, Query>();
  if (params.priceMin !== undefined || params.priceMax !== undefined) {
    filters.set('price', {
      range: {
        pricePaise: {
          ...(params.priceMin === undefined ? {} : { gte: params.priceMin }),
          ...(params.priceMax === undefined ? {} : { lte: params.priceMax }),
        },
      },
    });
  }
  if (params.conditions !== undefined && params.conditions.length > 0) {
    filters.set('condition', { terms: { condition: [...params.conditions] } });
  }
  if (posted !== undefined) filters.set('postedWithin', postedSince(posted.now, posted.window));
  if (params.verifiedOnly === true) filters.set('verified', { term: { sellerVerified: true } });
  for (const attribute of params.attributes ?? []) {
    filters.set(`attr:${attribute.key}`, attributeFilterQuery(attribute));
  }
  return filters;
}

function postedSince(now: Date, window: PostedWithinWindow): Query {
  return {
    range: {
      publishedAt: { gte: new Date(now.getTime() - POSTED_WITHIN_MS[window]).toISOString() },
    },
  };
}

function attributeFilterQuery(attribute: ResolvedAttributeFilter): Query {
  const inner: Query[] = [{ term: { 'attributes.key': attribute.key } }];
  if (attribute.values !== undefined) {
    inner.push({ terms: { 'attributes.value': [...attribute.values] } });
  }
  if (attribute.min !== undefined || attribute.max !== undefined) {
    inner.push({
      range: {
        'attributes.number': {
          ...(attribute.min === undefined ? {} : { gte: attribute.min }),
          ...(attribute.max === undefined ? {} : { lte: attribute.max }),
        },
      },
    });
  }
  return { nested: { path: 'attributes', query: { bool: { filter: inner } } } };
}

/** Score adjustments: relevance gets a gentle boost for fresh and close listings. */
function scoreFunctions(params: ListingSearchParams): Query[] | undefined {
  const fresh = (scale: string, weight: number): Query => ({
    gauss: {
      publishedAt: {
        origin: params.now.toISOString(),
        scale,
        offset: '1d',
        decay: 0.5,
      },
    },
    weight,
  });
  const near = (scale: string, weight: number): Query[] =>
    params.origin === undefined
      ? []
      : [
          {
            gauss: {
              approxLocation: { origin: geoPoint(params.origin), scale, offset: '2km', decay: 0.5 },
            },
            weight,
          },
        ];
  if (params.sort === 'relevance' && params.text !== undefined) {
    return [{ weight: 1 }, fresh('30d', 0.3), ...near('25km', 0.3)];
  }
  if (params.sort === 'recommended') {
    return [
      fresh('7d', 2),
      ...near('10km', 3),
      { filter: { term: { hasVideo: true } }, weight: 0.5 },
      { filter: { range: { photoCount: { gte: 5 } } }, weight: 0.5 },
      { filter: { term: { sellerVerified: true } }, weight: 0.5 },
      // The seller's Trust Score 0–100 (Step 18; also for "New" sellers): up to +1. Sellers not
      // scored yet count as 0.
      {
        field_value_factor: { field: 'sellerTrustScore', factor: 0.01, missing: 0 },
        weight: 1,
      },
    ];
  }
  return undefined;
}

/** Sort clauses. Every sort ends with `id`, so `search_after` pages never skip or repeat. */
export function sortClauses(sort: ListingSortName, origin: GeoOrigin | undefined): Query[] {
  const newest = { publishedAt: { order: 'desc' } };
  const byId = { id: { order: 'asc' } };
  switch (sort) {
    case 'nearest':
      if (origin === undefined) throw new Error('The nearest sort needs an origin');
      return [
        {
          _geo_distance: {
            approxLocation: geoPoint(origin),
            order: 'asc',
            unit: 'km',
            distance_type: 'arc',
          },
        },
        newest,
        byId,
      ];
    case 'newest':
      return [newest, byId];
    case 'price_asc':
      return [{ pricePaise: { order: 'asc' } }, newest, byId];
    case 'price_desc':
      return [{ pricePaise: { order: 'desc' } }, newest, byId];
    case 'relevance':
    case 'recommended':
      return [{ _score: { order: 'desc' } }, newest, byId];
  }
}

/** Facet aggregations; each is counted under every facet filter except its own. */
function facetAggregations(
  params: ListingSearchParams,
  filters: ReadonlyMap<string, Query>,
): Query {
  const others = (name: string): Query[] =>
    [...filters].filter(([key]) => key !== name).map(([, query]) => query);
  const except = (name: string): Query => ({ bool: { filter: others(name) } });
  const aggs: Query = {
    categories: {
      filter: except('category'),
      aggs: { values: { terms: { field: 'categoryIds', size: 100 } } },
    },
    conditions: {
      filter: except('condition'),
      aggs: { values: { terms: { field: 'condition', size: 20 } } },
    },
    price: {
      filter: except('price'),
      aggs: { stats: { stats: { field: 'pricePaise' } } },
    },
    postedWithin: {
      filter: except('postedWithin'),
      aggs: {
        values: {
          filters: {
            filters: Object.fromEntries(
              POSTED_WITHIN_WINDOWS.map((window) => [window, postedSince(params.now, window)]),
            ),
          },
        },
      },
    },
    verified: {
      filter: { bool: { filter: [...others('verified'), { term: { sellerVerified: true } }] } },
    },
  };
  for (const attribute of params.facets?.attributes ?? []) {
    const name = `attr:${attribute.key}`;
    aggs[`attr_${attribute.key}`] = {
      filter: except(name),
      aggs: {
        nested: {
          nested: { path: 'attributes' },
          aggs: {
            key: {
              filter: { term: { 'attributes.key': attribute.key } },
              aggs:
                attribute.kind === 'choice'
                  ? { values: { terms: { field: 'attributes.value', size: 50 } } }
                  : { stats: { stats: { field: 'attributes.number' } } },
            },
          },
        },
      },
    };
  }
  return aggs;
}

/** The bool clause of a query: the text (scored) plus filters (not scored). */
function boolClause(text: string | undefined, filter: Query[], mustNot: Query[]): Query {
  return {
    ...(text === undefined ? {} : { must: [textQuery(text)] }),
    filter,
    ...(mustNot.length > 0 ? { must_not: mustNot } : {}),
  };
}

/**
 * The query that decides whether a listing matches a search: text and every filter (category,
 * distance, price, condition, verified seller, category fields), exactly as a search applies them,
 * but without scoring, sorting, facets or "posted within". Saved searches are indexed with it as
 * percolator queries (Step 13), so a newly published listing finds the searches it matches.
 */
export function buildListingMatchQuery(params: ListingMatchParams): Query {
  const { filter, mustNot } = baseFilters(params);
  filter.push(...facetFilters(params, undefined).values());
  return { bool: boolClause(params.text, filter, mustNot) };
}

/** The `search` request body. */
export function buildListingSearchBody(params: ListingSearchParams): Query {
  const { filter, mustNot } = baseFilters(params);
  const filters = facetFilters(
    params,
    params.postedWithin === undefined
      ? undefined
      : { window: params.postedWithin, now: params.now },
  );
  const withFacets = params.facets !== undefined;
  // Without facets every filter narrows the query (cheaper, cacheable filter context). With facets
  // the facet filters go to `post_filter`, so each facet can count the other values too.
  if (!withFacets) filter.push(...filters.values());

  const bool = boolClause(params.text, filter, mustNot);
  const functions = scoreFunctions(params);
  const query: Query =
    functions === undefined
      ? { bool }
      : {
          function_score: {
            query: { bool },
            functions,
            score_mode: 'sum',
            boost_mode: params.text === undefined ? 'replace' : 'multiply',
          },
        };

  return {
    query,
    ...(withFacets && filters.size > 0
      ? { post_filter: { bool: { filter: [...filters.values()] } } }
      : {}),
    ...(withFacets ? { aggs: facetAggregations(params, filters) } : {}),
    sort: sortClauses(params.sort, params.origin),
    ...(params.searchAfter === undefined ? {} : { search_after: [...params.searchAfter] }),
    size: params.size,
    _source: { includes: [...LISTING_CARD_SOURCE_FIELDS] },
    track_total_hits: withFacets ? TRACK_TOTAL_HITS_UP_TO : false,
  };
}

/** A listing as read back for a result card. */
export interface ListingCardSource {
  readonly id: string;
  readonly sellerId: string;
  readonly categoryId: string;
  readonly title: string;
  readonly pricePaise: number;
  readonly openToOffers: boolean;
  readonly condition: string;
  readonly coverPhoto: {
    readonly url: string;
    readonly width: number;
    readonly height: number;
  } | null;
  readonly photoCount: number;
  readonly hasVideo: boolean;
  readonly locality: string | null;
  readonly approxLocation: { readonly lat: number; readonly lon: number };
  readonly sellerVerified: boolean;
  readonly publishedAt: string;
}

export interface ListingSearchHit {
  readonly source: ListingCardSource;
  /** Sort values, for the next page's `search_after`. */
  readonly sort: readonly (string | number)[];
}

export interface CountedValue {
  readonly value: string;
  readonly count: number;
}

export interface ParsedFacets {
  readonly categories: readonly CountedValue[];
  readonly conditions: readonly CountedValue[];
  readonly postedWithin: readonly CountedValue[];
  readonly price: { readonly min: number; readonly max: number } | null;
  readonly verifiedCount: number;
  readonly attributes: readonly (
    | { readonly kind: 'choice'; readonly key: string; readonly values: readonly CountedValue[] }
    | {
        readonly kind: 'range';
        readonly key: string;
        readonly min: number | null;
        readonly max: number | null;
      }
  )[];
}

export interface ParsedListingSearch {
  readonly hits: readonly ListingSearchHit[];
  /** Null when totals were not tracked (later pages, feed sections). */
  readonly total: { readonly value: number; readonly exact: boolean } | null;
  readonly facets: ParsedFacets | null;
}

type Json = Record<string, unknown>;

function record(value: unknown): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Json)
    : {};
}

function buckets(value: unknown): CountedValue[] {
  const list = record(value)['buckets'];
  if (!Array.isArray(list)) return [];
  return list.flatMap((bucket) => {
    const entry = record(bucket);
    const key = entry['key_as_string'] ?? entry['key'];
    const count = entry['doc_count'];
    return (typeof key === 'string' || typeof key === 'number') && typeof count === 'number'
      ? [{ value: String(key), count }]
      : [];
  });
}

function stats(value: unknown): { min: number | null; max: number | null } {
  const entry = record(value);
  const min = entry['min'];
  const max = entry['max'];
  return {
    min: typeof min === 'number' && Number.isFinite(min) ? min : null,
    max: typeof max === 'number' && Number.isFinite(max) ? max : null,
  };
}

/** Reads a search response built by `buildListingSearchBody`. */
export function parseListingSearchResponse(
  body: unknown,
  facetAttributes: readonly FacetAttribute[] | undefined,
): ParsedListingSearch {
  const hitsRoot = record(record(body)['hits']);
  const rawHits = Array.isArray(hitsRoot['hits']) ? hitsRoot['hits'] : [];
  const hits = rawHits.flatMap((raw): ListingSearchHit[] => {
    const hit = record(raw);
    const source = hit['_source'];
    const sort = hit['sort'];
    if (typeof source !== 'object' || source === null || !Array.isArray(sort)) return [];
    return [
      {
        source: source as ListingCardSource,
        sort: sort.filter(
          (value): value is string | number =>
            typeof value === 'string' || typeof value === 'number',
        ),
      },
    ];
  });

  const rawTotal = record(hitsRoot['total']);
  const total =
    typeof rawTotal['value'] === 'number'
      ? { value: rawTotal['value'], exact: rawTotal['relation'] === 'eq' }
      : null;

  if (facetAttributes === undefined) return { hits, total, facets: null };
  const aggs = record(record(body)['aggregations']);
  const price = stats(record(record(aggs['price'])['stats']));
  const facets: ParsedFacets = {
    categories: buckets(record(aggs['categories'])['values']),
    conditions: buckets(record(aggs['conditions'])['values']),
    postedWithin: Object.entries(record(record(record(aggs['postedWithin'])['values'])['buckets']))
      .map(([value, bucket]) => ({ value, count: Number(record(bucket)['doc_count'] ?? 0) }))
      .filter((entry) => POSTED_WITHIN_WINDOWS.includes(entry.value as PostedWithinWindow)),
    price:
      price.min === null || price.max === null
        ? null
        : { min: Math.round(price.min), max: Math.round(price.max) },
    verifiedCount: Number(record(aggs['verified'])['doc_count'] ?? 0),
    attributes: facetAttributes.map((attribute) => {
      const inner = record(record(record(aggs[`attr_${attribute.key}`])['nested'])['key']);
      return attribute.kind === 'choice'
        ? { kind: 'choice' as const, key: attribute.key, values: buckets(inner['values']) }
        : { kind: 'range' as const, key: attribute.key, ...stats(inner['stats']) };
    }),
  };
  return { hits, total, facets };
}
