import type {
  ModerationCaseKind,
  ModerationResolution,
  ReportTargetType,
} from '@bholtav/validation';
import type { Db, Tx } from './client.js';
import { enqueueOutboxEvent } from './outbox.js';

/*
 * Outbox events about moderation (Step 19). Written by the API (reports, moderator actions) and
 * the worker (automatic review) in the transaction of the change, and routed by the worker (every
 * type needs a route, or the outbox marks it failed):
 * - `report.created`, `moderation.case_opened`: no consumer (user decision, Step 20: moderators see
 *   live open counts in the admin panel instead of alerts);
 * - `moderation.case_resolved`: upheld reports → Trust Score of the reported user;
 * - `user.suspended` / `user.unsuspended`: re-index the user's listings (search keeps only active
 *   sellers' listings) and recompute their Trust Score;
 * - `user.banned` / `user.unbanned` (Step 20): like a suspension (re-index, Trust Score). The ban
 *   itself removes the user's live listings in its transaction (each with its `listing.*` event).
 * - `review.hidden`: Trust Score of the reviewee.
 *
 * Payloads never contain report descriptions, matched terms or detection scores.
 */
export const ModerationOutboxEvent = {
  ReportCreated: 'report.created',
  CaseOpened: 'moderation.case_opened',
  CaseResolved: 'moderation.case_resolved',
  UserSuspended: 'user.suspended',
  UserUnsuspended: 'user.unsuspended',
  UserBanned: 'user.banned',
  UserUnbanned: 'user.unbanned',
  ReviewHidden: 'review.hidden',
} as const;
export type ModerationOutboxEventType =
  (typeof ModerationOutboxEvent)[keyof typeof ModerationOutboxEvent];

/** Payload of `report.created`. */
export interface ReportCreatedPayload {
  readonly reportId: string;
  readonly targetType: ReportTargetType;
  /** Listing reports only. */
  readonly listingId: string | null;
  readonly reportedUserId: string;
  readonly caseId: string;
}

/** Payload of `moderation.case_opened` (also sent when a listing was hidden by reports). */
export interface ModerationCaseOpenedPayload {
  readonly caseId: string;
  readonly kind: ModerationCaseKind;
  readonly listingId: string | null;
  readonly userId: string | null;
}

/** Payload of `moderation.case_resolved`. */
export interface ModerationCaseResolvedPayload {
  readonly caseId: string;
  readonly kind: ModerationCaseKind;
  readonly resolution: ModerationResolution;
  readonly listingId: string | null;
  /** The reported user (user cases) or the listing's seller (listing cases). */
  readonly subjectUserId: string | null;
  /** Null: resolved by the system. */
  readonly moderatorId: string | null;
}

/**
 * Payload of `user.suspended` / `user.unsuspended`. `moderatorId` is null when the system acted
 * (the worker lifting a suspension whose end has passed, Step 20).
 */
export interface UserSuspensionPayload {
  readonly userId: string;
  readonly moderatorId: string | null;
  /** `user.suspended` (Step 20): when the suspension ends (ISO), null = until lifted. */
  readonly until?: string | null;
}

/** Payload of `user.banned` / `user.unbanned` (Step 20). */
export interface UserBanPayload {
  readonly userId: string;
  readonly adminId: string;
  /** `user.banned`: the listings the ban removed (they stay removed after an unban). */
  readonly removedListingIds?: readonly string[];
}

/** Payload of `review.hidden`. */
export interface ReviewHiddenPayload {
  readonly reviewId: string;
  readonly revieweeId: string;
  readonly moderatorId: string;
}

/** The payload of each moderation event type. */
export interface ModerationEventPayloads {
  readonly 'report.created': ReportCreatedPayload;
  readonly 'moderation.case_opened': ModerationCaseOpenedPayload;
  readonly 'moderation.case_resolved': ModerationCaseResolvedPayload;
  readonly 'user.suspended': UserSuspensionPayload;
  readonly 'user.unsuspended': UserSuspensionPayload;
  readonly 'user.banned': UserBanPayload;
  readonly 'user.unbanned': UserBanPayload;
  readonly 'review.hidden': ReviewHiddenPayload;
}

const AGGREGATE: {
  readonly [K in ModerationOutboxEventType]: {
    readonly type: string;
    readonly id: (payload: ModerationEventPayloads[K]) => string;
  };
} = {
  'report.created': { type: 'report', id: (p) => p.reportId },
  'moderation.case_opened': { type: 'moderation_case', id: (p) => p.caseId },
  'moderation.case_resolved': { type: 'moderation_case', id: (p) => p.caseId },
  'user.suspended': { type: 'user', id: (p) => p.userId },
  'user.unsuspended': { type: 'user', id: (p) => p.userId },
  'user.banned': { type: 'user', id: (p) => p.userId },
  'user.unbanned': { type: 'user', id: (p) => p.userId },
  'review.hidden': { type: 'review', id: (p) => p.reviewId },
};

/** Records a moderation event in the outbox (call it inside the transaction of the change). */
export function enqueueModerationEvent<T extends ModerationOutboxEventType>(
  db: Db | Tx,
  eventType: T,
  payload: ModerationEventPayloads[T],
): Promise<string> {
  const aggregate = AGGREGATE[eventType];
  return enqueueOutboxEvent(db, {
    aggregateType: aggregate.type,
    aggregateId: aggregate.id(payload),
    eventType,
    payload: { ...payload },
  });
}
