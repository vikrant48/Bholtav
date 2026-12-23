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
  Query,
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
} from '@nestjs/swagger';
import {
  apiErrorResponseSchema,
  type MyListing,
  myListingSchema,
  type MyListingsPage,
  myListingsPageSchema,
  myListingsQuerySchema,
  type PublicListing,
  publicListingQuerySchema,
  publicListingSchema,
  writeListingSchema,
} from '@bholtav/validation';
import { z } from 'zod';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { CurrentAuth, OptionalAuth, OptionalCurrentAuth, RequestInfo } from '../auth/decorators.js';
import { ListingsService } from './listings.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const listingIdSchema = z.uuid();
const noContentSchema = z.undefined();

const notFoundDoc = {
  description: 'No such listing of yours (`listing.not_found`).',
  ...errorDoc,
};
const invalidStateDoc = {
  description: 'Not possible in the current status (`listing.invalid_state`).',
  ...errorDoc,
};

/** Selling: the seller's own listings. Buying: the public listing page. */
@ApiTags('listings')
@Controller('listings')
export class ListingsController {
  constructor(private readonly listings: ListingsService) {}

  @Post()
  @ApiBearerAuth()
  @SerializeOptions({ schema: myListingSchema })
  @ApiOperation({
    summary: 'Start a draft listing (sell wizard; any fields may still be missing)',
  })
  @ApiCreatedResponse({ description: 'The draft.', standardSchema: myListingSchema })
  @ApiBadRequestResponse({ description: 'Invalid fields, category or media.', ...errorDoc })
  @ApiConflictResponse({ description: 'Too many drafts (`listing.too_many_drafts`).', ...errorDoc })
  @ApiTooManyRequestsResponse({ description: 'Listing creation rate limit.', ...errorDoc })
  create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: writeListingSchema }) body: z.output<typeof writeListingSchema>,
  ): Promise<MyListing> {
    return this.listings.create(auth.userId, body);
  }

  @Get(':id')
  @OptionalAuth()
  @Header('Cache-Control', 'private, no-store')
  @SerializeOptions({ schema: publicListingSchema })
  @ApiOperation({
    summary: 'A listing as buyers see it (approximate location only; no hidden minimum price)',
    description:
      'Active, reserved and sold listings. Pass `lat` and `lng` to get `distanceKm`. A view is ' +
      'counted once per viewer (not for the seller).',
  })
  @ApiOkResponse({ description: 'The listing.', standardSchema: publicListingSchema })
  @ApiNotFoundResponse({ description: 'Not available (`listing.not_found`).', ...errorDoc })
  getPublic(
    @Param('id', { schema: listingIdSchema }) id: string,
    @Query({ schema: publicListingQuerySchema }) query: z.output<typeof publicListingQuerySchema>,
    @OptionalCurrentAuth() auth: AuthContext | undefined,
    @RequestInfo() meta: RequestMeta,
  ): Promise<PublicListing> {
    return this.listings.getPublic(id.toLowerCase(), query, { userId: auth?.userId, meta });
  }

  @Patch(':id')
  @ApiBearerAuth()
  @SerializeOptions({ schema: myListingSchema })
  @ApiOperation({
    summary: 'Change your listing (fields left out keep their value)',
    description:
      'Drafts and rejected listings may stay incomplete. Listings waiting for review, live or ' +
      'expired must stay complete (as when publishing). Not possible while reserved or after sale.',
  })
  @ApiOkResponse({ description: 'The listing.', standardSchema: myListingSchema })
  @ApiBadRequestResponse({ description: 'Invalid fields, category or media.', ...errorDoc })
  @ApiConflictResponse(invalidStateDoc)
  @ApiNotFoundResponse(notFoundDoc)
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: listingIdSchema }) id: string,
    @Body({ schema: writeListingSchema }) body: z.output<typeof writeListingSchema>,
  ): Promise<MyListing> {
    return this.listings.update(auth.userId, id.toLowerCase(), body);
  }

  @Post(':id/publish')
  @HttpCode(200)
  @ApiBearerAuth()
  @SerializeOptions({ schema: myListingSchema })
  @ApiOperation({
    summary: 'Publish: send a complete listing to automatic review (status pending_review)',
  })
  @ApiOkResponse({ description: 'Waiting for review.', standardSchema: myListingSchema })
  @ApiBadRequestResponse({
    description: 'Incomplete: each missing or invalid field is listed in `issues`.',
    ...errorDoc,
  })
  @ApiConflictResponse(invalidStateDoc)
  @ApiNotFoundResponse(notFoundDoc)
  publish(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: listingIdSchema }) id: string,
  ): Promise<MyListing> {
    return this.listings.publish(auth.userId, id.toLowerCase());
  }

  @Post(':id/mark-sold')
  @HttpCode(200)
  @ApiBearerAuth()
  @SerializeOptions({ schema: myListingSchema })
  @ApiOperation({
    summary: 'Mark your live listing as sold',
    description:
      'For sales outside the order flow. Refused while the listing has an open order ' +
      '(`order.already_open`): the order completes the sale itself.',
  })
  @ApiOkResponse({ description: 'Sold.', standardSchema: myListingSchema })
  @ApiConflictResponse({
    description:
      'Not possible in the current status (`listing.invalid_state`), or an open order (`order.already_open`).',
    ...errorDoc,
  })
  @ApiNotFoundResponse(notFoundDoc)
  markSold(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: listingIdSchema }) id: string,
  ): Promise<MyListing> {
    return this.listings.markSold(auth.userId, id.toLowerCase());
  }

  @Post(':id/renew')
  @HttpCode(200)
  @ApiBearerAuth()
  @SerializeOptions({ schema: myListingSchema })
  @ApiOperation({
    summary: 'Renew an expired listing (or one about to expire) for another active period',
  })
  @ApiOkResponse({ description: 'Active again.', standardSchema: myListingSchema })
  @ApiConflictResponse({
    description:
      'Not expired or about to expire (`listing.not_renewable`, `listing.invalid_state`).',
    ...errorDoc,
  })
  @ApiNotFoundResponse(notFoundDoc)
  renew(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: listingIdSchema }) id: string,
  ): Promise<MyListing> {
    return this.listings.renew(auth.userId, id.toLowerCase());
  }

  @Post(':id/relist')
  @HttpCode(200)
  @ApiBearerAuth()
  @SerializeOptions({ schema: myListingSchema })
  @ApiOperation({
    summary: 'Relist a sold listing whose Secure Pay order was refunded',
    description:
      'A refund never relists a listing by itself. The seller can put it back on sale here once ' +
      'the latest order of the listing ended `refunded`; it is active for a new period.',
  })
  @ApiOkResponse({ description: 'Active again.', standardSchema: myListingSchema })
  @ApiConflictResponse({
    description:
      'Not sold (`listing.invalid_state`), or its latest order did not end refunded ' +
      '(`order.relist_not_allowed`).',
    ...errorDoc,
  })
  @ApiNotFoundResponse(notFoundDoc)
  relist(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: listingIdSchema }) id: string,
  ): Promise<MyListing> {
    return this.listings.relist(auth.userId, id.toLowerCase());
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiBearerAuth()
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({
    summary: 'Delete your listing (a draft is erased; a published listing is archived)',
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiConflictResponse(invalidStateDoc)
  @ApiNotFoundResponse(notFoundDoc)
  async delete(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: listingIdSchema }) id: string,
  ): Promise<void> {
    await this.listings.delete(auth.userId, id.toLowerCase());
  }
}

/** The signed-in seller's own listings, with every private field. */
@ApiTags('listings')
@ApiBearerAuth()
@Controller('me/listings')
export class MyListingsController {
  constructor(private readonly listings: ListingsService) {}

  @Get()
  @SerializeOptions({ schema: myListingsPageSchema })
  @ApiOperation({ summary: 'Your listings, newest first (optionally one status)' })
  @ApiOkResponse({ description: 'One page.', standardSchema: myListingsPageSchema })
  @ApiBadRequestResponse({ description: 'Invalid cursor or filter.', ...errorDoc })
  list(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: myListingsQuerySchema }) query: z.output<typeof myListingsQuerySchema>,
  ): Promise<MyListingsPage> {
    return this.listings.listMine(auth.userId, query);
  }

  @Get(':id')
  @SerializeOptions({ schema: myListingSchema })
  @ApiOperation({ summary: 'One of your listings, with its private fields' })
  @ApiOkResponse({ description: 'The listing.', standardSchema: myListingSchema })
  @ApiNotFoundResponse(notFoundDoc)
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: listingIdSchema }) id: string,
  ): Promise<MyListing> {
    return this.listings.getMine(auth.userId, id.toLowerCase());
  }
}
