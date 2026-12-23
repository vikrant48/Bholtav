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
  ApiBadGatewayResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  apiErrorResponseSchema,
  type CheckoutSession,
  checkoutSessionSchema,
  createOrderSchema,
  disputeSchema,
  type Order,
  type OrderPage,
  orderPageSchema,
  orderSchema,
  ordersQuerySchema,
  type PurchaseOptions,
  purchaseOptionsSchema,
  reportProblemSchema,
} from '@bholtav/validation';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/decorators.js';
import { IdempotencyKey } from '../idempotency/idempotency.js';
import { NO_STORE } from './orders.constants.js';
import { OrdersService } from './orders.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const idSchema = z.uuid();

export const idempotencyHeader = {
  name: 'Idempotency-Key',
  required: true,
  description:
    'A new value (e.g. a UUID) per action, reused for its retries: a retry gets the first answer ' +
    'and changes nothing. 1–255 characters.',
} as const;
const notMemberDoc = {
  description: 'No such order, or not yours (`order.not_found`).',
  ...errorDoc,
};
const stateDoc = {
  description:
    'Not possible in the order’s current state (`order.invalid_state`), or a support ticket is ' +
    'already open (`support.ticket_open`).',
  ...errorDoc,
};
const notAllowedDoc = {
  description: 'Your side of the order cannot do this (`order.not_allowed`).',
  ...errorDoc,
};
const keyReusedDoc = {
  description: 'The `Idempotency-Key` was used for a different request (`idempotency.key_reused`).',
  ...errorDoc,
};
const badRequestDoc = { description: 'Invalid body or missing `Idempotency-Key`.', ...errorDoc };
const rateLimitDoc = { description: 'Rate limit.', ...errorDoc };

/**
 * Orders (Step 17): Buy now or the purchase of an accepted offer, meet in person or Secure Pay
 * (escrow). Only the order's buyer and seller can see or act on it (404 for anyone else). Every
 * POST needs an `Idempotency-Key`. Never in any answer: payment instrument details, the seller's
 * payout details, phone numbers.
 */
@ApiTags('orders')
@ApiBearerAuth()
@Controller()
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get('listings/:id/purchase-options')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: purchaseOptionsSchema })
  @ApiOperation({
    summary: 'What you can do to buy a listing (Buy now / complete purchase, Secure Pay, fee)',
  })
  @ApiOkResponse({ description: 'The options.', standardSchema: purchaseOptionsSchema })
  @ApiNotFoundResponse({
    description: 'No such public listing (`listing.not_found`).',
    ...errorDoc,
  })
  purchaseOptions(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<PurchaseOptions> {
    return this.orders.purchaseOptions(auth.userId, id.toLowerCase());
  }

  @Post('orders')
  @HttpCode(201)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: orderSchema })
  @ApiOperation({
    summary: 'Start an order: Buy now, or complete the purchase of your reservation',
    description:
      'On an active listing this is Buy now at the asking price (the listing is reserved for ' +
      'you); on a listing reserved for you it uses the agreed price. `meet_in_person` is free; ' +
      '`secure_pay` adds the buyer protection fee and needs the seller to offer Secure Pay — then ' +
      'pay through `checkout-session` before `paymentDeadlineAt`.',
  })
  @ApiHeader(idempotencyHeader)
  @ApiCreatedResponse({ description: 'The order.', standardSchema: orderSchema })
  @ApiBadRequestResponse(badRequestDoc)
  @ApiNotFoundResponse({
    description: 'No such public listing (`listing.not_found`).',
    ...errorDoc,
  })
  @ApiConflictResponse({
    description:
      'Your own listing (`order.own_listing`), reserved for another buyer ' +
      '(`order.listing_reserved`), not for sale (`order.listing_unavailable`), an open order ' +
      'already (`order.already_open`), Secure Pay not offered (`order.secure_pay_unavailable`).',
    ...errorDoc,
  })
  @ApiUnprocessableEntityResponse(keyReusedDoc)
  @ApiTooManyRequestsResponse(rateLimitDoc)
  @ApiBadGatewayResponse({ description: 'Razorpay failed (`payout.provider_error`).', ...errorDoc })
  @ApiServiceUnavailableResponse({
    description: 'Secure Pay is not configured (`payments.unavailable`).',
    ...errorDoc,
  })
  create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: createOrderSchema }) body: z.output<typeof createOrderSchema>,
    @IdempotencyKey() key: string,
  ): Promise<Order> {
    return this.orders.create(
      auth.userId,
      { ...body, listingId: body.listingId.toLowerCase() },
      key,
    );
  }

  @Get('orders/:id')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: orderSchema })
  @ApiOperation({ summary: 'One of your orders (as buyer or seller)' })
  @ApiOkResponse({ description: 'The order.', standardSchema: orderSchema })
  @ApiNotFoundResponse(notMemberDoc)
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<Order> {
    return this.orders.get(auth.userId, id.toLowerCase());
  }

  @Get('me/orders')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: orderPageSchema })
  @ApiOperation({ summary: 'Your orders as buyer (default) or seller, newest first' })
  @ApiOkResponse({ description: 'One page.', standardSchema: orderPageSchema })
  @ApiBadRequestResponse({ description: 'Invalid role, cursor or limit.', ...errorDoc })
  list(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: ordersQuerySchema }) query: z.output<typeof ordersQuerySchema>,
  ): Promise<OrderPage> {
    return this.orders.list(auth.userId, query);
  }

  @Post('orders/:id/checkout-session')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: checkoutSessionSchema })
  @ApiOperation({
    summary: 'A short-lived link to the website checkout page (buyer, Secure Pay, unpaid)',
    description:
      'Open `url` on the website (the app opens it in a browser). The link works without a ' +
      'website session and expires at `expiresAt`.',
  })
  @ApiHeader(idempotencyHeader)
  @ApiOkResponse({ description: 'The checkout link.', standardSchema: checkoutSessionSchema })
  @ApiBadRequestResponse(badRequestDoc)
  @ApiForbiddenResponse(notAllowedDoc)
  @ApiNotFoundResponse(notMemberDoc)
  @ApiConflictResponse({
    description:
      'Not awaiting payment (`order.invalid_state`) or too late (`order.payment_deadline_passed`).',
    ...errorDoc,
  })
  @ApiUnprocessableEntityResponse(keyReusedDoc)
  @ApiServiceUnavailableResponse({
    description: 'Secure Pay is not configured (`payments.unavailable`).',
    ...errorDoc,
  })
  checkoutSession(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @IdempotencyKey() key: string,
  ): Promise<CheckoutSession> {
    return this.orders.checkoutSession(auth.userId, id.toLowerCase(), key);
  }

  @Post('orders/:id/handed-over')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: orderSchema })
  @ApiOperation({
    summary: 'Seller: the item was handed over (Secure Pay, paid)',
    description: 'Starts the escrow clock: the money is released to you when it runs out.',
  })
  @ApiHeader(idempotencyHeader)
  @ApiOkResponse({ description: 'The order.', standardSchema: orderSchema })
  @ApiBadRequestResponse(badRequestDoc)
  @ApiForbiddenResponse(notAllowedDoc)
  @ApiNotFoundResponse(notMemberDoc)
  @ApiConflictResponse(stateDoc)
  @ApiUnprocessableEntityResponse(keyReusedDoc)
  @ApiTooManyRequestsResponse(rateLimitDoc)
  handedOver(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @IdempotencyKey() key: string,
  ): Promise<Order> {
    return this.orders.handedOver(auth.userId, id.toLowerCase(), key);
  }

  @Post('orders/:id/confirm-received')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: orderSchema })
  @ApiOperation({
    summary: 'Buyer: received (Secure Pay, paid) — the money is released to the seller',
    description:
      'Normally `completed` at once. If Razorpay is unavailable the order stays `paid` with ' +
      '`releaseAt` now, and the release is retried within minutes.',
  })
  @ApiHeader(idempotencyHeader)
  @ApiOkResponse({ description: 'The order.', standardSchema: orderSchema })
  @ApiBadRequestResponse(badRequestDoc)
  @ApiForbiddenResponse(notAllowedDoc)
  @ApiNotFoundResponse(notMemberDoc)
  @ApiConflictResponse(stateDoc)
  @ApiUnprocessableEntityResponse(keyReusedDoc)
  @ApiTooManyRequestsResponse(rateLimitDoc)
  confirmReceived(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @IdempotencyKey() key: string,
  ): Promise<Order> {
    return this.orders.confirmReceived(auth.userId, id.toLowerCase(), key);
  }

  @Post('orders/:id/dispute')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: orderSchema })
  @ApiOperation({
    summary: 'Buyer: open a dispute (Secure Pay, paid, before the money is released)',
    description: 'The money stays held; support resolves it (refund or release).',
  })
  @ApiHeader(idempotencyHeader)
  @ApiOkResponse({ description: 'The disputed order.', standardSchema: orderSchema })
  @ApiBadRequestResponse(badRequestDoc)
  @ApiForbiddenResponse(notAllowedDoc)
  @ApiNotFoundResponse(notMemberDoc)
  @ApiConflictResponse(stateDoc)
  @ApiUnprocessableEntityResponse(keyReusedDoc)
  @ApiTooManyRequestsResponse(rateLimitDoc)
  dispute(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: disputeSchema }) body: z.output<typeof disputeSchema>,
    @IdempotencyKey() key: string,
  ): Promise<Order> {
    return this.orders.dispute(auth.userId, id.toLowerCase(), body, key);
  }

  @Post('orders/:id/mark-completed')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: orderSchema })
  @ApiOperation({
    summary: 'Meet in person: mark the deal completed (either side)',
    description:
      'The second mark completes the order. After the first, the other side has until ' +
      '`autoCompleteAt` to confirm or report a problem.',
  })
  @ApiHeader(idempotencyHeader)
  @ApiOkResponse({ description: 'The order.', standardSchema: orderSchema })
  @ApiBadRequestResponse(badRequestDoc)
  @ApiNotFoundResponse(notMemberDoc)
  @ApiConflictResponse(stateDoc)
  @ApiUnprocessableEntityResponse(keyReusedDoc)
  @ApiTooManyRequestsResponse(rateLimitDoc)
  markCompleted(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @IdempotencyKey() key: string,
  ): Promise<Order> {
    return this.orders.markCompleted(auth.userId, id.toLowerCase(), key);
  }

  @Post('orders/:id/report-problem')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: orderSchema })
  @ApiOperation({
    summary: 'Meet in person: report a problem after the other side marked it completed',
    description: 'Stops the automatic completion and opens a support ticket.',
  })
  @ApiHeader(idempotencyHeader)
  @ApiOkResponse({ description: 'The order.', standardSchema: orderSchema })
  @ApiBadRequestResponse(badRequestDoc)
  @ApiNotFoundResponse(notMemberDoc)
  @ApiConflictResponse(stateDoc)
  @ApiUnprocessableEntityResponse(keyReusedDoc)
  @ApiTooManyRequestsResponse(rateLimitDoc)
  reportProblem(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: reportProblemSchema }) body: z.output<typeof reportProblemSchema>,
    @IdempotencyKey() key: string,
  ): Promise<Order> {
    return this.orders.reportProblem(auth.userId, id.toLowerCase(), body, key);
  }

  @Post('orders/:id/cancel')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: orderSchema })
  @ApiOperation({
    summary: 'Cancel: meet in person before completion, Secure Pay before payment (either side)',
    description: 'The listing is active again; buyers with backup offers are told.',
  })
  @ApiHeader(idempotencyHeader)
  @ApiOkResponse({ description: 'The cancelled order.', standardSchema: orderSchema })
  @ApiBadRequestResponse(badRequestDoc)
  @ApiNotFoundResponse(notMemberDoc)
  @ApiConflictResponse(stateDoc)
  @ApiUnprocessableEntityResponse(keyReusedDoc)
  @ApiTooManyRequestsResponse(rateLimitDoc)
  cancel(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @IdempotencyKey() key: string,
  ): Promise<Order> {
    return this.orders.cancel(auth.userId, id.toLowerCase(), key);
  }
}
