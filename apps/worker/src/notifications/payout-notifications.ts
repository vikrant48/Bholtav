import type { PayoutAccountEventPayload } from '@bholtav/db';
import type { NotificationContent, PayoutNotificationType } from '@bholtav/validation';
import type { PayoutAccountNoticeContext } from './notifications.repository.js';

/** Most field names a `payout.needs_clarification` notice lists (`payoutNotificationDataSchema`). */
const MAX_FIELDS = 20;
/** Longest field name kept (`payoutNotificationDataSchema`). */
const MAX_FIELD_LENGTH = 100;

/** The seller notice of each payout account status that has one. */
const NOTICE_OF_STATUS: Readonly<Partial<Record<string, PayoutNotificationType>>> = {
  activated: 'payout.activated',
  needs_clarification: 'payout.needs_clarification',
};

/** One seller notice about their payout account. */
export interface PayoutNotice {
  readonly userId: string;
  readonly content: NotificationContent;
}

/**
 * The seller notice of a `payout_account.updated` event (Step 20), or null:
 *
 * - only a status CHANGE into `activated` (Secure Pay can be switched on) or `needs_clarification`
 *   (Razorpay asks about some fields; the seller can resubmit the KYC form) notifies;
 * - nothing when the account has moved on since (its current status differs from the event's:
 *   a later event tells the seller about the newer status) or is gone.
 *
 * `fields` are the field names Razorpay asks about, never their values.
 */
export function payoutNotice(
  payload: PayoutAccountEventPayload,
  current: PayoutAccountNoticeContext | undefined,
): PayoutNotice | null {
  if (payload.previousStatus === payload.status) return null;
  const type = NOTICE_OF_STATUS[payload.status];
  if (type === undefined) return null;
  if (current?.status !== payload.status) return null;
  const fields =
    current.status === 'needs_clarification'
      ? [...new Set(current.fields)]
          .filter((field) => field.length > 0)
          .slice(0, MAX_FIELDS)
          .map((field) => field.slice(0, MAX_FIELD_LENGTH))
      : [];
  return {
    userId: payload.userId,
    content: { type, data: { status: current.status, fields } },
  };
}
