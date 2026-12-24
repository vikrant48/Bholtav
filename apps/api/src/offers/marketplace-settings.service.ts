import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type Database,
  eq,
  marketplaceSettings,
  type MarketplaceSettingsRow,
  type Tx,
} from '@bholtav/db';
import {
  type AdminMarketplaceSettings,
  type ClientSettings,
  clientSettingsSchema,
  type MarketplaceSettings,
  marketplaceSettingsSchema,
  type OrderSettings,
} from '@bholtav/validation';
import type { Redis } from 'ioredis';
import { DATABASE } from '../database/database.module.js';
import { REDIS } from '../redis/redis.module.js';
import {
  CLIENT_SETTINGS_CACHE_KEY,
  MARKETPLACE_SETTINGS_CACHE_KEY,
  MARKETPLACE_SETTINGS_CACHE_TTL_SECONDS,
} from './offers.constants.js';

type Executor = Database['primary'] | Tx;

/** The numbers clients may know (the fee and escrow numbers are Step 17's and stay internal). */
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

/** The order numbers (Step 17: fee, escrow and order deadlines). Server-side only. */
export function toOrderSettings(row: MarketplaceSettingsRow): OrderSettings {
  return {
    buyerProtectionFeeBps: row.buyerProtectionFeeBps,
    escrowAutoReleaseHours: row.escrowAutoReleaseHours,
    handoverDays: row.handoverDays,
    meetupConfirmHours: row.meetupConfirmHours,
    meetupDays: row.meetupDays,
  };
}

/** Every editable number (admin panel, Step 20). */
export function toAdminMarketplaceSettings(row: MarketplaceSettingsRow): AdminMarketplaceSettings {
  return {
    ...toMarketplaceSettings(row),
    ...toOrderSettings(row),
    reviewWindowDays: row.reviewWindowDays,
    listingActiveDays: row.listingActiveDays,
    listingRenewWindowDays: row.listingRenewWindowDays,
    savedSearchAlertWindowMinutes: row.savedSearchAlertWindowMinutes,
    priceDropAlertMinIntervalHours: row.priceDropAlertMinIntervalHours,
  };
}

/** What the apps show or compute with (`GET /v1/settings/client`, Step 20). */
export function toClientSettings(row: MarketplaceSettingsRow): ClientSettings {
  return {
    ...toMarketplaceSettings(row),
    ...toOrderSettings(row),
    reviewWindowDays: row.reviewWindowDays,
    listingActiveDays: row.listingActiveDays,
    listingRenewWindowDays: row.listingRenewWindowDays,
  };
}

/** How long listings stay active and when they may be renewed (Step 20: admin-editable). */
export interface ListingTimings {
  readonly listingActiveDays: number;
  readonly listingRenewWindowDays: number;
}

/**
 * The configurable marketplace numbers (brief §8.3, §8.4: stored in the database, never
 * hardcoded): the one row of `marketplace_settings`.
 *
 * - `inTransaction(tx)` reads the row inside a write transaction: every rule check of an offer
 *   change uses the values of that moment.
 * - `current()` is for reads (views, offer state, the public endpoint): cached in Redis for
 *   MARKETPLACE_SETTINGS_CACHE_TTL_SECONDS. Redis problems are logged and treated as a miss.
 */
@Injectable()
export class MarketplaceSettingsService {
  private readonly logger = new Logger(MarketplaceSettingsService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async inTransaction(tx: Tx): Promise<MarketplaceSettings> {
    return toMarketplaceSettings(await this.read(tx));
  }

  /** The order numbers of this moment, inside an order change's transaction. */
  async orderSettingsInTransaction(tx: Tx): Promise<OrderSettings> {
    return toOrderSettings(await this.read(tx));
  }

  /** The order numbers for reads (purchase options): one small row, read uncached. */
  async orderSettings(): Promise<OrderSettings> {
    return toOrderSettings(await this.read(this.database.primary));
  }

  /**
   * Days after completion during which both members may rate an order (Step 18), inside the
   * review's transaction (`executor` = the transaction) or for reads (order views).
   */
  async reviewWindowDays(
    executor: Database['primary'] | Tx = this.database.primary,
  ): Promise<number> {
    return (await this.read(executor)).reviewWindowDays;
  }

  /** The listing timings of this moment (inside a listing change's transaction, or for reads). */
  async listingTimings(executor: Executor = this.database.primary): Promise<ListingTimings> {
    const row = await this.read(executor);
    return {
      listingActiveDays: row.listingActiveDays,
      listingRenewWindowDays: row.listingRenewWindowDays,
    };
  }

  /** The whole row (admin panel), inside the caller's transaction or for reads. */
  async row(executor: Executor = this.database.primary): Promise<MarketplaceSettingsRow> {
    return this.read(executor);
  }

  /** The row locked for an admin change. */
  async lockRow(tx: Tx): Promise<MarketplaceSettingsRow> {
    const [row] = await tx
      .select()
      .from(marketplaceSettings)
      .where(eq(marketplaceSettings.id, 1))
      .for('update');
    if (row === undefined) throw new Error('marketplace_settings has no row');
    return row;
  }

  /** `GET /v1/settings/client`: cached like `current()`. */
  async clientSettings(): Promise<ClientSettings> {
    try {
      const raw = await this.redis.get(CLIENT_SETTINGS_CACHE_KEY);
      if (raw !== null) {
        const parsed = clientSettingsSchema.safeParse(JSON.parse(raw));
        if (parsed.success) return parsed.data;
      }
    } catch (error) {
      this.logger.warn(`Client settings cache read failed: ${(error as Error).message}`);
    }
    const settings = toClientSettings(await this.read(this.database.primary));
    try {
      await this.redis.set(
        CLIENT_SETTINGS_CACHE_KEY,
        JSON.stringify(settings),
        'EX',
        MARKETPLACE_SETTINGS_CACHE_TTL_SECONDS,
      );
    } catch (error) {
      this.logger.warn(`Client settings cache write failed: ${(error as Error).message}`);
    }
    return settings;
  }

  async current(): Promise<MarketplaceSettings> {
    const cached = await this.cached();
    if (cached !== undefined) return cached;
    const settings = toMarketplaceSettings(await this.read(this.database.primary));
    try {
      await this.redis.set(
        MARKETPLACE_SETTINGS_CACHE_KEY,
        JSON.stringify(settings),
        'EX',
        MARKETPLACE_SETTINGS_CACHE_TTL_SECONDS,
      );
    } catch (error) {
      this.logger.warn(`Marketplace settings cache write failed: ${(error as Error).message}`);
    }
    return settings;
  }

  /** Call after changing the settings (admin panel, Step 20). */
  async invalidate(): Promise<void> {
    await this.redis.del(MARKETPLACE_SETTINGS_CACHE_KEY, CLIENT_SETTINGS_CACHE_KEY);
  }

  private async read(executor: Executor): Promise<MarketplaceSettingsRow> {
    const [row] = await executor
      .select()
      .from(marketplaceSettings)
      .where(eq(marketplaceSettings.id, 1));
    // The migration inserts the row and a trigger keeps it: a missing row is a broken database.
    if (row === undefined) throw new Error('marketplace_settings has no row');
    return row;
  }

  private async cached(): Promise<MarketplaceSettings | undefined> {
    let raw: string | null;
    try {
      raw = await this.redis.get(MARKETPLACE_SETTINGS_CACHE_KEY);
    } catch (error) {
      this.logger.warn(`Marketplace settings cache read failed: ${(error as Error).message}`);
      return undefined;
    }
    if (raw === null) return undefined;
    try {
      const parsed = marketplaceSettingsSchema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    } catch {
      // Not JSON: a miss.
    }
    return undefined;
  }
}
