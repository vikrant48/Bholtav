import 'server-only';
import {
  categoryDetailSchema,
  categoryListSchema,
  homeFeedSchema,
  listingSearchResultSchema,
  publicListingSchema,
  publicProfileSchema,
  reviewsPageSchema,
  sitemapListingsPageSchema,
  sitemapShardsSchema,
  type CategoryDetail,
  type CategoryTreeNode,
  type HomeFeed,
  type ListingSearchResult,
  type PublicListing,
  type PublicProfile,
  type ReviewsPage,
  type SitemapListingsPage,
  type SitemapShards,
} from '@bholtav/validation';
import { headers } from 'next/headers';
import { cache } from 'react';
import type { z } from 'zod';
import { readServerEnv } from '@/env.server';

/*
 * The API as seen by server rendering. Calls go straight to API_URL (not through the `/v1` proxy),
 * and every response is checked with the shared Zod schema before a page uses it.
 *
 * - Pages for one visitor (product, search, feed) are never cached, and pass the visitor's
 *   `X-Forwarded-For` and `User-Agent` on, so rate limits and view counting see the visitor
 *   rather than this server.
 * - Category data and sitemap shards are the same for everyone: cached for a few minutes.
 */

/** Seconds category data and sitemap shard lists may be reused. */
export const SHARED_DATA_REVALIDATE_SECONDS = 300;
const TIMEOUT_MS = 10_000;

/** A non-404 error answer (or an unreachable API). `code` is the API error code, if any. */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
  ) {
    super(`API request failed with ${String(status)}${code === null ? '' : ` (${code})`}`);
    this.name = 'ApiRequestError';
  }
}

type Caching = { kind: 'per-visitor' } | { kind: 'shared'; revalidate: number };

const PER_VISITOR: Caching = { kind: 'per-visitor' };
const SHARED: Caching = { kind: 'shared', revalidate: SHARED_DATA_REVALIDATE_SECONDS };

/** The visitor's address chain and browser, to pass on to the API. */
async function visitorHeaders(): Promise<Record<string, string>> {
  const incoming = await headers();
  const forwarded: Record<string, string> = {};
  const chain = incoming.get('x-forwarded-for') ?? incoming.get('x-real-ip');
  if (chain !== null && chain.trim() !== '') forwarded['x-forwarded-for'] = chain;
  const userAgent = incoming.get('user-agent');
  if (userAgent !== null) forwarded['user-agent'] = userAgent;
  return forwarded;
}

function errorCode(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || !('message' in body)) return null;
  const { message } = body;
  return typeof message === 'string' ? message : null;
}

/**
 * GET `path` and validate the JSON body. Null for 404 (the caller decides: usually notFound()).
 * Throws ApiRequestError for other errors and a ZodError for an unexpected body.
 */
export async function apiGet<S extends z.ZodType>(
  path: string,
  schema: S,
  options: { query?: Readonly<Record<string, string>>; caching: Caching },
): Promise<z.output<S> | null> {
  const { API_URL } = readServerEnv();
  const url = new URL(path, `${API_URL}/`);
  for (const [name, value] of Object.entries(options.query ?? {})) {
    url.searchParams.set(name, value);
  }
  const perVisitor = options.caching.kind === 'per-visitor';
  const init: RequestInit = {
    headers: { accept: 'application/json', ...(perVisitor ? await visitorHeaders() : {}) },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...(options.caching.kind === 'shared'
      ? { next: { revalidate: options.caching.revalidate } }
      : { cache: 'no-store' as const }),
  };
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ApiRequestError(503, null);
  }
  if (response.status === 404) return null;
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiRequestError(response.status, errorCode(body));
  return schema.parse(body);
}

async function required<T>(value: Promise<T | null>): Promise<T> {
  const result = await value;
  if (result === null) throw new ApiRequestError(404, null);
  return result;
}

function locationQuery(location: { lat: number; lng: number } | null): Record<string, string> {
  return location === null ? {} : { lat: String(location.lat), lng: String(location.lng) };
}

/**
 * GET /v1/listings/{id}: a public listing (null when it is not public). With the buyer's location
 * the API adds `distanceKm`. Deduplicated per request (metadata and page share one call).
 */
export const getPublicListing = cache(
  (id: string, lat: number | null, lng: number | null): Promise<PublicListing | null> =>
    apiGet(`/v1/listings/${encodeURIComponent(id)}`, publicListingSchema, {
      query: locationQuery(lat === null || lng === null ? null : { lat, lng }),
      caching: PER_VISITOR,
    }),
);

/**
 * GET /v1/users/{id}/profile: a user's public profile with Trust Score and badges (null for an
 * unknown, deleted or suspended user). Deduplicated per request (metadata and page share one call).
 */
export const getPublicProfile = cache((userId: string): Promise<PublicProfile | null> =>
  apiGet(`/v1/users/${encodeURIComponent(userId)}/profile`, publicProfileSchema, {
    caching: PER_VISITOR,
  }),
);

/** GET /v1/users/{id}/reviews: the first page of the visible reviews a user received. */
export function getUserReviews(userId: string, limit = 20): Promise<ReviewsPage | null> {
  return apiGet(`/v1/users/${encodeURIComponent(userId)}/reviews`, reviewsPageSchema, {
    query: { limit: String(limit) },
    caching: PER_VISITOR,
  });
}

/** GET /v1/search/listings with query parameters built by toListingSearchParams. */
export function searchListingsOnServer(
  params: Readonly<Record<string, string>>,
): Promise<ListingSearchResult> {
  return required(
    apiGet('/v1/search/listings', listingSearchResultSchema, {
      query: params,
      caching: PER_VISITOR,
    }),
  );
}

/** GET /v1/feed/home for an anonymous visitor (signed-in users refetch it in the browser). */
export function getHomeFeed(location: { lat: number; lng: number } | null): Promise<HomeFeed> {
  return required(
    apiGet('/v1/feed/home', homeFeedSchema, {
      query: locationQuery(location),
      caching: PER_VISITOR,
    }),
  );
}

/** GET /v1/categories: the active category tree. */
export const getCategoryTree = cache(
  async (): Promise<CategoryTreeNode[]> =>
    (await required(apiGet('/v1/categories', categoryListSchema, { caching: SHARED }))).items,
);

/** GET /v1/categories/{idOrSlug}: one category with its (merged) fields; null when unknown. */
export const getCategory = cache((ref: string): Promise<CategoryDetail | null> =>
  apiGet(`/v1/categories/${encodeURIComponent(ref)}`, categoryDetailSchema, {
    caching: SHARED,
  }),
);

/** GET /v1/seo/sitemap/listings: the shards that have listings. */
export function getSitemapShards(): Promise<SitemapShards> {
  return required(apiGet('/v1/seo/sitemap/listings', sitemapShardsSchema, { caching: SHARED }));
}

/** GET /v1/seo/sitemap/listings/{shard}: one page of a shard. */
export function getSitemapListingsPage(
  shard: number,
  cursor: string | null,
): Promise<SitemapListingsPage> {
  return required(
    apiGet(`/v1/seo/sitemap/listings/${String(shard)}`, sitemapListingsPageSchema, {
      query: cursor === null ? {} : { cursor },
      // The sitemap response itself is cached by the CDN; pages are too big for the data cache.
      caching: { kind: 'per-visitor' },
    }),
  );
}
