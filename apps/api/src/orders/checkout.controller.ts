import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  Post,
  type RawBodyRequest,
  Req,
  SerializeOptions,
} from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiExcludeController,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  apiErrorResponseSchema,
  type CheckoutDetails,
  checkoutDetailsSchema,
  checkoutTokenSchema,
  verifyPaymentSchema,
} from '@bholtav/validation';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Public } from '../auth/decorators.js';
import { IdempotencyKey } from '../idempotency/idempotency.js';
import { RateLimit } from '../rate-limit/rate-limit.decorator.js';
import { OrderPaymentsService } from './order-payments.service.js';
import { idempotencyHeader } from './orders.controller.js';
import {
  CHECKOUT_READ_LIMIT,
  CHECKOUT_VERIFY_LIMIT,
  NO_STORE,
  RAZORPAY_WEBHOOK_LIMIT,
} from './orders.constants.js';
import { RazorpayWebhookService } from './razorpay-webhook.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const tokenDoc = {
  description: 'Unknown or expired checkout link (`order.checkout_token_invalid`).',
  ...errorDoc,
};
const unavailableDoc = {
  description: 'Secure Pay is not configured (`payments.unavailable`).',
  ...errorDoc,
};

/**
 * The website checkout page's endpoints (Step 17). Public: the page works without a website
 * session (the mobile app opens it in a browser); the checkout token from
 * `POST /v1/orders/{id}/checkout-session` is the credential. Rate limited per IP.
 */
@ApiTags('checkout')
@Public()
@Controller('checkout')
export class CheckoutController {
  constructor(private readonly payments: OrderPaymentsService) {}

  @Get(':token')
  @Header('Cache-Control', NO_STORE)
  @RateLimit(CHECKOUT_READ_LIMIT)
  @SerializeOptions({ schema: checkoutDetailsSchema })
  @ApiOperation({ summary: 'What the checkout page needs to open Razorpay Checkout' })
  @ApiOkResponse({ description: 'The checkout.', standardSchema: checkoutDetailsSchema })
  @ApiNotFoundResponse(tokenDoc)
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  @ApiServiceUnavailableResponse(unavailableDoc)
  details(
    @Param('token', { schema: checkoutTokenSchema }) token: string,
  ): Promise<CheckoutDetails> {
    return this.payments.checkoutDetails(token);
  }

  @Post(':token/verify')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  @RateLimit(CHECKOUT_VERIFY_LIMIT)
  @SerializeOptions({ schema: checkoutDetailsSchema })
  @ApiOperation({
    summary: 'Confirm a payment with what Razorpay Checkout returned',
    description:
      'The signature is checked on the server and the payment fetched from Razorpay. Answers ' +
      'the checkout with `status: paid`. Webhooks confirm the payment as well, so a lost answer ' +
      'loses nothing.',
  })
  @ApiHeader(idempotencyHeader)
  @ApiOkResponse({ description: 'Paid.', standardSchema: checkoutDetailsSchema })
  @ApiBadRequestResponse({
    description:
      'Invalid body or missing `Idempotency-Key`; wrong signature (`order.signature_invalid`); a ' +
      'payment of another order or amount (`order.payment_mismatch`, refunded if captured).',
    ...errorDoc,
  })
  @ApiNotFoundResponse(tokenDoc)
  @ApiConflictResponse({
    description:
      'The order can no longer be paid (`order.invalid_state`): the payment is refunded.',
    ...errorDoc,
  })
  @ApiUnprocessableEntityResponse({
    description:
      'The `Idempotency-Key` was used for a different request (`idempotency.key_reused`).',
    ...errorDoc,
  })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  @ApiBadGatewayResponse({ description: 'Razorpay failed (`payout.provider_error`).', ...errorDoc })
  @ApiServiceUnavailableResponse(unavailableDoc)
  verify(
    @Param('token', { schema: checkoutTokenSchema }) token: string,
    @Body({ schema: verifyPaymentSchema }) body: z.output<typeof verifyPaymentSchema>,
    @IdempotencyKey() key: string,
  ): Promise<CheckoutDetails> {
    return this.payments.verify(token, body, key);
  }
}

const webhookAnswerSchema = z.object({ status: z.literal('ok') });

/** Razorpay calls this (not our apps), so it is left out of the public API document. */
@ApiExcludeController()
@Public()
@Controller('webhooks/razorpay')
export class RazorpayWebhookController {
  constructor(private readonly webhooks: RazorpayWebhookService) {}

  /**
   * Verified against the raw request bytes (the app is created with `rawBody: true`). Answers 200
   * once handled (or already handled); a bad signature is 401; any other error makes Razorpay retry.
   */
  @Post()
  @HttpCode(200)
  @RateLimit(RAZORPAY_WEBHOOK_LIMIT)
  @SerializeOptions({ schema: webhookAnswerSchema })
  async receive(
    @Headers('x-razorpay-signature') signature: string | undefined,
    @Headers('x-razorpay-event-id') eventId: string | undefined,
    @Req() request: RawBodyRequest<FastifyRequest>,
  ): Promise<z.output<typeof webhookAnswerSchema>> {
    await this.webhooks.handle(signature, eventId, request.rawBody);
    return { status: 'ok' };
  }
}
