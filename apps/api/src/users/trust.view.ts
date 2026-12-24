import type { UserTrustRow } from '@bholtav/db';
import {
  computeTrustScore,
  type MyTrust,
  provisionalTrustSummary,
  toTrustSummary,
  trustComponentsSchema,
  trustHints,
  type TrustSummary,
} from '@bholtav/validation';

/*
 * Trust Score views (Step 18). The worker computes `user_trust`; the API only shows it. Until the
 * worker has scored a user (no row yet) they are shown as new, with the badges known without it.
 */

/** What is known about a user without their `user_trust` row. */
export interface KnownTrustFacts {
  readonly phoneVerified: boolean;
  /** Secure Pay KYC done: the seller payout account is `activated`. */
  readonly idVerified: boolean;
}

/** The public trust summary of a user (seller card, public profile). */
export function trustSummaryOf(
  stored: UserTrustRow | null | undefined,
  known: KnownTrustFacts,
): TrustSummary {
  return stored === null || stored === undefined
    ? provisionalTrustSummary(known)
    : toTrustSummary(stored);
}

/** What `GET /v1/me/trust` needs to know about the caller. */
export interface OwnTrustFacts extends KnownTrustFacts {
  readonly emailVerified: boolean;
  readonly accountCreatedAt: Date;
}

/**
 * The caller's own trust: the summary, the score even while new, the points per part and the
 * "how to improve" hints. Without a stored score (the worker has not run yet) the hints come from
 * the facts known here (verifications, account age) with no deals, reviews or chats counted.
 */
export function toMyTrust(
  stored: UserTrustRow | null | undefined,
  known: OwnTrustFacts,
  now: Date,
): MyTrust {
  if (stored === null || stored === undefined) {
    const estimate = computeTrustScore(
      {
        phoneVerified: known.phoneVerified,
        emailVerified: known.emailVerified,
        idVerified: known.idVerified,
        ratingCount: 0,
        ratingSum: 0,
        completedSales: 0,
        completedPurchases: 0,
        medianResponseSeconds: null,
        respondedConversations: 0,
        accountCreatedAt: known.accountCreatedAt,
        upheldReports: 0,
      },
      now,
    );
    return {
      summary: provisionalTrustSummary(known),
      score: null,
      components: null,
      hints: trustHints(estimate.components),
      computedAt: null,
    };
  }
  const parsed = trustComponentsSchema.safeParse(stored.components);
  return {
    summary: toTrustSummary(stored),
    score: stored.score,
    components: parsed.success ? parsed.data : null,
    hints: parsed.success ? trustHints(parsed.data) : [],
    computedAt: stored.computedAt.toISOString(),
  };
}
