import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  SerializeOptions,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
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
  type SavedSearch,
  savedSearchCreateSchema,
  type SavedSearchList,
  savedSearchListSchema,
  savedSearchSchema,
  savedSearchUpdateSchema,
} from '@bholtav/validation';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/decorators.js';
import { SavedSearchesService } from './saved-searches.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const savedSearchIdSchema = z.uuid();
const noContentSchema = z.undefined();

const notFoundDoc = {
  description: 'No such saved search of yours (`saved_search.not_found`).',
  ...errorDoc,
};
const rateLimitDoc = { description: 'Rate limit.', ...errorDoc };

/** The signed-in user's saved searches and their alerts setting (Step 13). */
@ApiTags('saved-searches')
@ApiBearerAuth()
@Controller('me/saved-searches')
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
export class SavedSearchesController {
  constructor(private readonly savedSearches: SavedSearchesService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @SerializeOptions({ schema: savedSearchListSchema })
  @ApiOperation({
    summary: 'Your saved searches, newest first (at most 20)',
    description:
      '`newMatchCount`: live listings that matched since you last opened the search (up to 99).',
  })
  @ApiOkResponse({ description: 'Your saved searches.', standardSchema: savedSearchListSchema })
  list(@CurrentAuth() auth: AuthContext): Promise<SavedSearchList> {
    return this.savedSearches.list(auth.userId);
  }

  @Post()
  @SerializeOptions({ schema: savedSearchSchema })
  @ApiOperation({
    summary: 'Save a search; new matching listings then create alerts',
    description:
      '`params` are the search query parameters (as for `GET /v1/search/listings`), validated ' +
      'the same way; `cursor` and `limit` are dropped. At most one alert per saved search per ' +
      'alert window (one hour by default), listing the new matches together.',
  })
  @ApiCreatedResponse({ description: 'Saved.', standardSchema: savedSearchSchema })
  @ApiBadRequestResponse({
    description:
      'Invalid name or filters (issues at `params.<name>`), or an unknown category ' +
      '(`category.not_found`).',
    ...errorDoc,
  })
  @ApiConflictResponse({
    description:
      'The same filters are saved already (`saved_search.duplicate`) or you have 20 ' +
      '(`saved_search.limit_reached`).',
    ...errorDoc,
  })
  @ApiTooManyRequestsResponse(rateLimitDoc)
  create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: savedSearchCreateSchema }) body: z.output<typeof savedSearchCreateSchema>,
  ): Promise<SavedSearch> {
    return this.savedSearches.create(auth.userId, body);
  }

  @Patch(':id')
  @SerializeOptions({ schema: savedSearchSchema })
  @ApiOperation({ summary: 'Rename a saved search or turn its alerts on or off' })
  @ApiOkResponse({ description: 'Saved.', standardSchema: savedSearchSchema })
  @ApiBadRequestResponse({ description: 'Invalid name, or nothing to change.', ...errorDoc })
  @ApiNotFoundResponse(notFoundDoc)
  @ApiTooManyRequestsResponse(rateLimitDoc)
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: savedSearchIdSchema }) id: string,
    @Body({ schema: savedSearchUpdateSchema }) body: z.output<typeof savedSearchUpdateSchema>,
  ): Promise<SavedSearch> {
    return this.savedSearches.update(auth.userId, id.toLowerCase(), body);
  }

  @Delete(':id')
  @HttpCode(204)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({ summary: 'Delete a saved search (its alerts stop)' })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse(notFoundDoc)
  @ApiTooManyRequestsResponse(rateLimitDoc)
  async delete(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: savedSearchIdSchema }) id: string,
  ): Promise<void> {
    await this.savedSearches.delete(auth.userId, id.toLowerCase());
  }

  @Post(':id/seen')
  @HttpCode(204)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({
    summary: 'Mark a saved search as opened (its "N new" count starts again from zero)',
  })
  @ApiNoContentResponse({ description: 'Marked.' })
  @ApiNotFoundResponse(notFoundDoc)
  @ApiTooManyRequestsResponse(rateLimitDoc)
  async markSeen(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: savedSearchIdSchema }) id: string,
  ): Promise<void> {
    await this.savedSearches.markSeen(auth.userId, id.toLowerCase());
  }
}
