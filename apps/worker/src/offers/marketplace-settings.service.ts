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
 * The configurable marketplace numbers (`marketplace_settings`, brief §8.3/§8.4), read from the
 * database and kept for at most `SETTINGS_CACHE_MS`. The worker only needs them for the members'
 * views (`maxProposals`, allowed actions) and, from Step 17, for the order deadlines the worker sets
 * (`orders()`). Other deadlines are stored on the rows when they are made.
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
