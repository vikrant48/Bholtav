import {
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Put,
  Query,
  SerializeOptions,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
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
  type FavoritesPage,
  favoritesPageSchema,
  favoritesQuerySchema,
  type FavoriteStatus,
  favoriteStatusQuerySchema,
  favoriteStatusSchema,
} from '@bholtav/validation';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/decorators.js';
import { FavoritesService } from './favorites.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const listingIdSchema = z.uuid();
const noContentSchema = z.undefined();

/** The signed-in user's saved listings (Step 13). */
@ApiTags('favorites')
@ApiBearerAuth()
@Controller('me/favorites')
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
export class FavoritesController {
  constructor(private readonly favorites: FavoritesService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @SerializeOptions({ schema: favoritesPageSchema })
  @ApiOperation({
    summary: 'Your saved listings, newest first',
    description:
      'Listings buyers can no longer open (deleted, expired, taken down) stay in the list as ' +
      '`unavailable`, with only their ID and title, so they can be removed. `priceDropped` is ' +
      'true when the current price is below the price when saved.',
  })
  @ApiOkResponse({ description: 'One page.', standardSchema: favoritesPageSchema })
  @ApiBadRequestResponse({ description: 'Invalid cursor or limit.', ...errorDoc })
  list(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: favoritesQuerySchema }) query: z.output<typeof favoritesQuerySchema>,
  ): Promise<FavoritesPage> {
    return this.favorites.list(auth.userId, query);
  }

  @Get('status')
  @Header('Cache-Control', 'private, no-store')
  @SerializeOptions({ schema: favoriteStatusSchema })
  @ApiOperation({
    summary: 'Which of these listings you saved (one call per page of results)',
    description: '`ids`: up to 50 listing IDs, comma-separated.',
  })
  @ApiOkResponse({ description: 'The saved ones.', standardSchema: favoriteStatusSchema })
  @ApiBadRequestResponse({ description: 'Invalid or too many IDs.', ...errorDoc })
  status(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: favoriteStatusQuerySchema }) query: z.output<typeof favoriteStatusQuerySchema>,
  ): Promise<FavoriteStatus> {
    return this.favorites.status(auth.userId, query.ids);
  }

  @Put(':listingId')
  @HttpCode(204)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({
    summary: 'Save a listing (saving it again changes nothing)',
    description: 'Live listings only (active or reserved); not your own. At most 500.',
  })
  @ApiNoContentResponse({ description: 'Saved.' })
  @ApiNotFoundResponse({ description: 'Not available (`listing.not_found`).', ...errorDoc })
  @ApiConflictResponse({
    description:
      'Your own listing (`favorite.own_listing`) or too many saved (`favorite.limit_reached`).',
    ...errorDoc,
  })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  async save(
    @CurrentAuth() auth: AuthContext,
    @Param('listingId', { schema: listingIdSchema }) listingId: string,
  ): Promise<void> {
    await this.favorites.save(auth.userId, listingId.toLowerCase());
  }

  @Delete(':listingId')
  @HttpCode(204)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({ summary: 'Remove a saved listing (nothing happens if it is not saved)' })
  @ApiNoContentResponse({ description: 'Removed.' })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  async remove(
    @CurrentAuth() auth: AuthContext,
    @Param('listingId', { schema: listingIdSchema }) listingId: string,
  ): Promise<void> {
    await this.favorites.remove(auth.userId, listingId.toLowerCase());
  }
}
