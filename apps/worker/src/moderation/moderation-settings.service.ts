import { Inject, Injectable } from '@nestjs/common';
import { type Database, eq, moderationSettings, type ModerationSettingsRow } from '@bholtav/db';
import type { ModerationSettings } from '@bholtav/validation';
import { DATABASE } from '../database/database.module.js';

/** How long the worker keeps the moderation settings before reading them again (≤ 60 s). */
export const MODERATION_SETTINGS_CACHE_MS = 60_000;

/** The moderation numbers of the settings row. */
export function toModerationSettings(row: ModerationSettingsRow): ModerationSettings {
  return {
    newAccountDays: row.newAccountDays,
    newAccountMaxListingsPerDay: row.newAccountMaxListingsPerDay,
    newAccountMaxActiveListings: row.newAccountMaxActiveListings,
    newAccountBurstReviewAfter: row.newAccountBurstReviewAfter,
    newAccountMaxConversationsPerDay: row.newAccountMaxConversationsPerDay,
    newAccountMaxNegotiationsPerDay: row.newAccountMaxNegotiationsPerDay,
    reportAutoHideThreshold: row.reportAutoHideThreshold,
    priceBelowMarketRatioBps: row.priceBelowMarketRatioBps,
    priceMarketMinSamples: row.priceMarketMinSamples,
    nsfwRejectConfidence: row.nsfwRejectConfidence,
    nsfwReviewConfidence: row.nsfwReviewConfidence,
    duplicateImageMaxDistance: row.duplicateImageMaxDistance,
  };
}

/**
 * The configurable moderation numbers (`moderation_settings`, Step 19; edited in the admin panel
 * from Step 20), read from the database and kept for at most `MODERATION_SETTINGS_CACHE_MS`.
 */
@Injectable()
export class ModerationSettingsService {
  private cached: { readonly settings: ModerationSettings; readonly until: number } | undefined;

  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async get(now = Date.now()): Promise<ModerationSettings> {
    if (this.cached !== undefined && this.cached.until > now) return this.cached.settings;
    const [row] = await this.database.primary
      .select()
      .from(moderationSettings)
      .where(eq(moderationSettings.id, 1));
    // The migration inserts the row: its absence is a broken database.
    if (row === undefined) throw new Error('The moderation_settings row is missing');
    const settings = toModerationSettings(row);
    this.cached = { settings, until: now + MODERATION_SETTINGS_CACHE_MS };
    return settings;
  }
}
