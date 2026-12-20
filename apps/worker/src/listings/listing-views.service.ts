import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  LISTING_VIEWS_FLUSHING_KEY,
  LISTING_VIEWS_LOCK_KEY,
  LISTING_VIEWS_PENDING_KEY,
} from '@bholtav/db';
import { Redis } from 'ioredis';
import { z } from 'zod';
import { REDIS } from '../redis/redis.module.js';
import { ListingsRepository } from './listings.repository.js';

/** Listings updated per statement. */
const VIEWS_PER_UPDATE = 1_000;
/** The flush lock outlives any normal run; a crashed worker's lock frees itself. */
const LOCK_SECONDS = 120;

/** Deletes the lock only if this run still holds it. */
const RELEASE_LOCK = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`;
/** Extends the lock only if this run still holds it (1 if extended). */
const EXTEND_LOCK = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('EXPIRE', KEYS[1], ARGV[2]) end return 0`;

const listingIdSchema = z.uuid();

/**
 * Writes the view counts the API buffers in Redis (a hash listingId → new views) to
 * `listings.view_count`, so a busy listing page never writes to the database on each view.
 *
 * One writer at a time (a lock key, extended before each chunk; a run that lost it stops). The
 * pending hash is renamed to a "flushing" hash first, so views counted meanwhile go to a fresh
 * pending hash. Each chunk's entries are removed from the flushing hash right after its database
 * write, so a run that fails or crashes leaves only unwritten entries behind, and the next run
 * writes those before taking new views. Only a crash between a chunk's write and its removal
 * counts that chunk twice (a rare, harmless overcount).
 */
@Injectable()
export class ListingViewsService {
  private readonly logger = new Logger('ListingViews');

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly listings: ListingsRepository,
  ) {}

  /** Returns how many views were written (0 if another run holds the lock). */
  async flush(): Promise<number> {
    const token = randomUUID();
    const locked = await this.redis.set(LISTING_VIEWS_LOCK_KEY, token, 'EX', LOCK_SECONDS, 'NX');
    if (locked !== 'OK') return 0;
    try {
      let written = 0;
      if ((await this.redis.exists(LISTING_VIEWS_FLUSHING_KEY)) === 1) {
        written += await this.writeFlushing(token);
      }
      if ((await this.redis.exists(LISTING_VIEWS_PENDING_KEY)) === 1) {
        await this.redis.rename(LISTING_VIEWS_PENDING_KEY, LISTING_VIEWS_FLUSHING_KEY);
        written += await this.writeFlushing(token);
      }
      return written;
    } finally {
      await this.redis.eval(RELEASE_LOCK, 1, LISTING_VIEWS_LOCK_KEY, token);
    }
  }

  private async writeFlushing(token: string): Promise<number> {
    const raw = await this.redis.hgetall(LISTING_VIEWS_FLUSHING_KEY);
    const counts: { field: string; id: string; views: number }[] = [];
    for (const [field, value] of Object.entries(raw)) {
      const views = Number(value);
      // The API only writes listing IDs and positive counts; anything else is dropped below.
      if (listingIdSchema.safeParse(field).success && Number.isSafeInteger(views) && views > 0) {
        counts.push({ field, id: field.toLowerCase(), views });
      } else {
        this.logger.warn(`Skipped invalid view count entry ${JSON.stringify([field, value])}`);
      }
    }
    let written = 0;
    for (let start = 0; start < counts.length; start += VIEWS_PER_UPDATE) {
      const extended = await this.redis.eval(
        EXTEND_LOCK,
        1,
        LISTING_VIEWS_LOCK_KEY,
        token,
        String(LOCK_SECONDS),
      );
      if (extended !== 1) throw new Error('Lost the view flush lock; another run continues');
      const chunk = counts.slice(start, start + VIEWS_PER_UPDATE);
      await this.listings.addViews(chunk.map((entry) => [entry.id, entry.views] as const));
      await this.redis.hdel(LISTING_VIEWS_FLUSHING_KEY, ...chunk.map((entry) => entry.field));
      written += chunk.reduce((sum, entry) => sum + entry.views, 0);
    }
    // Whatever is left is invalid.
    await this.redis.del(LISTING_VIEWS_FLUSHING_KEY);
    return written;
  }
}
