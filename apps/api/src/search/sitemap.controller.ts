import { Controller, Get, Header, Param, Query, SerializeOptions } from '@nestjs/common';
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
  type SitemapListingsPage,
  sitemapListingsPageSchema,
  sitemapListingsQuerySchema,
  sitemapShardParamSchema,
  type SitemapShards,
  sitemapShardsSchema,
} from '@bholtav/validation';
import type { z } from 'zod';
import { Public } from '../auth/decorators.js';
import { RateLimit } from '../rate-limit/rate-limit.decorator.js';
import { SITEMAP_LIMITS } from './search.constants.js';
import { SitemapService } from './sitemap.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const CACHE = 'public, max-age=3600, stale-while-revalidate=3600';

@ApiTags('seo')
@Controller('seo/sitemap')
export class SitemapController {
  constructor(private readonly sitemap: SitemapService) {}

  @Get('listings')
  @Public()
  @RateLimit({ name: 'seo.sitemap', ...SITEMAP_LIMITS.perIp })
  @Header('Cache-Control', CACHE)
  @SerializeOptions({ schema: sitemapShardsSchema })
  @ApiOperation({
    summary: 'Sitemap shards that have public listings',
    description:
      'Public listings are split into 256 shards by the last byte of their ID. Used by the ' +
      "website's sitemap index.",
  })
  @ApiOkResponse({ description: 'The shards.', standardSchema: sitemapShardsSchema })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  @ApiServiceUnavailableResponse({ description: 'Search is unavailable; retry.', ...errorDoc })
  shards(): Promise<SitemapShards> {
    return this.sitemap.shards();
  }

  @Get('listings/:shard')
  @Public()
  @RateLimit({ name: 'seo.sitemap', ...SITEMAP_LIMITS.perIp })
  @Header('Cache-Control', CACHE)
  @SerializeOptions({ schema: sitemapListingsPageSchema })
  @ApiOperation({
    summary: "One page of a sitemap shard's public listings",
    description:
      'Up to 5000 listings in ID order; pass `nextCursor` as `cursor` for the next page.',
  })
  @ApiOkResponse({ description: 'One page.', standardSchema: sitemapListingsPageSchema })
  @ApiBadRequestResponse({ description: 'Invalid shard or cursor.', ...errorDoc })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  @ApiServiceUnavailableResponse({ description: 'Search is unavailable; retry.', ...errorDoc })
  listings(
    @Param('shard', { schema: sitemapShardParamSchema }) shard: number,
    @Query({ schema: sitemapListingsQuerySchema })
    query: z.output<typeof sitemapListingsQuerySchema>,
  ): Promise<SitemapListingsPage> {
    return this.sitemap.listings(shard, query.cursor);
  }
}
