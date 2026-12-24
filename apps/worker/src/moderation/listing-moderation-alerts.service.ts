import { Injectable } from '@nestjs/common';
import { ListingOutboxEvent, type OutboxEventMessage } from '@bholtav/db';
import type { NotificationContent } from '@bholtav/validation';
import { NotificationDispatcher } from '../notifications/notification-dispatcher.service.js';
import { ModerationRepository } from './moderation.repository.js';

/** The listing events the moderation alerts queue handles (routes in outbox.routes.ts). */
export const MODERATION_ALERT_EVENT_TYPES: readonly string[] = [
  ListingOutboxEvent.Rejected,
  ListingOutboxEvent.Removed,
  ListingOutboxEvent.Archived,
];

type AlertType = Extract<NotificationContent['type'], 'listing.rejected' | 'listing.removed'>;

/** The alert an event leads to: by the status the event recorded (null: none). */
export function moderationAlertType(
  eventType: string,
  payload: Readonly<Record<string, unknown>>,
): AlertType | null {
  const status = payload['status'];
  if (eventType === ListingOutboxEvent.Rejected && status === 'rejected') return 'listing.rejected';
  // `listing.archived` is the seller deleting a listing; it alerts only if the row was removed.
  if (
    (eventType === ListingOutboxEvent.Removed || eventType === ListingOutboxEvent.Archived) &&
    status === 'removed'
  ) {
    return 'listing.removed';
  }
  return null;
}

/**
 * Tells sellers that moderation rejected or removed their listing (Step 19): a `listing.rejected` /
 * `listing.removed` notification (category `listings`) that opens My listings. The reason is the
 * category-level code the seller sees (`moderation.*`, or a `listing.rejected.*` basic check),
 * never the matched word or a detection score. Nothing is sent when the listing has moved on
 * meanwhile (fixed and published again). Each event notifies once (dedupe key: event + seller).
 */
@Injectable()
export class ListingModerationAlertsService {
  constructor(
    private readonly repository: ModerationRepository,
    private readonly dispatcher: NotificationDispatcher,
  ) {}

  async handle(
    event: Pick<OutboxEventMessage, 'id' | 'eventType' | 'aggregateId' | 'payload'>,
  ): Promise<number> {
    if (!MODERATION_ALERT_EVENT_TYPES.includes(event.eventType)) {
      throw new Error(`Unknown moderation alert event ${event.eventType}`);
    }
    const type = moderationAlertType(event.eventType, event.payload);
    if (type === null) return 0;
    const listing = await this.repository.listingAlertContext(event.aggregateId);
    const expected = type === 'listing.rejected' ? 'rejected' : 'removed';
    if (listing?.status !== expected) return 0;

    const payloadReason = event.payload['reason'];
    const reason =
      typeof payloadReason === 'string'
        ? payloadReason
        : (listing.rejectionReason ?? 'moderation.other');
    const saved = await this.dispatcher.notify([
      {
        userId: listing.sellerId,
        content: {
          type,
          data: { listingId: event.aggregateId, listingTitle: listing.title, reason },
        },
        dedupeKey: `${event.id}:${listing.sellerId}:${type}`,
      },
    ]);
    return saved.length;
  }
}
