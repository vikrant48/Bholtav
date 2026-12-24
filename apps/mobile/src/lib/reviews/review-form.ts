import {
  type CreateReviewRequest,
  createReviewSchema,
  reviewCommentError,
} from '@bholtav/validation';

/*
 * Live validation of the review form with the shared rules (the server checks them again).
 * Errors are translation codes (`validation.review.*`, `review.*`).
 */

export interface ReviewFormInput {
  /** 1–5, or null while no star is chosen. */
  rating: number | null;
  /** As typed; an empty (or blank) comment is sent as none. */
  comment: string;
}

export interface ReviewFormErrors {
  rating?: string | undefined;
  comment?: string | undefined;
}

export type ReviewFormResult =
  { ok: true; value: CreateReviewRequest } | { ok: false; errors: ReviewFormErrors };

/**
 * 1–5 whole stars and an optional comment of at most 1000 characters. Comments are public, so
 * phone numbers, UPI IDs and email addresses are refused (`review.contact_details_blocked`).
 */
export function validateReviewForm(input: ReviewFormInput): ReviewFormResult {
  const comment = input.comment.trim();
  const parsed = createReviewSchema.safeParse({
    rating: input.rating ?? undefined,
    ...(comment === '' ? {} : { comment }),
  });
  const errors: ReviewFormErrors = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] === 'comment' ? 'comment' : 'rating';
      errors[field] ??= issue.message;
    }
  }
  const blocked = reviewCommentError(comment === '' ? null : comment);
  if (blocked !== null) errors.comment ??= blocked;
  if (!parsed.success || errors.comment !== undefined || errors.rating !== undefined) {
    return { ok: false, errors };
  }
  return { ok: true, value: parsed.data };
}
