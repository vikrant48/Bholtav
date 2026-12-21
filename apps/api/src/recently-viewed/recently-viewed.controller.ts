import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Post,
  SerializeOptions,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  apiErrorResponseSchema,
  recentlyViewedCreateSchema,
  type RecentlyViewedList,
  recentlyViewedListSchema,
} from '@bholtav/validation';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/decorators.js';
import { RecentlyViewedService } from './recently-viewed.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const noContentSchema = z.undefined();
const rateLimitDoc = { description: 'Rate limit.', ...errorDoc };

/** The signed-in user's recently viewed listings, the same on every device (Step 13). */
@ApiTags('recently-viewed')
@ApiBearerAuth()
@Controller('me/recently-viewed')
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
export class RecentlyViewedController {
  constructor(private readonly recentlyViewed: RecentlyViewedService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @SerializeOptions({ schema: recentlyViewedListSchema })
  @ApiOperation({
    summary: 'Listings you opened recently, newest first',
    description:
      'At most 50, from the last 90 days, and only listings buyers can still open (active, ' +
      'reserved or sold).',
  })
  @ApiOkResponse({ description: 'The list.', standardSchema: recentlyViewedListSchema })
  list(@CurrentAuth() auth: AuthContext): Promise<RecentlyViewedList> {
    return this.recentlyViewed.list(auth.userId);
  }

  @Post()
  @HttpCode(204)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({
    summary: 'Record that you opened a listing (once per opened product page)',
    description: 'Views of your own listings are ignored.',
  })
  @ApiNoContentResponse({ description: 'Recorded.' })
  @ApiBadRequestResponse({ description: 'Invalid listing ID.', ...errorDoc })
  @ApiNotFoundResponse({ description: 'Not available (`listing.not_found`).', ...errorDoc })
  @ApiTooManyRequestsResponse(rateLimitDoc)
  async record(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: recentlyViewedCreateSchema }) body: z.output<typeof recentlyViewedCreateSchema>,
  ): Promise<void> {
    await this.recentlyViewed.record(auth.userId, body.listingId.toLowerCase());
  }

  @Delete()
  @HttpCode(204)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({ summary: 'Clear your recently viewed listings' })
  @ApiNoContentResponse({ description: 'Cleared.' })
  @ApiTooManyRequestsResponse(rateLimitDoc)
  async clear(@CurrentAuth() auth: AuthContext): Promise<void> {
    await this.recentlyViewed.clear(auth.userId);
  }
}
