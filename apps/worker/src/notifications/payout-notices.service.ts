import { Injectable } from '@nestjs/common';
import type { PayoutAccountEventPayload } from '@bholtav/db';
import { NotificationDispatcher } from './notification-dispatcher.service.js';
import { NotificationsRepository } from './notifications.repository.js';
import { payoutNotice } from './payout-notifications.js';

/**
 * `payout_account.updated` outbox events → the seller's `payout.activated` /
 * `payout.needs_clarification` notice (Step 20): a notification center row + push (category
 * `orders`, opens the Secure Pay settings). Once per status change: only changes notify
 * (`payoutNotice`), and the row's dedupe key is the outbox event ID, the seller and the type, so a
 * redelivered event never notifies twice.
 */
@Injectable()
export class PayoutNoticesService {
  constructor(
    private readonly repository: NotificationsRepository,
    private readonly dispatcher: NotificationDispatcher,
  ) {}

  /** Returns how many notifications the event led to (0 or 1). */
  async handle(eventId: string, payload: PayoutAccountEventPayload): Promise<number> {
    if (payload.previousStatus === payload.status) return 0;
    const notice = payoutNotice(payload, await this.repository.payoutAccountNotice(payload.userId));
    if (notice === null) return 0;
    const saved = await this.dispatcher.notify([
      {
        userId: notice.userId,
        content: notice.content,
        dedupeKey: `${eventId}:${notice.userId}:${notice.content.type}`,
      },
    ]);
    return saved.length;
  }
}
