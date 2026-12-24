import { publicMediaUrl } from '@bholtav/db';
import type { Review } from '@bholtav/validation';
import type { ReviewRecord } from './reviews.repository.js';

/**
 * A review as the API shows it (Step 18), built field by field: the reviewer's public name and
 * photo only, never contact details. A deleted reviewer has no name (`displayName: null`); their
 * reviews stay (brief: account deletion keeps references, the reviewer is a deleted user).
 */
export function toReviewView(record: ReviewRecord, publicBaseUrl: string): Review {
  const { review, reviewerAvatar } = record;
  const active = record.reviewerStatus !== 'deleted';
  const thumb =
    active && reviewerAvatar?.status === 'ready' ? reviewerAvatar.variants?.thumb : undefined;
  return {
    id: review.id,
    rating: review.rating,
    comment: review.comment,
    reviewerRole: review.reviewerRole,
    reviewer: {
      id: review.reviewerId,
      displayName: active ? record.reviewerName : null,
      avatarUrl: thumb === undefined ? null : publicMediaUrl(publicBaseUrl, thumb.key),
    },
    createdAt: review.createdAt.toISOString(),
  };
}
