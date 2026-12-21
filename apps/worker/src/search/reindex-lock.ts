import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';

/** A crashed run's lock frees itself; a live run extends it before each batch. */
export const REINDEX_LOCK_SECONDS = 300;

const RELEASE_LOCK = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`;
const EXTEND_LOCK = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('EXPIRE', KEYS[1], ARGV[2]) end return 0`;

/** A held reindex lock (one rebuild of an index family at a time). */
export interface ReindexLock {
  /** Extends the lock; throws when another run took it over (this run must stop). */
  extend(): Promise<void>;
  /** Releases the lock if this run still holds it. */
  release(): Promise<void>;
}

/** Takes the Redis lock `key`, or returns undefined when another run holds it. */
export async function acquireReindexLock(
  redis: Redis,
  key: string,
): Promise<ReindexLock | undefined> {
  const token = randomUUID();
  if ((await redis.set(key, token, 'EX', REINDEX_LOCK_SECONDS, 'NX')) !== 'OK') return undefined;
  return {
    async extend() {
      const extended = await redis.eval(EXTEND_LOCK, 1, key, token, String(REINDEX_LOCK_SECONDS));
      if (extended !== 1) throw new Error('Lost the reindex lock; another run continues');
    },
    async release() {
      await redis.eval(RELEASE_LOCK, 1, key, token);
    },
  };
}
