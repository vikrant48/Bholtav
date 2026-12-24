import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  SerializeOptions,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  acceptNegotiationSchema,
  apiErrorResponseSchema,
  cancelReservationSchema,
  type ClientSettings,
  clientSettingsSchema,
  counterNegotiationSchema,
  type ListingOfferState,
  listingOfferStateSchema,
  type MarketplaceSettings,
  marketplaceSettingsSchema,
  negotiationSchema,
  type NegotiationsPage,
  negotiationsPageSchema,
  negotiationsQuerySchema,
  type NegotiationView,
  startNegotiationSchema,
} from '@bholtav/validation';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth, Public } from '../auth/decorators.js';
import { IdempotencyKey } from '../idempotency/idempotency.js';
import {
  CLIENT_SETTINGS_CACHE_CONTROL,
  MARKETPLACE_SETTINGS_CACHE_CONTROL,
  NO_STORE,
} from './offers.constants.js';
import { MarketplaceSettingsService } from './marketplace-settings.service.js';
import { OffersService } from './offers.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const idSchema = z.uuid();
const noContentSchema = z.undefined();

const idempotencyHeader = {
  name: 'Idempotency-Key',
  required: true,
  description:
    'A new value (e.g. a UUID) per action, reused for its retries: a retry gets the first answer ' +
    'and changes nothing. 1–255 characters.',
} as const;
const notMemberDoc = {
  description: 'No such negotiation, or not yours (`offer.not_found`).',
  ...errorDoc,
};
const stateDoc = {
  description:
    'Not possible now: closed or not your turn (`offer.invalid_state`), the pending offer has ' +
    'expired (`offer.expired`), the listing is reserved (`offer.listing_reserved`) or no longer ' +
    'live (`offer.listing_unavailable`), no proposals left (`offer.max_rounds`).',
  ...errorDoc,
};
const keyReusedDoc = {
  description: 'The `Idempotency-Key` was used for a different request (`idempotency.key_reused`).',
  ...errorDoc,
};

/** The configurable marketplace numbers the apps need for offers (public). */
@ApiTags('offers')
@Public()
@Controller('settings')
export class MarketplaceSettingsController {
  constructor(
    private readonly offers: OffersService,
    private readonly settings: MarketplaceSettingsService,
  ) {}

  @Get('client')
  @Header('Cache-Control', CLIENT_SETTINGS_CACHE_CONTROL)
  @SerializeOptions({ schema: clientSettingsSchema })
  @ApiOperation({
    summary: 'The marketplace settings the apps show or compute with',
    description:
      'Offer rules, the Secure Pay fee and timers (escrow auto-release, hand-over, meetup), the ' +
      'review window and the listing timings. Admin-editable (Step 20): never hardcode them.',
  })
  @ApiOkResponse({ description: 'The settings.', standardSchema: clientSettingsSchema })
  client(): Promise<ClientSettings> {
    return this.settings.clientSettings();
  }

  @Get('marketplace')
  @Header('Cache-Control', MARKETPLACE_SETTINGS_CACHE_CONTROL)
  @SerializeOptions({ schema: marketplaceSettingsSchema })
  @ApiOperation({
    summary: 'Offer rules: minimum offer %, proposals, expiry, reservation, cooldown, limits',
  })
  @ApiOkResponse({ description: 'The settings.', standardSchema: marketplaceSettingsSchema })
  get(): Promise<MarketplaceSettings> {
    return this.offers.marketplaceSettings();
  }
}

/**
 * Bargaining (Step 15): range offers, counters, accept / decline / withdraw, reservations. Only
 * the buyer and the seller of a negotiation can see or act on it. Every POST needs an
 * `Idempotency-Key`. Never in any answer: the hidden minimum price.
 */
@ApiTags('offers')
@ApiBearerAuth()
@Controller()
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
export class OffersController {
  constructor(private readonly offers: OffersService) {}

  @Get('listings/:id/offer-state')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: listingOfferStateSchema })
  @ApiOperation({
    summary: 'What you can do about offers on a listing',
    description:
      'Whether you can make an offer now (or why not, with `retryAt` for the cooldown and the ' +
      'rolling limit), the lowest minimum and the asking price for the offer form, your open ' +
      'negotiation, and the reservation state (reserved for you, or reserved: backup offers).',
  })
  @ApiOkResponse({ description: 'The state.', standardSchema: listingOfferStateSchema })
  @ApiNotFoundResponse({ description: 'No such public listing (`offer.not_found`).', ...errorDoc })
  offerState(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<ListingOfferState> {
    return this.offers.offerState(auth.userId, id.toLowerCase());
  }

  @Post('listings/:id/negotiations')
  @HttpCode(201)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: negotiationSchema })
  @ApiOperation({
    summary: 'Make an offer: a price range (the first proposal of a negotiation)',
    description:
      'The range must be within the asking price and at least the minimum offer % of it. The ' +
      'offer appears as a card in your chat with the seller (created if needed). While the ' +
      'listing is reserved for another buyer it is a backup offer. The answer may already be ' +
      '`declined`. Until a deal is accepted, a note with contact details is refused.',
  })
  @ApiHeader(idempotencyHeader)
  @ApiCreatedResponse({ description: 'The negotiation.', standardSchema: negotiationSchema })
  @ApiBadRequestResponse({
    description:
      'Invalid body or missing `Idempotency-Key`; range above the asking price ' +
      '(`offer.range_above_asking`), below the minimum offer (`offer.range_below_minimum`) or ' +
      'invalid (`offer.range_invalid`); contact details in the note (`chat.contact_details_blocked`).',
    ...errorDoc,
  })
  @ApiForbiddenResponse({
    description: 'The listing is reserved for you (`offer.not_allowed`).',
    ...errorDoc,
  })
  @ApiNotFoundResponse({ description: 'No such public listing (`offer.not_found`).', ...errorDoc })
  @ApiConflictResponse({
    description:
      'Your own listing (`offer.own_listing`), not taking offers (`offer.listing_unavailable`, ' +
      '`offer.not_open_to_offers`), an open negotiation already (`offer.already_negotiating`), ' +
      'cooldown (`offer.cooldown`) or rolling limit (`offer.limit_reached`): see `offer-state`.',
    ...errorDoc,
  })
  @ApiUnprocessableEntityResponse(keyReusedDoc)
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  start(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: startNegotiationSchema }) body: z.output<typeof startNegotiationSchema>,
    @IdempotencyKey() key: string,
  ): Promise<NegotiationView> {
    return this.offers.start(auth.userId, id.toLowerCase(), body, key);
  }

  @Get('negotiations/:id')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: negotiationSchema })
  @ApiOperation({ summary: 'One of your negotiations (as buyer or seller)' })
  @ApiOkResponse({ description: 'The negotiation.', standardSchema: negotiationSchema })
  @ApiNotFoundResponse(notMemberDoc)
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<NegotiationView> {
    return this.offers.get(auth.userId, id.toLowerCase());
  }

  @Post('negotiations/:id/accept')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: negotiationSchema })
  @ApiOperation({
    summary: 'Accept: the seller picks a price in the buyer range; the buyer accepts the counter',
    description:
      'Seller: `{ "pricePaise": … }` inside the pending range. Buyer: `{}` accepts the seller ' +
      'counter. The listing is then reserved for the buyer, and contact details may be shared ' +
      'in the chat. Refused while the listing is reserved (backup offers).',
  })
  @ApiHeader(idempotencyHeader)
  @ApiOkResponse({ description: 'The accepted negotiation.', standardSchema: negotiationSchema })
  @ApiBadRequestResponse({
    description:
      'Invalid body (the other side’s form), or price outside the range (`offer.accept_price_out_of_range`).',
    ...errorDoc,
  })
  @ApiNotFoundResponse(notMemberDoc)
  @ApiConflictResponse(stateDoc)
  @ApiUnprocessableEntityResponse(keyReusedDoc)
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  accept(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: acceptNegotiationSchema }) body: z.output<typeof acceptNegotiationSchema>,
    @IdempotencyKey() key: string,
  ): Promise<NegotiationView> {
    return this.offers.accept(auth.userId, id.toLowerCase(), body, key);
  }

  @Post('negotiations/:id/counter')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: negotiationSchema })
  @ApiOperation({
    summary: 'Counter: the seller names one price; the buyer answers with a new range',
    description:
      'Seller: `{ "pricePaise": … }` above the buyer maximum and at most the asking price. ' +
      'Buyer: `{ "minPaise", "maxPaise", "message"? }` with the same rules as a first offer, ' +
      'while proposals remain. The answer may already be `declined`.',
  })
  @ApiHeader(idempotencyHeader)
  @ApiOkResponse({ description: 'The negotiation.', standardSchema: negotiationSchema })
  @ApiBadRequestResponse({
    description:
      'Invalid body (the other side’s form); counter out of range (`offer.counter_out_of_range`); ' +
      'range rules (`offer.range_*`); contact details in the note (`chat.contact_details_blocked`).',
    ...errorDoc,
  })
  @ApiNotFoundResponse(notMemberDoc)
  @ApiConflictResponse(stateDoc)
  @ApiUnprocessableEntityResponse(keyReusedDoc)
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  counter(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: counterNegotiationSchema }) body: z.output<typeof counterNegotiationSchema>,
    @IdempotencyKey() key: string,
  ): Promise<NegotiationView> {
    return this.offers.counter(auth.userId, id.toLowerCase(), body, key);
  }

  @Post('negotiations/:id/decline')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: negotiationSchema })
  @ApiOperation({ summary: 'Decline the buyer’s pending offer (seller)' })
  @ApiHeader(idempotencyHeader)
  @ApiOkResponse({ description: 'The declined negotiation.', standardSchema: negotiationSchema })
  @ApiBadRequestResponse({ description: 'Missing `Idempotency-Key`.', ...errorDoc })
  @ApiForbiddenResponse({
    description: 'Only the seller declines (`offer.not_allowed`).',
    ...errorDoc,
  })
  @ApiNotFoundResponse(notMemberDoc)
  @ApiConflictResponse(stateDoc)
  @ApiUnprocessableEntityResponse(keyReusedDoc)
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  decline(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @IdempotencyKey() key: string,
  ): Promise<NegotiationView> {
    return this.offers.decline(auth.userId, id.toLowerCase(), key);
  }

  @Post('negotiations/:id/withdraw')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: negotiationSchema })
  @ApiOperation({ summary: 'Withdraw your offer (buyer), while the negotiation is open' })
  @ApiHeader(idempotencyHeader)
  @ApiOkResponse({ description: 'The withdrawn negotiation.', standardSchema: negotiationSchema })
  @ApiBadRequestResponse({ description: 'Missing `Idempotency-Key`.', ...errorDoc })
  @ApiForbiddenResponse({
    description: 'Only the buyer withdraws (`offer.not_allowed`).',
    ...errorDoc,
  })
  @ApiNotFoundResponse(notMemberDoc)
  @ApiConflictResponse(stateDoc)
  @ApiUnprocessableEntityResponse(keyReusedDoc)
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  withdraw(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @IdempotencyKey() key: string,
  ): Promise<NegotiationView> {
    return this.offers.withdraw(auth.userId, id.toLowerCase(), key);
  }

  @Get('me/negotiations')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: negotiationsPageSchema })
  @ApiOperation({
    summary: 'Your negotiations, recently changed first',
    description:
      '`role=buyer|seller` (both when absent), `open=true|false`. Sellers can count open offers ' +
      'per listing from `role=seller&open=true`.',
  })
  @ApiOkResponse({ description: 'One page.', standardSchema: negotiationsPageSchema })
  @ApiBadRequestResponse({ description: 'Invalid filter, cursor or limit.', ...errorDoc })
  list(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: negotiationsQuerySchema }) query: z.output<typeof negotiationsQuerySchema>,
  ): Promise<NegotiationsPage> {
    return this.offers.list(auth.userId, query);
  }

  @Post('reservations/:id/cancel')
  @HttpCode(204)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({
    summary: 'Cancel the reservation (its buyer or the seller)',
    description:
      'The listing is active again; buyers with open (backup) offers are told in their chat.',
  })
  @ApiHeader(idempotencyHeader)
  @ApiNoContentResponse({ description: 'Cancelled.' })
  @ApiBadRequestResponse({ description: 'Invalid body or missing `Idempotency-Key`.', ...errorDoc })
  @ApiNotFoundResponse({
    description: 'No such active reservation of yours (`offer.reservation_not_found`).',
    ...errorDoc,
  })
  @ApiConflictResponse({
    description:
      'The order made from the reservation is paid or disputed (`order.invalid_state`). An unpaid ' +
      'order is cancelled with the reservation.',
    ...errorDoc,
  })
  @ApiUnprocessableEntityResponse(keyReusedDoc)
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  async cancelReservation(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: cancelReservationSchema }) _body: z.output<typeof cancelReservationSchema>,
    @IdempotencyKey() key: string,
  ): Promise<void> {
    await this.offers.cancelReservation(auth.userId, id.toLowerCase(), key);
  }
}
