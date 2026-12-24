import { Injectable, Logger } from '@nestjs/common';
import {
  enqueueListingEvent,
  enqueueModerationEvent,
  type Listing,
  ListingOutboxEvent,
  ModerationOutboxEvent,
  type Tx,
} from '@bholtav/db';
import {
  decideListingModeration,
  type ListingModerationDecision,
  type ModerationReason,
  type SellerModerationReason,
} from '@bholtav/validation';
import { ListingSignalsService, type ReviewMode } from '../moderation/listing-signals.service.js';
import { ModerationSettingsService } from '../moderation/moderation-settings.service.js';
import { ModerationRepository } from '../moderation/moderation.repository.js';
import { MarketplaceSettingsService } from '../offers/marketplace-settings.service.js';
import { ListingCache } from './listing-cache.js';
import { type ListingRejectionReason, reviewListing } from './listing-review.js';
import { ListingsRepository } from './listings.repository.js';

export type ModerationOutcome =
  | { readonly outcome: 'approved'; readonly expiresAt: Date }
  | {
      readonly outcome: 'rejected';
      readonly reason: ListingRejectionReason | SellerModerationReason;
    }
  /** Uncertain (Step 19): kept in (or sent back to) `pending_review` with a moderator case. */
  | { readonly outcome: 'held'; readonly caseId: string }
  /** Re-moderation of an edit found nothing new: the listing stays live. */
  | { readonly outcome: 'unchanged' }
  /**
   * Nothing to do: not waiting for review any more (handled before, withdrawn or deleted), waiting
   * for a moderator, or an edit that changed nothing moderation looks at.
   */
  | { readonly outcome: 'skipped' };

/** A listing photo is still being checked: the job retries later (`attempts` in the processor). */
export class PhotosNotCheckedError extends Error {
  constructor(listingId: string) {
    super(`Listing ${listingId}: a photo is still being checked`);
  }
}

/** Edited fields that make a live listing go through the content checks again (Step 19). */
export const REMODERATED_FIELDS: ReadonlySet<string> = new Set([
  'title',
  'description',
  'reasonForSelling',
  'details',
  'photoIds',
  'pricePaise',
  'categoryId',
]);

const DAY_MS = 24 * 3600_000;
/** A listing still waiting this long has lost its moderation job; the sweep reviews it. */
export const STUCK_REVIEW_AFTER_MS = 15 * 60_000;
/** Listings the sweep reviews per run (the next run continues). */
const STUCK_REVIEW_BATCH = 100;
/** Times a review starts over when the listing changed while its signals were gathered. */
const MAX_REVISION_RETRIES = 3;

const SKIPPED: ModerationOutcome = { outcome: 'skipped' };
/** Marker: the listing changed while the signals were gathered; gather them again. */
const CHANGED = Symbol('changed');

function sameRevision(a: Listing, b: Listing): boolean {
  return a.updatedAt.getTime() === b.updatedAt.getTime();
}

function reasonKey(reason: ModerationReason): string {
  return `${reason.code}|${reason.detail ?? ''}`;
}

/**
 * Automatic moderation (Steps 8 and 19).
 *
 * Submitted listings (`listing.submitted`): `pending_review` → the basic checks
 * (`reviewListing`), then the content and fraud checks (`decideListingModeration`):
 * - approve → `active` (published);
 * - reject (clear violation) → `rejected` with a category-level reason the seller sees, an alert
 *   (from the `listing.rejected` event) and a resolved case for moderators;
 * - review (uncertain) → stays `pending_review` with an open `listing_review` case.
 *
 * Edits of live listings (`listing.updated` with content fields): the content checks run again;
 * a clear violation rejects the listing, an uncertain finding sends it back to `pending_review`
 * (hidden from buyers and search) with a case. Findings a moderator already approved for the
 * listing do not send it back.
 *
 * Signals are gathered outside the transaction (OpenSearch, several reads); the decision is applied
 * under the listing lock only if the listing is still the revision that was checked. Idempotent: a
 * re-run finds the listing decided (no longer pending, or held with an open case) and does nothing.
 */
@Injectable()
export class ListingModerationService {
  private readonly logger = new Logger('ListingModeration');

  constructor(
    private readonly listings: ListingsRepository,
    private readonly cache: ListingCache,
    private readonly signals: ListingSignalsService,
    private readonly settings: ModerationSettingsService,
    private readonly cases: ModerationRepository,
    private readonly marketplace: MarketplaceSettingsService,
  ) {}

  /**
   * Reviews listings whose moderation job was lost or gave up (e.g. a long Redis or database
   * outage), so no listing waits for review forever. Returns how many were reviewed.
   */
  async reviewStuck(now = new Date()): Promise<number> {
    const ids = await this.listings.stuckInReview(
      new Date(now.getTime() - STUCK_REVIEW_AFTER_MS),
      STUCK_REVIEW_BATCH,
    );
    let reviewed = 0;
    for (const id of ids) {
      if ((await this.moderate(id, now)).outcome !== 'skipped') reviewed += 1;
    }
    if (reviewed > 0) this.logger.warn(`Reviewed ${String(reviewed)} listings stuck in review`);
    return reviewed;
  }

  /**
   * Reviews a submitted listing. `finalAttempt` false: a photo still being checked throws
   * `PhotosNotCheckedError` (the job retries); on the final attempt it counts as an incomplete
   * check (moderator review).
   */
  async moderate(
    listingId: string,
    now = new Date(),
    { finalAttempt = true }: { readonly finalAttempt?: boolean } = {},
  ): Promise<ModerationOutcome> {
    for (let attempt = 0; attempt < MAX_REVISION_RETRIES; attempt += 1) {
      const snapshot = await this.listings.find(listingId);
      if (snapshot?.status !== 'pending_review') return this.done(listingId, SKIPPED);
      if (await this.cases.hasOpenListingCase(this.listings.primary, listingId)) {
        return this.done(listingId, SKIPPED);
      }
      const decision = await this.decide(snapshot, 'submit', now, finalAttempt);
      // Admin-editable from Step 20 (was LISTING_ACTIVE_DAYS).
      const { listingActiveDays } = await this.marketplace.timings();

      const outcome = await this.listings.primary.transaction(
        async (tx): Promise<ModerationOutcome | typeof CHANGED> => {
          const subject = await this.listings.lockForReview(tx, listingId);
          if (subject?.listing.status !== 'pending_review') return SKIPPED;
          const current = subject.listing;
          if (!sameRevision(current, snapshot)) return CHANGED;
          if (await this.cases.hasOpenListingCase(tx, listingId)) return SKIPPED;

          const basic = reviewListing(subject, now);
          if (basic !== null) return this.reject(tx, current, basic, []);
          if (decision.outcome === 'reject') {
            return this.reject(
              tx,
              current,
              decision.sellerReason ?? 'moderation.other',
              decision.reasons,
            );
          }
          if (decision.outcome === 'review') return this.hold(tx, current, decision.reasons);

          const expiresAt = new Date(now.getTime() + listingActiveDays * DAY_MS);
          const listing = await this.listings.update(tx, listingId, {
            status: 'active',
            rejectionReason: null,
            publishedAt: current.publishedAt ?? now,
            expiresAt,
          });
          await enqueueListingEvent(tx, ListingOutboxEvent.Published, listing, current.status, {
            expiresAt: expiresAt.toISOString(),
          });
          return { outcome: 'approved', expiresAt };
        },
      );
      if (outcome !== CHANGED) return this.done(listingId, outcome);
    }
    // Edited again and again meanwhile: the stuck sweep (or the next submit) reviews it.
    return this.done(listingId, SKIPPED);
  }

  /**
   * Re-moderates a live listing after an edit (`listing.updated`): only when the edit touched a
   * field moderation looks at (`REMODERATED_FIELDS`) and the listing is still active.
   */
  async remoderate(
    listingId: string,
    payload: Readonly<Record<string, unknown>>,
    now = new Date(),
    { finalAttempt = true }: { readonly finalAttempt?: boolean } = {},
  ): Promise<ModerationOutcome> {
    const fields = Array.isArray(payload['fields']) ? (payload['fields'] as unknown[]) : [];
    const touched = fields.some(
      (field) => typeof field === 'string' && REMODERATED_FIELDS.has(field),
    );
    if (payload['status'] !== 'active' || !touched) return SKIPPED;

    const snapshot = await this.listings.find(listingId);
    if (snapshot?.status !== 'active') return SKIPPED;
    const decision = await this.withoutApproved(
      listingId,
      await this.decide(snapshot, 'edit', now, finalAttempt),
    );
    if (decision.outcome === 'approve') return { outcome: 'unchanged' };

    const outcome = await this.listings.primary.transaction(
      async (tx): Promise<ModerationOutcome> => {
        const current = await this.listings.lock(tx, listingId);
        // Changed again meanwhile: that edit's own event checks the newer revision.
        if (current?.status !== 'active' || !sameRevision(current, snapshot)) return SKIPPED;
        if (decision.outcome === 'reject') {
          return this.reject(
            tx,
            current,
            decision.sellerReason ?? 'moderation.other',
            decision.reasons,
          );
        }
        const held = await this.hold(tx, current, decision.reasons);
        const listing = await this.listings.update(tx, listingId, {
          status: 'pending_review',
          rejectionReason: null,
        });
        // Search drops it (the indexer reads the row); no content field changed here.
        await enqueueListingEvent(tx, ListingOutboxEvent.Updated, listing, current.status, {
          fields: ['status'],
          reason: 'moderation_review',
          previousPricePaise: current.pricePaise,
          pricePaise: listing.pricePaise,
        });
        return held;
      },
    );
    return this.done(listingId, outcome);
  }

  /** Gathers the signals of a revision and decides (outside any transaction). */
  private async decide(
    listing: Listing,
    mode: ReviewMode,
    now: Date,
    finalAttempt: boolean,
  ): Promise<ListingModerationDecision> {
    const settings = await this.settings.get();
    const gathered = await this.signals.gather(listing, mode, now, settings);
    if (gathered.photosPending && !finalAttempt) throw new PhotosNotCheckedError(listing.id);
    return decideListingModeration(gathered.signals, settings);
  }

  /** Drops review findings a moderator already approved for this listing (edits only). */
  private async withoutApproved(
    listingId: string,
    decision: ListingModerationDecision,
  ): Promise<ListingModerationDecision> {
    if (decision.outcome !== 'review') return decision;
    const approved = new Set((await this.cases.approvedReasons(listingId)).map(reasonKey));
    if (approved.size === 0) return decision;
    const reasons = decision.reasons.filter((reason) => !approved.has(reasonKey(reason)));
    return reasons.length === 0
      ? { outcome: 'approve', reasons: [], sellerReason: null }
      : { ...decision, reasons };
  }

  private async reject(
    tx: Tx,
    current: Listing,
    reason: ListingRejectionReason | SellerModerationReason,
    reasons: readonly ModerationReason[],
  ): Promise<ModerationOutcome> {
    const listing = await this.listings.update(tx, current.id, {
      status: 'rejected',
      rejectionReason: reason,
    });
    if (reasons.length > 0) {
      await this.cases.insertResolvedCase(tx, current.id, reasons, 'rejected');
    }
    await enqueueListingEvent(tx, ListingOutboxEvent.Rejected, listing, current.status, { reason });
    return { outcome: 'rejected', reason };
  }

  /** Opens the listing's review case (or adds to it). The caller keeps / puts it in review. */
  private async hold(
    tx: Tx,
    listing: Listing,
    reasons: readonly ModerationReason[],
  ): Promise<ModerationOutcome> {
    const opened = await this.cases.openListingCase(tx, 'listing_review', listing.id, reasons);
    if (opened.created) {
      await enqueueModerationEvent(tx, ModerationOutboxEvent.CaseOpened, {
        caseId: opened.id,
        kind: 'listing_review',
        listingId: listing.id,
        userId: null,
      });
    }
    return { outcome: 'held', caseId: opened.id };
  }

  private async done(listingId: string, outcome: ModerationOutcome): Promise<ModerationOutcome> {
    if (outcome.outcome !== 'skipped' && outcome.outcome !== 'unchanged') {
      await this.cache.invalidate([listingId]);
      this.logger.log(
        `Listing ${listingId} ${outcome.outcome}` +
          (outcome.outcome === 'rejected' ? ` (${outcome.reason})` : ''),
      );
    }
    return outcome;
  }
}
