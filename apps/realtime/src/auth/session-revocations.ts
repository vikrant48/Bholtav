import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';

/** Redis is unreachable: the caller fails closed (refuses the socket or the event). */
export class SessionCheckUnavailableError extends Error {}

/**
 * The signed-out sessions the API lists in Redis until their access tokens have expired
 * (apps/api/src/auth/session-revocations.ts: key `revoked-session:<sessionId>` under the shared
 * REDIS_KEY_PREFIX). Read only: the API writes them.
 */
@Injectable()
export class SessionRevocations {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** @throws SessionCheckUnavailableError when Redis cannot answer (fail closed). */
  async isRevoked(sessionId: string): Promise<boolean> {
    try {
      return (await this.redis.exists(revokedSessionKey(sessionId))) === 1;
    } catch {
      throw new SessionCheckUnavailableError();
    }
  }
}

/** Same key as the API (without the prefix, which the Redis client adds). */
export function revokedSessionKey(sessionId: string): string {
  return `revoked-session:${sessionId}`;
}
