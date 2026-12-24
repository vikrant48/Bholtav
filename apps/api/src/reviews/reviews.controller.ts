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
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  apiErrorResponseSchema,
  createReviewSchema,
  type Review,
  type ReviewsPage,
  reviewSchema,
  reviewsPageSchema,
  reviewsQuerySchema,
} from '@bholtav/validation';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth, Public } from '../auth/decorators.js';
import { IdempotencyKey } from '../idempotency/idempotency.js';
import { NO_STORE } from '../orders/orders.constants.js';
import { RateLimit } from '../rate-limit/rate-limit.decorator.js';
import { PUBLIC_PROFILE_READ_LIMIT } from './reviews.constants.js';
import { ReviewsService } from './reviews.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const idSchema = z.uuid();
const idempotencyHeader = {
  name: 'Idempotency-Key',
  required: true,
  description:
    'A new value (e.g. a UUID) per review, reused for its retries: a retry gets the first answer ' +
    'and changes nothing. 1–255 characters.',
} as const;

/**
 * Reviews (Step 18): the members of a completed order rate each other (double-blind), and
 * everyone can read a user's visible reviews. Never in a review: contact details of anyone.
 */
@ApiTags('reviews')
@Controller()
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Post('orders/:id/review')
  @ApiBearerAuth()
  @HttpCode(201)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: reviewSchema })
  @ApiOperation({
    summary: 'Rate the other side of your completed order (1–5 + optional comment), once',
    description:
      'Buyer or seller of a `completed` order, before `Order.review.deadline`. Double-blind: the ' +
      'review stays hidden from everyone but you until the other side also rates or the time ' +
      'runs out; then both become visible. Reviews cannot be changed. Comments are public: ' +
      'phone numbers, UPI IDs and email addresses are refused.',
  })
  @ApiHeader(idempotencyHeader)
  @ApiCreatedResponse({ description: 'Your review.', standardSchema: reviewSchema })
  @ApiBadRequestResponse({
    description:
      'Invalid body, missing `Idempotency-Key`, or contact details in the comment ' +
      '(`review.contact_details_blocked`).',
    ...errorDoc,
  })
  @ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
  @ApiNotFoundResponse({
    description: 'No such order, or not yours (`review.not_found`).',
    ...errorDoc,
  })
  @ApiConflictResponse({
    description:
      'Not completed (`review.order_not_completed`), already rated (`review.already_reviewed`), ' +
      'too late (`review.window_closed`).',
    ...errorDoc,
  })
  @ApiUnprocessableEntityResponse({
    description:
      'The `Idempotency-Key` was used for a different request (`idempotency.key_reused`).',
    ...errorDoc,
  })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  create(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: createReviewSchema }) body: z.output<typeof createReviewSchema>,
    @IdempotencyKey() key: string,
  ): Promise<Review> {
    return this.reviews.create(auth.userId, id.toLowerCase(), body, key);
  }

  @Get('users/:id/reviews')
  @Public()
  @RateLimit(PUBLIC_PROFILE_READ_LIMIT)
  @Header('Cache-Control', 'public, max-age=60')
  @SerializeOptions({ schema: reviewsPageSchema })
  @ApiOperation({
    summary: 'The visible reviews a user received, newest first (public)',
    description:
      'Hidden (double-blind) reviews and reviews hidden by a moderator are never listed.',
  })
  @ApiOkResponse({ description: 'One page.', standardSchema: reviewsPageSchema })
  @ApiBadRequestResponse({ description: 'Invalid cursor or limit.', ...errorDoc })
  @ApiNotFoundResponse({
    description: 'No such user, or the account is deleted or suspended (`user.not_found`).',
    ...errorDoc,
  })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  listReceived(
    @Param('id', { schema: idSchema }) id: string,
    @Query({ schema: reviewsQuerySchema }) query: z.output<typeof reviewsQuerySchema>,
  ): Promise<ReviewsPage> {
    return this.reviews.listReceived(id.toLowerCase(), query);
  }
}
