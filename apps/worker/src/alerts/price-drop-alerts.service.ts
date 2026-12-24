import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { NotificationDispatcher } from '../notifications/notification-dispatcher.service.js';
import { MarketplaceSettingsService } from '../offers/marketplace-settings.service.js';
import type { SavedCenterNotification } from '../notifications/notifications.repository.js';
import { priceDropData, priceDropOf } from './alert-data.js';
import { AlertsRepository } from './alerts.repository.js';

export type PriceDropResult =
  | { readonly skipped: true; readonly reason: string }
  | { readonly skipped: false; readonly checked: number; readonly alerted: number };

/** Listings whose saved copies can show a price drop (active or reserved). */
const ALERTABLE_STATUSES: ReadonlySet<string> = new Set(['active', 'reserved']);

/**
 * Price-drop alerts on saved listings (Step 13). When a seller lowers the price, everyone who saved
 * the listing gets one in-app alert (`favorite.price_drop`) if the new price is below the price they
 * last knew (at save, or of their previous price-drop alert) and their previous price-drop alert for
 * it is at least `priceDropAlertMinIntervalHours` old (marketplace_settings, admin-editable from
 * Step 20).
 *
 * Favourites are handled in batches, one transaction each (alerts written and favourites updated
 * together). A retry is a no-op for the batches already done: their favourites now remember the
 * alerted price.
 */
@Injectable()
export class PriceDropAlertsService {
  private readonly logger = new Logger('PriceDropAlerts');

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly repository: AlertsRepository,
    private readonly dispatcher: NotificationDispatcher,
    private readonly settings: MarketplaceSettingsService,
  ) {}

  async handle(
    listingId: string,
    payload: Readonly<Record<string, unknown>>,
  ): Promise<PriceDropResult> {
    if (priceDropOf(payload) === null) return { skipped: true, reason: 'price did not go down' };
    // The event only says "the price went down": alert with the current row (events can be late).
    const listing = await this.repository.findListing(listingId);
    if (listing === undefined) return { skipped: true, reason: 'listing gone' };
    const { pricePaise, title } = listing;
    if (!ALERTABLE_STATUSES.has(listing.status) || pricePaise === null || title === null) {
      return { skipped: true, reason: `listing ${listing.status}` };
    }

    const { priceDropAlertMinIntervalHours } = await this.settings.timings();
    let checked = 0;
    let alerted = 0;
    for (let afterUserId: string | null = null; ;) {
      const batch = await this.repository.primary.transaction(async (tx) => {
        const candidates = await this.repository.lockPriceDropBatch(tx, {
          listingId,
          sellerId: listing.sellerId,
          pricePaise,
          afterUserId,
          limit: this.env.PRICE_DROP_ALERT_BATCH_SIZE,
          minIntervalHours: priceDropAlertMinIntervalHours,
        });
        const due = candidates.filter((candidate) => candidate.due);
        const alerts = due.map((candidate) => ({
          userId: candidate.userId,
          type: 'favorite.price_drop' as const,
          data: priceDropData({
            listingId,
            listingTitle: title,
            previousPricePaise: candidate.previousPricePaise,
            pricePaise,
          }),
        }));
        const ids = await this.repository.insertNotifications(tx, alerts);
        const idOf = new Map(ids.map((row) => [row.userId, row.id]));
        const saved = alerts.flatMap((alert): SavedCenterNotification[] => {
          const id = idOf.get(alert.userId);
          return id === undefined
            ? []
            : [{ id, userId: alert.userId, content: { type: alert.type, data: alert.data } }];
        });
        await this.repository.markPriceAlerted(
          tx,
          listingId,
          due.map((candidate) => candidate.userId),
          pricePaise,
        );
        return { candidates, alerted: due.length, saved };
      });
      // After each batch's commit: live unread badges and pushes (Step 16; each push respects the
      // user's "price drops" switch, quiet hours and hourly cap).
      await this.dispatcher.notifySaved(batch.saved);
      checked += batch.candidates.length;
      alerted += batch.alerted;
      if (batch.candidates.length < this.env.PRICE_DROP_ALERT_BATCH_SIZE) break;
      afterUserId = batch.candidates[batch.candidates.length - 1]?.userId ?? null;
    }
    if (alerted > 0) {
      this.logger.log(`Listing ${listingId}: ${String(alerted)} price-drop alerts`);
    }
    return { skipped: false, checked, alerted };
  }
}
