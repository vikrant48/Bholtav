import {
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { enqueueReviewEvent, type OrderRow, ReviewOutboxEvent, type ReviewRow } from '@bholtav/db';
import {
  AuthErrorCode,
  type CreateReviewRequest,
  type OrderReviewState,
  orderReviewState,
  type Review,
  reviewCommentError,
  reviewEligibility,
  ReviewErrorCode,
  type ReviewsPage,
  type ReviewsQuery,
  UserProfileErrorCode,
  ValidationMessage,
} from '@bholtav/validation';
import { lockActiveUser } from '../common/active-user.js';
import { type TimeKeyset, timeKeysetCursor } from '../common/keyset.js';
import { createValidationException } from '../common/validation-exception.js';
import { ENV, type Env } from '../config/env.js';
import { hashRequest, IDEMPOTENCY_KEY_REUSED } from '../idempotency/idempotency.js';
import { IdempotencyRepository } from '../idempotency/idempotency.repository.js';
import { MarketplaceSettingsService } from '../offers/marketplace-settings.service.js';
import { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import {
  REVIEW_CREATE_LIMIT,
  REVIEW_IDEMPOTENCY_SCOPE,
  REVIEW_KEY_TTL_SECONDS,
} from './reviews.constants.js';
import { reviewError, reviewErrorFromDatabase } from './reviews.errors.js';
import { type ReviewRecord, ReviewsRepository } from './reviews.repository.js';
import { toReviewView } from './reviews.view.js';

interface StoredReviewResponse {
  readonly reviewId: string;
}

function isStoredReview(value: unknown): value is StoredReviewResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { reviewId?: unknown }).reviewId === 'string'
  );
}

function decodeCursor(cursor: string | undefined): TimeKeyset | null {
  if (cursor === undefined) return null;
  const after = timeKeysetCursor.decode(cursor);
  if (after === null) {
    throw createValidationException([
      { message: ValidationMessage.CursorInvalid, path: ['cursor'] },
    ]);
  }
  return after;
}

/** The reviewer's side of an order, or undefined when they are not a member. */
function reviewerRole(order: OrderRow, userId: string): 'buyer' | 'seller' | undefined {
  if (order.buyerId === userId) return 'buyer';
  if (order.sellerId === userId) return 'seller';
  return undefined;
}

const payloadOf = (review: ReviewRow) => ({
  reviewId: review.id,
  orderId: review.orderId,
  reviewerId: review.reviewerId,
  revieweeId: review.revieweeId,
});

/**
 * Reviews (brief §2 "Both users rate each other", Step 18). After a COMPLETED order the buyer and
 * the seller may each rate the other once (1–5 + optional comment) within `review_window_days` of
 * completion. Double-blind (user decision): a review stays hidden from everyone but its author
 * until both rated (revealed here, in the second review's transaction) or the window ended
 * (revealed by the worker's `review-reveal` job). Reviews cannot be edited or deleted.
 */
@Injectable()
export class ReviewsService {
  constructor(
    private readonly reviews: ReviewsRepository,
    private readonly settings: MarketplaceSettingsService,
    private readonly idempotency: IdempotencyRepository,
    private readonly limiter: RateLimiter,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * `POST /v1/orders/{id}/review`: in ONE transaction: account check, idempotency key, order lock,
   * the rules (completed, inside the window, not rated yet), the insert and `review.created`; when
   * the other side has rated already, both reviews become visible now (`review.revealed` each).
   * Answers with the caller's own review.
   */
  async create(
    userId: string,
    orderId: string,
    input: CreateReviewRequest,
    key: string,
  ): Promise<Review> {
    const blocked = reviewCommentError(input.comment);
    if (blocked !== null) throw reviewError(blocked);
    await this.limiter.consume('user:review-create', userId, REVIEW_CREATE_LIMIT);
    const keyInput = {
      userId,
      scope: REVIEW_IDEMPOTENCY_SCOPE,
      key,
      requestHash: hashRequest('POST', `/v1/orders/${orderId}/review`, input),
      ttlSeconds: REVIEW_KEY_TTL_SECONDS,
    };
    let stored: StoredReviewResponse;
    try {
      stored = await this.reviews.primary.transaction(async (tx) => {
        if (!(await lockActiveUser(tx, userId, 'key share'))) {
          throw new UnauthorizedException(AuthErrorCode.Unauthenticated);
        }
        const claim = await this.idempotency.claim(tx, keyInput);
        if (claim.kind === 'mismatch') {
          throw new UnprocessableEntityException(IDEMPOTENCY_KEY_REUSED);
        }
        if (claim.kind === 'replay') {
          if (!isStoredReview(claim.body)) throw new Error('stored review response is invalid');
          return claim.body;
        }

        const order = await this.reviews.lockOrder(tx, orderId);
        const role = order === undefined ? undefined : reviewerRole(order, userId);
        if (order === undefined || role === undefined) {
          throw reviewError(ReviewErrorCode.NotFound);
        }
        const windowDays = await this.settings.reviewWindowDays(tx);
        const now = await this.reviews.clock(tx);
        const revieweeId = role === 'buyer' ? order.sellerId : order.buyerId;
        const mine = await this.reviews.findOfOrderBy(tx, order.id, userId);
        const refused = reviewEligibility(order, mine !== undefined, now, windowDays);
        if (refused !== null) throw reviewError(refused);

        const review = await this.reviews.insert(tx, {
          orderId: order.id,
          reviewerId: userId,
          revieweeId,
          reviewerRole: role,
          rating: input.rating,
          comment: input.comment ?? null,
        });
        await enqueueReviewEvent(tx, ReviewOutboxEvent.Created, payloadOf(review));

        // Double-blind: the second review reveals both at once.
        const theirs = await this.reviews.findOfOrderBy(tx, order.id, revieweeId);
        if (theirs !== undefined) {
          for (const revealed of await this.reviews.reveal(tx, order.id, now)) {
            await enqueueReviewEvent(tx, ReviewOutboxEvent.Revealed, payloadOf(revealed));
          }
        }
        const value: StoredReviewResponse = { reviewId: review.id };
        await this.idempotency.complete(tx, keyInput, 201, value);
        return value;
      });
    } catch (error) {
      throw reviewErrorFromDatabase(error) ?? error;
    }
    const record = await this.reviews.findRecord(this.reviews.primary, stored.reviewId);
    // The author's own review only (a replayed key of another user cannot reach here: keys are
    // per user).
    if (record?.review.reviewerId !== userId) throw reviewError(ReviewErrorCode.NotFound);
    return toReviewView(record, this.env.MEDIA_PUBLIC_BASE_URL);
  }

  /**
   * `Order.review` for one member of each order (double-blind: their own review always, the other
   * side's only once visible). Orders that are not completed get no entry (`NO_ORDER_REVIEW`).
   */
  async orderReviewStates(
    viewerId: string,
    rows: readonly OrderRow[],
  ): Promise<Map<string, OrderReviewState>> {
    const completed = rows.filter((row) => row.status === 'completed' && row.completedAt !== null);
    if (completed.length === 0) return new Map();
    const [records, windowDays] = await Promise.all([
      this.reviews.recordsOfOrders(completed.map((row) => row.id)),
      this.settings.reviewWindowDays(),
    ]);
    const byOrder = new Map<string, ReviewRecord[]>();
    for (const record of records) {
      const list = byOrder.get(record.review.orderId) ?? [];
      list.push(record);
      byOrder.set(record.review.orderId, list);
    }
    const now = new Date();
    const entry = (record: ReviewRecord | undefined) =>
      record === undefined
        ? null
        : {
            review: toReviewView(record, this.env.MEDIA_PUBLIC_BASE_URL),
            visibleAt: record.review.visibleAt,
          };
    return new Map(
      completed.map((row) => {
        const list = byOrder.get(row.id) ?? [];
        return [
          row.id,
          orderReviewState({
            order: row,
            mine: entry(list.find((record) => record.review.reviewerId === viewerId)),
            theirs: entry(list.find((record) => record.review.reviewerId !== viewerId)),
            now,
            reviewWindowDays: windowDays,
          }),
        ];
      }),
    );
  }

  /**
   * `GET /v1/users/{id}/reviews` (public): the visible reviews the user received, newest first.
   * 404 for unknown, deleted or suspended users (as their profile).
   */
  async listReceived(userId: string, query: ReviewsQuery): Promise<ReviewsPage> {
    const after = decodeCursor(query.cursor);
    if ((await this.reviews.userStatus(userId)) !== 'active') {
      throw new NotFoundException(UserProfileErrorCode.NotFound);
    }
    const rows = await this.reviews.pageReceived(userId, after, query.limit + 1);
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map(({ record }) => toReviewView(record, this.env.MEDIA_PUBLIC_BASE_URL)),
      nextCursor:
        rows.length > query.limit && last !== undefined
          ? timeKeysetCursor.encode({ t: last.visibleAtExact, id: last.record.review.id })
          : null,
    };
  }
}
