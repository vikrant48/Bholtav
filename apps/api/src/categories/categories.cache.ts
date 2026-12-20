import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { REDIS } from '../redis/redis.module.js';
import { type CategoryRecord, categoryRecordSchema } from './category-catalog.js';

/** Bump when CategoryRecord changes shape, so old entries are ignored. */
const CACHE_KEY = 'categories:v1:active';
/** Category changes (seed, later the admin panel) show within this time even without invalidate(). */
export const CATEGORY_CACHE_TTL_SECONDS = 600;

const cachedSchema = z.array(categoryRecordSchema);

/**
 * Redis cache of the active categories, shared by every API instance. Redis problems are logged
 * and treated as a miss: categories are then read from the database.
 */
@Injectable()
export class CategoriesCache {
  private readonly logger = new Logger(CategoriesCache.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async get(): Promise<CategoryRecord[] | undefined> {
    let raw: string | null;
    try {
      raw = await this.redis.get(CACHE_KEY);
    } catch (error) {
      this.logger.warn(`Category cache read failed: ${(error as Error).message}`);
      return undefined;
    }
    if (raw === null) return undefined;
    try {
      const parsed = cachedSchema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    } catch {
      // Not JSON: treated as a miss below.
    }
    this.logger.warn('Category cache entry is malformed; reloading from the database');
    return undefined;
  }

  async set(records: readonly CategoryRecord[]): Promise<void> {
    try {
      await this.redis.set(CACHE_KEY, JSON.stringify(records), 'EX', CATEGORY_CACHE_TTL_SECONDS);
    } catch (error) {
      this.logger.warn(`Category cache write failed: ${(error as Error).message}`);
    }
  }

  /** Call after changing categories (admin panel, Step 20). */
  async invalidate(): Promise<void> {
    await this.redis.del(CACHE_KEY);
  }
}
