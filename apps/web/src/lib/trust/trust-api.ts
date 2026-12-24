import { reviewsCreate, reviewsListReceived, usersMine, type Client } from '@bholtav/api-client';
import type { CreateReviewRequest, MyTrust, Review, ReviewsPage } from '@bholtav/validation';
import { apiError } from '@/lib/api-error';

/*
 * The review and Trust Score endpoints (Step 18) as small calls that never throw:
 * `{ ok: true, data }` or `{ ok: false, key }` with the error code to translate.
 */

export type TrustResult<T> = { ok: true; data: T } | { ok: false; key: string };

async function call<T>(
  request: () => Promise<{ data?: T | undefined; error?: unknown }>,
): Promise<TrustResult<T>> {
  try {
    const { data, error } = await request();
    if (data === undefined) return { ok: false, key: apiError(error).key };
    return { ok: true, data };
  } catch (thrown) {
    return { ok: false, key: apiError(thrown).key };
  }
}

/**
 * Rates a completed order (buyer or seller). The same `Idempotency-Key` on a retry returns the
 * first answer, so a review is never sent twice.
 */
export function createReview(
  client: Client,
  orderId: string,
  body: CreateReviewRequest,
  idempotencyKey: string,
): Promise<TrustResult<Review>> {
  return call(() =>
    reviewsCreate({
      client,
      path: { id: orderId },
      headers: { 'Idempotency-Key': idempotencyKey },
      body,
    }),
  );
}

/** The visible reviews a user received, newest first (public). */
export function fetchUserReviews(
  client: Client,
  userId: string,
  cursor: string | null,
  limit = 20,
): Promise<TrustResult<ReviewsPage>> {
  return call(() =>
    reviewsListReceived({
      client,
      path: { id: userId },
      query: { limit: String(limit), ...(cursor === null ? {} : { cursor }) },
    }),
  );
}

/** The caller's own Trust Score with the points per part and hints (owner only). */
export function fetchMyTrust(client: Client): Promise<TrustResult<MyTrust>> {
  return call(() => usersMine({ client }));
}
