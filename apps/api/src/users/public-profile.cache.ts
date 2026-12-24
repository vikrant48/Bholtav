import { Inject, Injectable, Logger } from '@nestjs/common';
import { type PublicProfile, publicProfileSchema } from '@bholtav/validation';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';
import { PUBLIC_PROFILE_CACHE_TTL_SECONDS, publicProfileCacheKey } from './users.constants.js';

/**
 * Cached public profiles (Step 18), shared by every API instance. A profile edit or account
 * deletion drops the entry; Trust Score changes (worker) show within the TTL. Redis problems are
 * logged and never fail the request (the profile is then read from the database).
 */
@Injectable()
export class PublicProfileCache {
  private readonly logger = new Logger(PublicProfileCache.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async get(userId: string): Promise<PublicProfile | undefined> {
    let raw: string | null;
    try {
      raw = await this.redis.get(publicProfileCacheKey(userId));
    } catch (error) {
      this.logger.warn(`Profile cache read failed: ${(error as Error).message}`);
      return undefined;
    }
    if (raw === null) return undefined;
    try {
      const parsed = publicProfileSchema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    } catch {
      // Not JSON: a miss.
    }
    return undefined;
  }

  async set(profile: PublicProfile): Promise<void> {
    try {
      await this.redis.set(
        publicProfileCacheKey(profile.id),
        JSON.stringify(profile),
        'EX',
        PUBLIC_PROFILE_CACHE_TTL_SECONDS,
      );
    } catch (error) {
      this.logger.warn(`Profile cache write failed: ${(error as Error).message}`);
    }
  }

  /** Call after the profile changed or the account was deleted (after the commit). */
  async invalidate(userId: string): Promise<void> {
    try {
      await this.redis.del(publicProfileCacheKey(userId));
    } catch (error) {
      // The entry expires within PUBLIC_PROFILE_CACHE_TTL_SECONDS anyway.
      this.logger.warn(`Profile cache invalidation failed: ${(error as Error).message}`);
    }
  }
}
