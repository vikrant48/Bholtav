import { z } from 'zod';
import { attributeKeySchema, attributeOptionValueSchema, categoryRefSchema } from './categories.js';
import { itemConditionSchema } from './enums.js';
import { coordinatesQuerySchema, coordinatesSchema } from './geo.js';
import { ValidationMessage } from './messages.js';
import { MAX_PRICE_PAISE } from './money.js';
import { cursorSchema } from './pagination.js';

/*
 * Search and home feed (brief §2 buy flow, Step 11).
 *
 * Query strings are shareable (and become the website's search URLs in Step 12), so filters are
 * plain parameters:
 *
 *   ?q=samsung&category=mobiles&condition=new,like_new&priceMin=500000&priceMax=2000000
 *   &lat=28.61&lng=77.20&radiusKm=10&postedWithin=7d&verified=true&sort=nearest
 *   &attr.brand=samsung,apple&attr.ramGb.min=4&attr.ramGb.max=12&attr.dualSim=true
 *
 * Category fields are `attr.<key>` (choices or yes/no, comma-separated) and `attr.<key>.min` /
 * `attr.<key>.max` (numbers and years). They need a category; the API checks them against the
 * category's filterable fields. Prices are in paise, like everywhere else.
 */

/** Sorts from the brief (§2 buy flow). Default: relevance with a text query, otherwise newest. */
export const SEARCH_SORTS = ['relevance', 'nearest', 'newest', 'price_asc', 'price_desc'] as const;
export type SearchSort = (typeof SEARCH_SORTS)[number];

/** "Posted within" filter. */
export const POSTED_WITHIN = ['24h', '7d', '30d'] as const;
export type PostedWithin = (typeof POSTED_WITHIN)[number];

export const MAX_SEARCH_TEXT_LENGTH = 100;
export const MIN_SEARCH_RADIUS_KM = 1;
export const MAX_SEARCH_RADIUS_KM = 500;
export const DEFAULT_SEARCH_PAGE_SIZE = 20;
export const MAX_SEARCH_PAGE_SIZE = 50;
export const MAX_ATTRIBUTE_FILTERS = 10;
export const MAX_ATTRIBUTE_FILTER_VALUES = 20;
/** Prefix of category field filters in the query string (`attr.brand=samsung`). */
export const ATTRIBUTE_FILTER_PREFIX = 'attr.';

export const DEFAULT_HOME_FEED_SECTION_SIZE = 10;
export const MAX_HOME_FEED_SECTION_SIZE = 20;
/** Home feed sections, in display order. */
export const HOME_FEED_SECTIONS = ['near_you', 'recommended', 'new'] as const;
export type HomeFeedSectionId = (typeof HOME_FEED_SECTIONS)[number];

/** Error codes of the search endpoints (besides validation errors). */
export const SearchErrorCode = {
  /** Search is temporarily unavailable (503); the client may retry. */
  Unavailable: 'search.unavailable',
} as const;
export type SearchErrorCode = (typeof SearchErrorCode)[keyof typeof SearchErrorCode];

/** A category field filter: choices / yes-no (`values`) or a number range (`min`, `max`). */
export interface AttributeFilter {
  readonly key: string;
  readonly values?: readonly string[];
  readonly min?: number;
  readonly max?: number;
}

const DECIMAL = /^-?\d+(?:\.\d+)?$/;
const DIGITS = /^\d{1,15}$/;
const MAX_PARAM_LENGTH = 1_000;
const ATTRIBUTE_PARAM = /^attr\.([^.]+)(?:\.(min|max))?$/;

/** A query parameter given once or repeated (`a=1&a=2`); repeated values are joined by commas. */
const paramText = z
  .union([z.string(), z.array(z.string())], { error: ValidationMessage.Invalid })
  .transform((value) => (Array.isArray(value) ? value.join(',') : value))
  .pipe(z.string().max(MAX_PARAM_LENGTH, { error: ValidationMessage.Invalid }));

/** Comma-separated list: blanks dropped, duplicates removed. */
function listParam<T extends z.ZodType<string, string>>(item: T, max: number) {
  return paramText
    .transform((text) => [
      ...new Set(
        text
          .split(',')
          .map((part) => part.trim())
          .filter((part) => part.length > 0),
      ),
    ])
    .pipe(z.array(item).max(max, { error: ValidationMessage.Invalid }));
}

const pricePaiseParam = z
  .string({ error: ValidationMessage.PriceInvalid })
  .regex(DIGITS, { error: ValidationMessage.PriceInvalid })
  .transform(Number)
  .pipe(z.number().int().max(MAX_PRICE_PAISE, { error: ValidationMessage.PriceTooHigh }));

const radiusParam = z
  .string({ error: ValidationMessage.SearchRadiusInvalid })
  .max(16, { error: ValidationMessage.SearchRadiusInvalid, abort: true })
  .regex(DECIMAL, { error: ValidationMessage.SearchRadiusInvalid })
  .transform(Number)
  .pipe(
    z
      .number()
      .min(MIN_SEARCH_RADIUS_KM, { error: ValidationMessage.SearchRadiusInvalid })
      .max(MAX_SEARCH_RADIUS_KM, { error: ValidationMessage.SearchRadiusInvalid }),
  );

function limitParam(max: number, fallback: number) {
  return z
    .string({ error: ValidationMessage.PageLimitInvalid })
    .max(10, { error: ValidationMessage.PageLimitInvalid, abort: true })
    .regex(/^\d+$/, { error: ValidationMessage.PageLimitInvalid })
    .transform(Number)
    .pipe(
      z
        .number()
        .int()
        .min(1, { error: ValidationMessage.PageLimitOutOfRange })
        .max(max, { error: ValidationMessage.PageLimitOutOfRange }),
    )
    .default(fallback);
}

const searchTextParam = paramText
  .transform((text) => text.trim().replace(/\s+/g, ' '))
  .pipe(z.string().max(MAX_SEARCH_TEXT_LENGTH, { error: ValidationMessage.SearchTextTooLong }))
  .transform((text) => (text.length === 0 ? undefined : text));

const attributeFilterValue = z.union(
  [z.literal('true'), z.literal('false'), attributeOptionValueSchema],
  {
    error: ValidationMessage.SearchAttributeFilterInvalid,
  },
);

const attributeFilterNumber = z.string().max(32).regex(DECIMAL).transform(Number).pipe(z.number());

/** Reads `attr.*` parameters. Issues are reported at the parameter name. */
function attributeFilters(
  raw: Readonly<Record<string, unknown>>,
  ctx: z.RefinementCtx,
): AttributeFilter[] {
  const byKey = new Map<string, { values?: string[]; min?: number; max?: number }>();
  for (const [param, value] of Object.entries(raw)) {
    if (!param.startsWith(ATTRIBUTE_FILTER_PREFIX)) continue;
    const match = ATTRIBUTE_PARAM.exec(param);
    const key = match?.[1];
    const bound = match?.[2];
    if (key === undefined || !attributeKeySchema.safeParse(key).success) {
      ctx.addIssue({
        code: 'custom',
        message: ValidationMessage.SearchAttributeFilterInvalid,
        path: [param],
      });
      continue;
    }
    const entry = byKey.get(key) ?? {};
    byKey.set(key, entry);
    if (bound === undefined) {
      const values = listParam(attributeFilterValue, MAX_ATTRIBUTE_FILTER_VALUES).safeParse(value);
      if (!values.success || values.data.length === 0) {
        ctx.addIssue({
          code: 'custom',
          message: ValidationMessage.SearchAttributeFilterInvalid,
          path: [param],
        });
      } else {
        entry.values = values.data;
      }
    } else {
      const number = paramText.pipe(attributeFilterNumber).safeParse(value);
      if (!number.success) {
        ctx.addIssue({
          code: 'custom',
          message: ValidationMessage.SearchAttributeFilterInvalid,
          path: [param],
        });
      } else if (bound === 'min') {
        entry.min = number.data;
      } else {
        entry.max = number.data;
      }
    }
  }
  if (byKey.size > MAX_ATTRIBUTE_FILTERS) {
    ctx.addIssue({
      code: 'custom',
      message: ValidationMessage.SearchAttributeFilterInvalid,
      path: [ATTRIBUTE_FILTER_PREFIX],
    });
  }
  const filters: AttributeFilter[] = [];
  for (const [key, entry] of [...byKey].sort(([a], [b]) => a.localeCompare(b))) {
    if (entry.min !== undefined && entry.max !== undefined && entry.min > entry.max) {
      ctx.addIssue({
        code: 'custom',
        message: ValidationMessage.SearchAttributeFilterInvalid,
        path: [`${ATTRIBUTE_FILTER_PREFIX}${key}.min`],
      });
    }
    if (entry.values !== undefined && (entry.min !== undefined || entry.max !== undefined)) {
      ctx.addIssue({
        code: 'custom',
        message: ValidationMessage.SearchAttributeFilterInvalid,
        path: [`${ATTRIBUTE_FILTER_PREFIX}${key}`],
      });
    }
    filters.push({ key, ...entry });
  }
  return filters;
}

/**
 * GET /v1/search/listings. Unknown parameters other than `attr.*` are ignored (e.g. tracking
 * parameters on a shared link). In JSON Schema, `input` mode describes the query strings.
 */
export const listingSearchQuerySchema = z
  .looseObject(
    {
      q: searchTextParam.optional(),
      category: categoryRefSchema.optional(),
      condition: listParam(itemConditionSchema, 10).optional(),
      priceMin: pricePaiseParam.optional(),
      priceMax: pricePaiseParam.optional(),
      lat: coordinatesQuerySchema.shape.lat.optional(),
      lng: coordinatesQuerySchema.shape.lng.optional(),
      radiusKm: radiusParam.optional(),
      postedWithin: z.enum(POSTED_WITHIN, { error: ValidationMessage.EnumInvalid }).optional(),
      verified: z
        .enum(['true', 'false'], { error: ValidationMessage.EnumInvalid })
        .transform((value) => value === 'true')
        .optional(),
      sort: z.enum(SEARCH_SORTS, { error: ValidationMessage.EnumInvalid }).optional(),
      cursor: cursorSchema.optional(),
      limit: limitParam(MAX_SEARCH_PAGE_SIZE, DEFAULT_SEARCH_PAGE_SIZE),
    },
    { error: ValidationMessage.Invalid },
  )
  .transform((raw, ctx) => {
    const attributes = attributeFilters(raw, ctx);
    const hasLocation = raw.lat !== undefined && raw.lng !== undefined;
    if ((raw.lat === undefined) !== (raw.lng === undefined)) {
      ctx.addIssue({
        code: 'custom',
        message: ValidationMessage.Invalid,
        path: [raw.lat === undefined ? 'lat' : 'lng'],
      });
    }
    if (raw.radiusKm !== undefined && !hasLocation) {
      ctx.addIssue({
        code: 'custom',
        message: ValidationMessage.SearchLocationRequired,
        path: ['radiusKm'],
      });
    }
    if (raw.sort === 'nearest' && !hasLocation) {
      ctx.addIssue({
        code: 'custom',
        message: ValidationMessage.SearchLocationRequired,
        path: ['sort'],
      });
    }
    if (raw.priceMin !== undefined && raw.priceMax !== undefined && raw.priceMin > raw.priceMax) {
      ctx.addIssue({
        code: 'custom',
        message: ValidationMessage.SearchPriceRangeInvalid,
        path: ['priceMin'],
      });
    }
    if (attributes.length > 0 && raw.category === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: ValidationMessage.SearchCategoryRequired,
        path: ['category'],
      });
    }
    return {
      q: raw.q,
      category: raw.category,
      conditions: raw.condition ?? [],
      priceMin: raw.priceMin,
      priceMax: raw.priceMax,
      location: hasLocation ? { lat: raw.lat ?? 0, lng: raw.lng ?? 0 } : undefined,
      radiusKm: raw.radiusKm,
      postedWithin: raw.postedWithin,
      verifiedOnly: raw.verified ?? false,
      sort: raw.sort ?? (raw.q === undefined ? 'newest' : 'relevance'),
      attributes,
      cursor: raw.cursor,
      limit: raw.limit,
    } satisfies ListingSearchQueryShape;
  });

interface ListingSearchQueryShape {
  readonly q: string | undefined;
  readonly category: string | undefined;
  readonly conditions: readonly z.output<typeof itemConditionSchema>[];
  readonly priceMin: number | undefined;
  readonly priceMax: number | undefined;
  readonly location: { readonly lat: number; readonly lng: number } | undefined;
  readonly radiusKm: number | undefined;
  readonly postedWithin: PostedWithin | undefined;
  readonly verifiedOnly: boolean;
  readonly sort: SearchSort;
  readonly attributes: readonly AttributeFilter[];
  readonly cursor: string | undefined;
  readonly limit: number;
}
export type ListingSearchQuery = z.output<typeof listingSearchQuerySchema>;

/** The search as query parameters (for links and the API client); the inverse of the schema. */
export function toListingSearchParams(
  query: Partial<Omit<ListingSearchQuery, 'limit'>> & { readonly limit?: number },
): Record<string, string> {
  const params: Record<string, string> = {};
  if (query.q !== undefined) params['q'] = query.q;
  if (query.category !== undefined) params['category'] = query.category;
  if (query.conditions !== undefined && query.conditions.length > 0) {
    params['condition'] = query.conditions.join(',');
  }
  if (query.priceMin !== undefined) params['priceMin'] = String(query.priceMin);
  if (query.priceMax !== undefined) params['priceMax'] = String(query.priceMax);
  if (query.location !== undefined) {
    params['lat'] = String(query.location.lat);
    params['lng'] = String(query.location.lng);
  }
  if (query.radiusKm !== undefined) params['radiusKm'] = String(query.radiusKm);
  if (query.postedWithin !== undefined) params['postedWithin'] = query.postedWithin;
  if (query.verifiedOnly === true) params['verified'] = 'true';
  if (query.sort !== undefined) params['sort'] = query.sort;
  for (const filter of query.attributes ?? []) {
    const name = `${ATTRIBUTE_FILTER_PREFIX}${filter.key}`;
    if (filter.values !== undefined) params[name] = filter.values.join(',');
    if (filter.min !== undefined) params[`${name}.min`] = String(filter.min);
    if (filter.max !== undefined) params[`${name}.max`] = String(filter.max);
  }
  if (query.cursor !== undefined) params['cursor'] = query.cursor;
  if (query.limit !== undefined) params['limit'] = String(query.limit);
  return params;
}

const timestampSchema = z.iso.datetime({ offset: true });

/** One listing in search results and the home feed. Public fields only. */
export const listingCardSchema = z
  .object({
    id: z.uuid(),
    categoryId: z.uuid(),
    title: z.string(),
    pricePaise: z.number().int(),
    openToOffers: z.boolean(),
    condition: itemConditionSchema,
    coverPhoto: z
      .object({ url: z.url(), width: z.number().int(), height: z.number().int() })
      .nullable(),
    photoCount: z.number().int().nonnegative(),
    hasVideo: z.boolean(),
    locality: z.string().nullable(),
    /** The listing's approximate location (~1 km grid). */
    approxLocation: coordinatesSchema,
    /** From the position in the request to the approximate location, in km (0.1 km). */
    distanceKm: z.number().nonnegative().nullable(),
    sellerVerified: z.boolean(),
    publishedAt: timestampSchema,
  })
  .meta({ id: 'ListingCard' });
export type ListingCard = z.output<typeof listingCardSchema>;

const countSchema = z.number().int().nonnegative();

/** Counts for the filter panel, computed over the results without that filter's own value. */
export const listingSearchFacetsSchema = z
  .object({
    /** Sub-categories of the chosen category (or top-level categories when none is chosen). */
    categories: z.array(z.object({ id: z.uuid(), count: countSchema })),
    conditions: z.array(z.object({ value: itemConditionSchema, count: countSchema })),
    postedWithin: z.array(z.object({ value: z.enum(POSTED_WITHIN), count: countSchema })),
    /** Lowest and highest price in the results (paise), or null when there are none. */
    price: z.object({ min: z.number().int(), max: z.number().int() }).nullable(),
    verified: z.object({ count: countSchema }),
    /** The chosen category's filterable fields (empty without a category). */
    attributes: z.array(
      z.discriminatedUnion('kind', [
        z.object({
          kind: z.literal('choice'),
          key: z.string(),
          values: z.array(z.object({ value: z.string(), count: countSchema })),
        }),
        z.object({
          kind: z.literal('range'),
          key: z.string(),
          min: z.number().nullable(),
          max: z.number().nullable(),
        }),
      ]),
    ),
  })
  .meta({ id: 'ListingSearchFacets' });
export type ListingSearchFacets = z.output<typeof listingSearchFacetsSchema>;

export const listingSearchResultSchema = z
  .object({
    items: z.array(listingCardSchema),
    nextCursor: cursorSchema.nullable(),
    /** Number of matches; `exact` is false when there are more than can be counted cheaply. */
    total: z.object({ value: countSchema, exact: z.boolean() }),
    /** The sort that was applied. */
    sort: z.enum(SEARCH_SORTS),
    /** Filter counts: on the first page only (null on later pages). */
    facets: listingSearchFacetsSchema.nullable(),
  })
  .meta({ id: 'ListingSearchResult' });
export type ListingSearchResult = z.output<typeof listingSearchResultSchema>;

/** GET /v1/feed/home: the buyer's position (both or neither) and the size of each section. */
export const homeFeedQuerySchema = z
  .object(
    {
      lat: coordinatesQuerySchema.shape.lat.optional(),
      lng: coordinatesQuerySchema.shape.lng.optional(),
      limit: limitParam(MAX_HOME_FEED_SECTION_SIZE, DEFAULT_HOME_FEED_SECTION_SIZE),
    },
    { error: ValidationMessage.Invalid },
  )
  .refine((value) => (value.lat === undefined) === (value.lng === undefined), {
    error: ValidationMessage.Invalid,
    path: ['lng'],
  });
export type HomeFeedQuery = z.output<typeof homeFeedQuerySchema>;

export const homeFeedSchema = z
  .object({
    /**
     * The position the feed was built for (rounded to ~1 km): from the query, else the signed-in
     * user's default location, else null (then "near you" is left out).
     */
    location: z
      .object({ lat: z.number(), lng: z.number(), source: z.enum(['query', 'profile']) })
      .nullable(),
    sections: z.array(
      z.object({ id: z.enum(HOME_FEED_SECTIONS), items: z.array(listingCardSchema) }),
    ),
  })
  .meta({ id: 'HomeFeed' });
export type HomeFeed = z.output<typeof homeFeedSchema>;
