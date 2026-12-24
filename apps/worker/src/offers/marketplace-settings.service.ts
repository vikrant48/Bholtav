import { Inject, Injectable } from '@nestjs/common';
import { type Database, eq, marketplaceSettings, type MarketplaceSettingsRow } from '@bholtav/db';
import type { MarketplaceSettings, OrderSettings } from '@bholtav/validation';
import { DATABASE } from '../database/database.module.js';

/** How long the worker keeps the settings before reading them again (brief: ≤ 60 s). */
export const SETTINGS_CACHE_MS = 60_000;

/** The bargaining numbers of the settings row. */
export function toMarketplaceSettings(row: MarketplaceSettingsRow): MarketplaceSettings {
  return {
    minOfferPercent: row.minOfferPercent,
    maxBuyerProposals: row.maxBuyerProposals,
    offerExpiryHours: row.offerExpiryHours,
    reservationHours: row.reservationHours,
    negotiationCooldownHours: row.negotiationCooldownHours,
    maxNegotiationsPerWindow: row.maxNegotiationsPerWindow,
    negotiationWindowDays: row.negotiationWindowDays,
  };
}

/** The order numbers of the settings row (Step 17): fee, escrow and meetup deadlines. */
export function toOrderSettings(row: MarketplaceSettingsRow): OrderSettings {
  return {
    buyerProtectionFeeBps: row.buyerProtectionFeeBps,
    escrowAutoReleaseHours: row.escrowAutoReleaseHours,
    handoverDays: row.handoverDays,
    meetupConfirmHours: row.meetupConfirmHours,
    meetupDays: row.meetupDays,
  };
}

/**
 * The listing and alert timings of the settings row (Step 20; environment variables before:
 * LISTING_ACTIVE_DAYS, SAVED_SEARCH_ALERT_WINDOW_MINUTES, PRICE_DROP_ALERT_MIN_INTERVAL_HOURS).
 */
export interface ListingAlertTimings {
  /** Days a listing stays active after it is approved or renewed. */
  readonly listingActiveDays: number;
  /** At most one "new matches" alert per saved search per this many minutes. */
  readonly savedSearchAlertWindowMinutes: number;
  /** At most one price-drop alert per saved listing per this many hours. */
  readonly priceDropAlertMinIntervalHours: number;
}

export function toListingAlertTimings(row: MarketplaceSettingsRow): ListingAlertTimings {
  return {
    listingActiveDays: row.listingActiveDays,
    savedSearchAlertWindowMinutes: row.savedSearchAlertWindowMinutes,
    priceDropAlertMinIntervalHours: row.priceDropAlertMinIntervalHours,
  };
}

/**
 * The configurable marketplace numbers (`marketplace_settings`, brief §8.3/§8.4), read from the
 * database and kept for at most `SETTINGS_CACHE_MS`. The worker only needs them for the members'
 * views (`maxProposals`, allowed actions) and, from Step 17, for the order deadlines the worker sets
 * (`orders()`), and from Step 20 for the listing and alert timings (`timings()`). Admins edit
 * the row in the admin panel; a change reaches the worker within `SETTINGS_CACHE_MS`. Other
 * deadlines are stored on the rows when they are made.
 */
@Injectable()
export class MarketplaceSettingsService {
  private cached: { readonly row: MarketplaceSettingsRow; readonly until: number } | undefined;

  constructor(@Inject(DATABASE) private readonly database: Database) {}

  /** The bargaining numbers. */
  async get(now = Date.now()): Promise<MarketplaceSettings> {
    return toMarketplaceSettings(await this.row(now));
  }

  /** The order numbers (Step 17). */
  async orders(now = Date.now()): Promise<OrderSettings> {
    return toOrderSettings(await this.row(now));
  }

  /** The listing and alert timings (Step 20). */
  async timings(now = Date.now()): Promise<ListingAlertTimings> {
    return toListingAlertTimings(await this.row(now));
  }

  private async row(now: number): Promise<MarketplaceSettingsRow> {
    if (this.cached !== undefined && this.cached.until > now) return this.cached.row;
    const [row] = await this.database.primary
      .select()
      .from(marketplaceSettings)
      .where(eq(marketplaceSettings.id, 1));
    // The migration inserts the row and a trigger keeps it: its absence is a broken database.
    if (row === undefined) throw new Error('The marketplace_settings row is missing');
    this.cached = { row, until: now + SETTINGS_CACHE_MS };
    return row;
  }
}
