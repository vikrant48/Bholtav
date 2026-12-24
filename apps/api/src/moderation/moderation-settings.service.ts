import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type Database,
  eq,
  moderationSettings,
  type ModerationSettingsRow,
  type Tx,
} from '@bholtav/db';
import { type ModerationSettings, moderationSettingsSchema } from '@bholtav/validation';
import type { Redis } from 'ioredis';
import { DATABASE } from '../database/database.module.js';
import { REDIS } from '../redis/redis.module.js';
import {
  MODERATION_SETTINGS_CACHE_KEY,
  MODERATION_SETTINGS_CACHE_TTL_SECONDS,
} from './moderation.constants.js';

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
 * The configurable moderation numbers (Step 19, user decision: stored in the database, editable in
 * the admin panel in Step 20): the one row of `moderation_settings`, cached in Redis for at most
 * MODERATION_SETTINGS_CACHE_TTL_SECONDS. Redis problems are logged and treated as a miss.
 */
@Injectable()
export class ModerationSettingsService {
  private readonly logger = new Logger(ModerationSettingsService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** The values of this moment, inside a write transaction. */
  async inTransaction(tx: Tx): Promise<ModerationSettings> {
    return toModerationSettings(await this.read(tx));
  }

  async current(): Promise<ModerationSettings> {
    const cached = await this.cached();
    if (cached !== undefined) return cached;
    const settings = toModerationSettings(await this.read(this.database.primary));
    try {
      await this.redis.set(
        MODERATION_SETTINGS_CACHE_KEY,
        JSON.stringify(settings),
        'EX',
        MODERATION_SETTINGS_CACHE_TTL_SECONDS,
      );
    } catch (error) {
      this.logger.warn(`Moderation settings cache write failed: ${(error as Error).message}`);
    }
    return settings;
  }

  /** Call after changing the settings (admin panel, Step 20). */
  async invalidate(): Promise<void> {
    await this.redis.del(MODERATION_SETTINGS_CACHE_KEY);
  }

  private async read(executor: Database['primary'] | Tx): Promise<ModerationSettingsRow> {
    const [row] = await executor
      .select()
      .from(moderationSettings)
      .where(eq(moderationSettings.id, 1));
    // The migration inserts the row (and `pnpm db:seed-moderation` makes sure it exists).
    if (row === undefined) throw new Error('moderation_settings has no row');
    return row;
  }

  private async cached(): Promise<ModerationSettings | undefined> {
    let raw: string | null;
    try {
      raw = await this.redis.get(MODERATION_SETTINGS_CACHE_KEY);
    } catch (error) {
      this.logger.warn(`Moderation settings cache read failed: ${(error as Error).message}`);
      return undefined;
    }
    if (raw === null) return undefined;
    try {
      const parsed = moderationSettingsSchema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    } catch {
      // Not JSON: a miss.
    }
    return undefined;
  }
}
