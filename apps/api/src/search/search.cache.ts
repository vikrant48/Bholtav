import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { z } from 'zod';
import { ENV, type Env } from '../config/env.js';
import { REDIS } from '../redis/redis.module.js';

/** Window in which repeated searches count towards "popular". */
const POPULARITY_WINDOW_SECONDS = 5 * 60;

/** Bump when the cached shape changes, so old entries are never read. */
const CACHE_VERSION = 1;

/**
 * Redis cache of search results and home feeds, shared by every API instance. Results stay for
 * SEARCH_CACHE_TTL_SECONDS: new and sold listings show up within that time. Only popular
 * searches are stored (asked SEARCH_CACHE_MIN_HITS times within 5 minutes), so one-off searches
 * do not fill Redis. Redis problems are logged and never fail a search.
 *
 * Keys hash the normalised request (with the position already rounded to ~1 km), never anything
 * that identifies the user.
 */
@Injectable()
export class SearchCache {
  private readonly logger = new Logger(SearchCache.name);

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  get enabled(): boolean {
    return this.env.SEARCH_CACHE_TTL_SECONDS > 0;
  }

  /** Stable key for a request description (object keys are sorted). */
  key(kind: 'search' | 'feed', request: unknown): string {
    const digest = createHash('sha256').update(stableJson(request)).digest('base64url');
    return `search:cache:v${String(CACHE_VERSION)}:${kind}:${this.env.OPENSEARCH_INDEX_PREFIX}:${digest}`;
  }

  async get<T extends z.ZodType>(key: string, schema: T): Promise<z.output<T> | undefined> {
    if (!this.enabled) return undefined;
    let raw: string | null;
    try {
      raw = await this.redis.get(key);
    } catch (error) {
      this.logger.warn(`Search cache read failed: ${(error as Error).message}`);
      return undefined;
    }
    if (raw === null) return undefined;
    try {
      const parsed = schema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    } catch {
      // Not JSON: a miss.
    }
    return undefined;
  }

  /**
   * Stores a result. With `onlyIfPopular`, only once the same request was made often enough
   * recently (the home feed is always popular: every app start asks for it).
   */
  async set(key: string, value: unknown, options: { onlyIfPopular: boolean }): Promise<void> {
    if (!this.enabled) return;
    try {
      if (options.onlyIfPopular && this.env.SEARCH_CACHE_MIN_HITS > 1) {
        const counter = `${key}:hits`;
        const [[, hits] = [null, 0]] = (await this.redis
          .multi()
          .incr(counter)
          .expire(counter, POPULARITY_WINDOW_SECONDS, 'NX')
          .exec()) ?? [[null, 0]];
        if (Number(hits) < this.env.SEARCH_CACHE_MIN_HITS) return;
      }
      await this.redis.set(key, JSON.stringify(value), 'EX', this.env.SEARCH_CACHE_TTL_SECONDS);
    } catch (error) {
      this.logger.warn(`Search cache write failed: ${(error as Error).message}`);
    }
  }
}

/** JSON with object keys sorted, so equal requests give equal keys. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === 'object' && item !== null && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item as Record<string, unknown>)
            .filter(([, entry]) => entry !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : item,
  );
}
