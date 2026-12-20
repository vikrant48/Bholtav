import { Injectable, Logger } from '@nestjs/common';
import { enqueueListingEvent, ListingOutboxEvent } from '@bholtav/db';
import { ListingCache } from './listing-cache.js';
import { ListingsRepository } from './listings.repository.js';

/** Listings expired per transaction. */
export const EXPIRY_BATCH_SIZE = 200;
/** Batches per run (the next run continues), so one job stays short. */
const MAX_BATCHES_PER_RUN = 50;

/** Ends active listings whose time ran out: `active` → `expired` (the seller can renew them). */
@Injectable()
export class ListingExpiryService {
  private readonly logger = new Logger('ListingExpiry');

  constructor(
    private readonly listings: ListingsRepository,
    private readonly cache: ListingCache,
  ) {}

  /** Returns how many listings expired. */
  async expireDue(now = new Date()): Promise<number> {
    let total = 0;
    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch += 1) {
      const expired = await this.listings.primary.transaction(async (tx) => {
        const due = await this.listings.lockDueToExpire(tx, now, EXPIRY_BATCH_SIZE);
        for (const current of due) {
          const listing = await this.listings.update(tx, current.id, { status: 'expired' });
          await enqueueListingEvent(tx, ListingOutboxEvent.Expired, listing, current.status);
        }
        return due.map((listing) => listing.id);
      });
      await this.cache.invalidate(expired);
      total += expired.length;
      if (expired.length < EXPIRY_BATCH_SIZE) break;
    }
    if (total > 0) this.logger.log(`Expired ${String(total)} listings`);
    return total;
  }
}
