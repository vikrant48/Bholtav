import { Inject, Injectable } from '@nestjs/common';
import type { Listing } from '@bholtav/db';
import {
  hammingDistance64,
  isNewAccount,
  type ListingModerationSignals,
  type ModerationSettings,
} from '@bholtav/validation';
import { ENV, type Env } from '../config/env.js';
import { BannedTermsService, listingTexts } from './banned-terms.service.js';
import {
  type MarketPrice,
  MarketPriceService,
  UNKNOWN_MARKET_PRICE,
} from './market-price.service.js';
import { ModerationRepository } from './moderation.repository.js';

/**
 * `submit`: a listing sent to review (every check). `edit`: an edit of a live listing (the content
 * checks only: banned terms, images, duplicates, price; never the new-account burst).
 */
export type ReviewMode = 'submit' | 'edit';

export interface GatheredSignals {
  readonly signals: ListingModerationSignals;
  /** A photo is still being checked (`moderation_status = pending`): try again later. */
  readonly photosPending: boolean;
}

/** Duplicates kept per review (the case only needs a few examples). */
const MAX_DUPLICATES = 10;
const DAY_MS = 86_400_000;
const NOT_NEW: ListingModerationSignals['newAccount'] = Object.freeze({
  isNew: false,
  listingsLast24h: 0,
});

/**
 * Gathers what automatic moderation looks at for one listing revision (Step 19): banned terms in
 * its texts, its photos' NSFW results, photos (nearly) identical to a photo on another account's
 * listing, the asking price against comparable active listings, and the new-account burst. Runs
 * outside the moderation transaction (OpenSearch and several reads); the caller applies the
 * decision only if the revision is unchanged.
 */
@Injectable()
export class ListingSignalsService {
  constructor(
    private readonly repository: ModerationRepository,
    private readonly bannedTerms: BannedTermsService,
    private readonly marketPrice: MarketPriceService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async gather(
    listing: Listing,
    mode: ReviewMode,
    now: Date,
    settings: ModerationSettings,
  ): Promise<GatheredSignals> {
    const [bannedTerms, photos, price, newAccount] = await Promise.all([
      this.bannedTerms.find(listingTexts(listing)),
      this.repository.photos(listing.id),
      this.price(listing, settings),
      mode === 'submit' ? this.newAccount(listing, now, settings) : NOT_NEW,
    ]);

    const duplicates = new Map<string, ListingModerationSignals['duplicates'][number]>();
    for (const photo of photos) {
      if (photo.phash === null) continue;
      for (const candidate of await this.repository.duplicateCandidates(
        listing.sellerId,
        photo.phash,
      )) {
        const distance = hammingDistance64(photo.phash, candidate.phash);
        if (distance > settings.duplicateImageMaxDistance) continue;
        const key = `${photo.id}:${candidate.otherListingId}`;
        const known = duplicates.get(key);
        if (known === undefined || distance < known.distance) {
          duplicates.set(key, {
            mediaId: photo.id,
            otherListingId: candidate.otherListingId,
            distance,
          });
        }
      }
    }

    return {
      photosPending: photos.some((photo) => photo.moderationStatus === 'pending'),
      signals: {
        bannedTerms,
        // Photos processed before Step 19 have no check: treated as skipped.
        images: photos.map((photo) => ({
          mediaId: photo.id,
          nsfwConfidence: photo.nsfwConfidence,
          status: photo.moderationStatus ?? 'skipped',
        })),
        duplicates: [...duplicates.values()]
          .sort((a, b) => a.distance - b.distance)
          .slice(0, MAX_DUPLICATES),
        price: {
          askingPaise: listing.pricePaise ?? 0,
          medianPaise: price.medianPaise,
          samples: price.samples,
        },
        newAccount,
        reportedAutoHide: false,
        // With a provider configured, a skipped check (a photo processed while it was off) is a gap
        // to review. With none (NSFW checks off on purpose, brief 8.27) skipped photos pass.
        providerRequired: this.env.IMAGE_MODERATION_PROVIDER !== 'none',
      },
    };
  }

  private price(listing: Listing, settings: ModerationSettings): Promise<MarketPrice> {
    if (
      listing.categoryId === null ||
      listing.pricePaise === null ||
      settings.priceBelowMarketRatioBps === 0
    ) {
      return Promise.resolve(UNKNOWN_MARKET_PRICE);
    }
    return this.marketPrice.median({
      listingId: listing.id,
      categoryId: listing.categoryId,
      details: listing.details,
      minSamples: settings.priceMarketMinSamples,
    });
  }

  private async newAccount(
    listing: Listing,
    now: Date,
    settings: ModerationSettings,
  ): Promise<ListingModerationSignals['newAccount']> {
    const activity = await this.repository.sellerActivity(
      listing.sellerId,
      listing.id,
      new Date(now.getTime() - DAY_MS),
    );
    if (activity === undefined) return NOT_NEW;
    return {
      isNew: isNewAccount(activity.accountCreatedAt, now, settings),
      listingsLast24h: activity.otherSubmissions,
    };
  }
}
