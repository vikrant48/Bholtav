/** How long a public profile stays cached in Redis (profile edits and deletion drop it at once). */
export const PUBLIC_PROFILE_CACHE_TTL_SECONDS = 300;

/** Redis key of a cached public profile (the client adds `REDIS_KEY_PREFIX`). */
export function publicProfileCacheKey(userId: string): string {
  return `public-profile:${userId}`;
}
