import { Controller, Get, Header, Query, SerializeOptions } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import {
  apiErrorResponseSchema,
  type HomeFeed,
  homeFeedQuerySchema,
  homeFeedSchema,
  type ListingSearchResult,
  listingSearchQuerySchema,
  listingSearchResultSchema,
} from '@bholtav/validation';
import type { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { OptionalAuth, OptionalCurrentAuth, Public } from '../auth/decorators.js';
import { RateLimit } from '../rate-limit/rate-limit.decorator.js';
import { ListingSearchService } from './listing-search.service.js';
import { SEARCH_LIMITS } from './search.constants.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const unavailableDoc = {
  description: 'Search is temporarily unavailable (`search.unavailable`); retry.',
  ...errorDoc,
};

@ApiTags('search')
@Controller('search')
export class SearchController {
  constructor(private readonly search: ListingSearchService) {}

  @Get('listings')
  @Public()
  @RateLimit({ name: 'search.listings', ...SEARCH_LIMITS.searchPerIp })
  // The same for every caller (no personal data): browsers and the CDN may keep it briefly.
  @Header('Cache-Control', 'public, max-age=30, stale-while-revalidate=60')
  @SerializeOptions({ schema: listingSearchResultSchema })
  @ApiOperation({
    summary: 'Search active listings: text, category, filters, distance; facets and paging',
    description:
      'Text in Hindi, English or Hinglish ("मोबाइल" finds "mobile"). Filters: `category` (ID or ' +
      'slug, includes sub-categories), `condition` (comma-separated), `priceMin`/`priceMax` ' +
      '(paise), `lat`+`lng` with `radiusKm`, `postedWithin` (24h, 7d, 30d), `verified=true`, ' +
      'and category fields as `attr.<key>=a,b` (choices, yes/no) or `attr.<key>.min`/`.max` ' +
      '(numbers, years; need `category`). Sorts: relevance (default with `q`), newest ' +
      '(default without), nearest (needs `lat`+`lng`), price_asc, price_desc. Facets are on the ' +
      'first page only; pass `nextCursor` as `cursor` with the same filters and sort for the ' +
      'next page. Positions are rounded to ~1 km for the search; `distanceKm` uses the exact ' +
      'one given.',
  })
  @ApiOkResponse({ description: 'One page of results.', standardSchema: listingSearchResultSchema })
  @ApiBadRequestResponse({
    description: 'Invalid filters, an unknown category (`category.not_found`) or a stale cursor.',
    ...errorDoc,
  })
  @ApiTooManyRequestsResponse({ description: 'Search rate limit.', ...errorDoc })
  @ApiServiceUnavailableResponse(unavailableDoc)
  listings(
    @Query({ schema: listingSearchQuerySchema }) query: z.output<typeof listingSearchQuerySchema>,
  ): Promise<ListingSearchResult> {
    return this.search.search(query);
  }
}

@ApiTags('search')
@Controller('feed')
export class FeedController {
  constructor(private readonly search: ListingSearchService) {}

  @Get('home')
  @OptionalAuth()
  @RateLimit({ name: 'search.feed', ...SEARCH_LIMITS.feedPerIp })
  @Header('Cache-Control', 'private, max-age=30')
  @SerializeOptions({ schema: homeFeedSchema })
  @ApiOperation({
    summary: 'Home feed: near you, recommended and new listings',
    description:
      "Uses `lat`+`lng` when given, else the signed-in user's default location. Without a " +
      'position "near you" is left out. A signed-in user never sees their own listings here.',
  })
  @ApiOkResponse({ description: 'The feed sections.', standardSchema: homeFeedSchema })
  @ApiBadRequestResponse({ description: 'Invalid position or size.', ...errorDoc })
  @ApiTooManyRequestsResponse({ description: 'Feed rate limit.', ...errorDoc })
  @ApiServiceUnavailableResponse(unavailableDoc)
  home(
    @Query({ schema: homeFeedQuerySchema }) query: z.output<typeof homeFeedQuerySchema>,
    @OptionalCurrentAuth() auth: AuthContext | undefined,
  ): Promise<HomeFeed> {
    return this.search.homeFeed(query, { userId: auth?.userId });
  }
}
