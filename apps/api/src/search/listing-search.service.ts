import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import {
  buildListingSearchBody,
  type FacetAttribute,
  type GeoOrigin,
  type ListingCardSource,
  type ListingSearchParams,
  type ListingSortName,
  listingsAlias,
  parseListingSearchResponse,
  type ParsedFacets,
  type ResolvedAttributeFilter,
  type SearchClient,
} from '@bholtav/search';
import {
  type AttributeDefinition,
  ATTRIBUTE_FILTER_PREFIX,
  createCursorCodec,
  type HomeFeed,
  type HomeFeedQuery,
  HOME_FEED_SECTIONS,
  type HomeFeedSectionId,
  type ListingCard,
  listingCardSchema,
  type ListingSearchFacets,
  type ListingSearchQuery,
  type ListingSearchResult,
  listingSearchResultSchema,
  SEARCH_SORTS,
  SearchErrorCode,
  ValidationMessage,
} from '@bholtav/validation';
import { z } from 'zod';
import { CategoriesService } from '../categories/categories.service.js';
import { createValidationException } from '../common/validation-exception.js';
import { ENV, type Env } from '../config/env.js';
import { distanceKm } from '../listings/listings.view.js';
import { BlocksService } from '../moderation/blocks.service.js';
import { SEARCH_CLIENT } from './search-client.provider.js';
import { SearchCache } from './search.cache.js';
import { SearchRepository } from './search.repository.js';
import { FEED } from './search.constants.js';

/** Position of the last result of a page, for `search_after`. Not secret, checked on decode. */
const cursorCodec = createCursorCodec(
  z.object({
    s: z.enum(SEARCH_SORTS),
    v: z
      .array(z.union([z.string().max(64), z.number()]))
      .min(2)
      .max(3),
  }),
);

/**
 * A cached home feed: the sections for one position, with each listing's seller (public, as on
 * the listing page) so the caller's own listings can be removed per request.
 */
const cachedFeedSchema = z.object({
  sections: z.array(
    z.object({
      id: z.enum(HOME_FEED_SECTIONS),
      items: z.array(listingCardSchema.extend({ sellerId: z.uuid() })),
    }),
  ),
});
type CachedFeed = z.output<typeof cachedFeedSchema>;

/** Positions are rounded to this many decimals (~1 km): privacy, and equal requests cache. */
const ORIGIN_DECIMALS = 2;

export function roundOrigin(point: { lat: number; lng: number }): GeoOrigin {
  const factor = 10 ** ORIGIN_DECIMALS;
  return {
    lat: Math.round(point.lat * factor) / factor,
    lng: Math.round(point.lng * factor) / factor,
  };
}

/** "Now" rounded down to the minute, so equal requests in the same minute are equal. */
function currentMinute(): Date {
  const now = Date.now();
  return new Date(now - (now % 60_000));
}

/**
 * Checks category field filters against the category's filterable fields and turns them into
 * index filters. Issues are reported at the query parameter (`attr.<key>`), under `pathPrefix` if
 * given (a saved search reports them at `params.attr.<key>`).
 */
export function resolveAttributeFilters(
  filters: ListingSearchQuery['attributes'],
  fields: readonly AttributeDefinition[],
  pathPrefix: readonly string[] = [],
): ResolvedAttributeFilter[] {
  const issues: { message: string; path: string[] }[] = [];
  const resolved: ResolvedAttributeFilter[] = [];
  for (const filter of filters) {
    const param = `${ATTRIBUTE_FILTER_PREFIX}${filter.key}`;
    const field = fields.find((candidate) => candidate.key === filter.key);
    const invalid = () =>
      issues.push({
        message: ValidationMessage.SearchAttributeFilterInvalid,
        path: [...pathPrefix, param],
      });
    if (field === undefined || field.type === 'text' || !field.filterable) {
      invalid();
      continue;
    }
    if (field.type === 'select' || field.type === 'multiselect') {
      const options = new Set(field.options.map((option) => option.value));
      if (filter.values === undefined || !filter.values.every((value) => options.has(value))) {
        invalid();
        continue;
      }
      resolved.push({ key: filter.key, values: filter.values });
    } else if (field.type === 'boolean') {
      if (
        filter.values === undefined ||
        !filter.values.every((value) => value === 'true' || value === 'false')
      ) {
        invalid();
        continue;
      }
      resolved.push({ key: filter.key, values: filter.values });
    } else {
      if (filter.values !== undefined || (filter.min === undefined && filter.max === undefined)) {
        invalid();
        continue;
      }
      resolved.push({
        key: filter.key,
        ...(filter.min === undefined ? {} : { min: filter.min }),
        ...(filter.max === undefined ? {} : { max: filter.max }),
      });
    }
  }
  if (issues.length > 0) throw createValidationException(issues);
  return resolved;
}

/** The facets to count for a category: its filterable fields. */
export function facetAttributesOf(fields: readonly AttributeDefinition[]): FacetAttribute[] {
  return fields.flatMap((field): FacetAttribute[] => {
    if (field.type === 'text' || !field.filterable) return [];
    const kind =
      field.type === 'select' || field.type === 'multiselect' || field.type === 'boolean'
        ? 'choice'
        : 'range';
    return [{ key: field.key, kind }];
  });
}

/** A result card. `distanceKm` is measured from the caller's own (unrounded) position. */
export function toListingCard(
  source: ListingCardSource,
  from: { lat: number; lng: number } | undefined,
): ListingCard {
  const approxLocation = { lat: source.approxLocation.lat, lng: source.approxLocation.lon };
  return {
    id: source.id,
    categoryId: source.categoryId,
    title: source.title,
    pricePaise: source.pricePaise,
    openToOffers: source.openToOffers,
    condition: source.condition as ListingCard['condition'],
    coverPhoto: source.coverPhoto,
    photoCount: source.photoCount,
    hasVideo: source.hasVideo,
    locality: source.locality,
    approxLocation,
    distanceKm: from === undefined ? null : distanceKm(from, approxLocation),
    sellerVerified: source.sellerVerified,
    publishedAt: source.publishedAt,
  };
}

function toFacets(parsed: ParsedFacets, facetCategoryIds: readonly string[]): ListingSearchFacets {
  const counts = new Map(parsed.categories.map((entry) => [entry.value, entry.count]));
  return {
    categories: facetCategoryIds.flatMap((id) => {
      const count = counts.get(id);
      return count === undefined ? [] : [{ id, count }];
    }),
    conditions: parsed.conditions.map((entry) => ({
      value: entry.value as ListingSearchFacets['conditions'][number]['value'],
      count: entry.count,
    })),
    postedWithin: parsed.postedWithin.map((entry) => ({
      value: entry.value as ListingSearchFacets['postedWithin'][number]['value'],
      count: entry.count,
    })),
    price: parsed.price,
    verified: { count: parsed.verifiedCount },
    attributes: parsed.attributes.map((attribute) =>
      attribute.kind === 'choice'
        ? { kind: 'choice', key: attribute.key, values: [...attribute.values] }
        : attribute,
    ),
  };
}

export interface SearchCaller {
  readonly userId?: string | undefined;
}

/** A section of the home feed: what to ask OpenSearch. */
interface FeedSectionPlan {
  readonly id: HomeFeedSectionId;
  readonly sort: ListingSortName;
  readonly radiusKm?: number;
}

/**
 * Listing search and the home feed (brief §2 buy flow, Step 11). Reads OpenSearch only, which
 * holds active listings of active sellers with public fields (the index never has the exact
 * location, the hidden minimum price or phone numbers).
 */
@Injectable()
export class ListingSearchService {
  private readonly logger = new Logger(ListingSearchService.name);

  constructor(
    @Inject(SEARCH_CLIENT) private readonly client: SearchClient,
    @Inject(ENV) private readonly env: Env,
    private readonly categories: CategoriesService,
    private readonly cache: SearchCache,
    private readonly repository: SearchRepository,
    private readonly blocks: BlocksService,
  ) {}

  private get index(): string {
    return listingsAlias(this.env.OPENSEARCH_INDEX_PREFIX);
  }

  async search(query: ListingSearchQuery, caller: SearchCaller = {}): Promise<ListingSearchResult> {
    const blocked = await this.blockedSellers(caller);
    const scope = await this.categories.searchScope(query.category);
    const fields = scope.category?.fields ?? [];
    const attributes = resolveAttributeFilters(query.attributes, fields);

    let searchAfter: (string | number)[] | undefined;
    if (query.cursor !== undefined) {
      const position = cursorCodec.decode(query.cursor);
      if (position?.s !== query.sort) {
        throw createValidationException([
          { message: ValidationMessage.CursorInvalid, path: ['cursor'] },
        ]);
      }
      searchAfter = position.v;
    }

    const firstPage = searchAfter === undefined;
    const facetAttributes = firstPage ? facetAttributesOf(fields) : undefined;
    const origin = query.location === undefined ? undefined : roundOrigin(query.location);
    const params: ListingSearchParams = {
      text: query.q,
      categoryId: scope.category?.id,
      attributes,
      priceMin: query.priceMin,
      priceMax: query.priceMax,
      conditions: query.conditions,
      postedWithin: query.postedWithin,
      verifiedOnly: query.verifiedOnly,
      origin,
      radiusKm: query.radiusKm,
      sort: query.sort,
      // One more than asked, to know whether there is a next page.
      size: query.limit + 1,
      searchAfter,
      facets: facetAttributes === undefined ? undefined : { attributes: facetAttributes },
      now: currentMinute(),
      excludeSellerIds: blocked.length > 0 ? blocked : undefined,
    };

    // Later pages are not cached: the cursor makes almost every request unique. Nor are results
    // without the caller's blocked users (personal).
    const cacheKey =
      firstPage && blocked.length === 0
        ? this.cache.key('search', { ...params, now: undefined, size: query.limit })
        : undefined;
    const cached =
      cacheKey === undefined
        ? undefined
        : await this.cache.get(cacheKey, listingSearchResultSchema);
    const result = cached ?? (await this.runSearch(params, query, facetAttributes, scope));
    if (cached === undefined && cacheKey !== undefined) {
      await this.cache.set(cacheKey, result, { onlyIfPopular: true });
    }
    return {
      ...result,
      items: result.items.map((item) => ({
        ...item,
        distanceKm:
          query.location === undefined ? null : distanceKm(query.location, item.approxLocation),
      })),
    };
  }

  private async runSearch(
    params: ListingSearchParams,
    query: ListingSearchQuery,
    facetAttributes: readonly FacetAttribute[] | undefined,
    scope: { readonly facetCategoryIds: readonly string[] },
  ): Promise<ListingSearchResult> {
    const body = await this.request(() =>
      this.client.search({ index: this.index, body: buildListingSearchBody(params) }),
    );
    const parsed = parseListingSearchResponse(body, facetAttributes);
    const page = parsed.hits.slice(0, query.limit);
    const last = page.at(-1);
    const hasMore = parsed.hits.length > query.limit;
    return {
      items: page.map((hit) => toListingCard(hit.source, undefined)),
      nextCursor:
        hasMore && last !== undefined
          ? cursorCodec.encode({ s: query.sort, v: [...last.sort] })
          : null,
      total: parsed.total ?? { value: page.length, exact: !hasMore },
      sort: query.sort,
      facets: parsed.facets === null ? null : toFacets(parsed.facets, scope.facetCategoryIds),
    };
  }

  /**
   * The home feed: "near you" (closest first), "recommended" (proximity, freshness, quality) and
   * "new". Position: the query's, else the signed-in user's default location, else none (then
   * "near you" is left out and the other sections cover all of India).
   */
  async homeFeed(query: HomeFeedQuery, caller: SearchCaller): Promise<HomeFeed> {
    let location: HomeFeed['location'] = null;
    let exact: { lat: number; lng: number } | undefined;
    if (query.lat !== undefined && query.lng !== undefined) {
      exact = { lat: query.lat, lng: query.lng };
      location = { ...roundOrigin(exact), source: 'query' };
    } else if (caller.userId !== undefined) {
      const saved = await this.repository.defaultLocation(caller.userId);
      if (saved !== undefined) {
        exact = saved;
        location = { ...roundOrigin(saved), source: 'profile' };
      }
    }
    const origin: GeoOrigin | undefined =
      location === null ? undefined : { lat: location.lat, lng: location.lng };

    const plans: FeedSectionPlan[] = [
      ...(origin === undefined
        ? []
        : [{ id: 'near_you', sort: 'nearest', radiusKm: FEED.nearYouRadiusKm } as const]),
      { id: 'recommended', sort: 'recommended' },
      {
        id: 'new',
        sort: 'newest',
        ...(origin === undefined ? {} : { radiusKm: FEED.newRadiusKm }),
      },
    ];

    // The same for everyone at this position: cached without the user. The caller's own
    // listings are removed afterwards (the sections ask for a few extra to make up for them).
    const size = query.limit + FEED.ownListingsMargin;
    const cacheKey = this.cache.key('feed', { origin, size });
    let feed = await this.cache.get(cacheKey, cachedFeedSchema);
    if (feed === undefined) {
      feed = { sections: await this.runFeed(plans, origin, size) };
      await this.cache.set(cacheKey, feed, { onlyIfPopular: false });
    }

    const blocked = new Set(await this.blockedSellers(caller));
    return {
      location,
      sections: feed.sections.map((section) => ({
        id: section.id,
        items: section.items
          .filter((item) => item.sellerId !== caller.userId && !blocked.has(item.sellerId))
          .slice(0, query.limit)
          .map(({ sellerId: _sellerId, ...item }) => ({
            ...item,
            distanceKm: exact === undefined ? null : distanceKm(exact, item.approxLocation),
          })),
      })),
    };
  }

  /** Sellers left out for the caller (Step 19): users they blocked or who blocked them. */
  private async blockedSellers(caller: SearchCaller): Promise<string[]> {
    if (caller.userId === undefined) return [];
    return [...(await this.blocks.blockSet(caller.userId))].sort();
  }

  private async runFeed(
    plans: readonly FeedSectionPlan[],
    origin: GeoOrigin | undefined,
    size: number,
  ): Promise<CachedFeed['sections']> {
    const now = currentMinute();
    const lines = plans.flatMap((plan) => [
      { index: this.index },
      buildListingSearchBody({
        sort: plan.sort,
        size,
        origin,
        radiusKm: plan.radiusKm,
        now,
      }),
    ]);
    const body = await this.request(() => this.client.msearch({ body: lines }));
    const responses = (body as { responses?: unknown[] }).responses ?? [];
    let failed = 0;
    const sections = plans.map((plan, position) => {
      const response = responses[position] as { error?: unknown } | undefined;
      if (response === undefined || response.error !== undefined) {
        failed += 1;
        this.logger.warn(`Home feed section ${plan.id} failed`);
        return { id: plan.id, items: [] };
      }
      const parsed = parseListingSearchResponse(response, undefined);
      return {
        id: plan.id,
        items: parsed.hits.map((hit) => ({
          ...toListingCard(hit.source, undefined),
          sellerId: hit.source.sellerId,
        })),
      };
    });
    if (failed === plans.length) throw new ServiceUnavailableException(SearchErrorCode.Unavailable);
    return sections;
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
