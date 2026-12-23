import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env.js';
import { REDIS } from '../redis/redis.module.js';

/** Redis is unreachable: typing events are refused (fail closed). */
export class RateLimitUnavailableError extends Error {}

/** Redis key of one user's typing events in one second. */
export function typingRateLimitKey(userId: string, epochSecond: number): string {
  return `rl:chat-typing:${userId}:${String(epochSecond)}`;
}

/**
 * At most TYPING_EVENTS_PER_SECOND typing events per user per second, over all of the user's
 * sockets and every realtime instance (a Redis fixed window, like the API's rate limits).
 */
@Injectable()
export class TypingRateLimiter {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** True when the event is allowed. @throws RateLimitUnavailableError */
  async allow(userId: string, now = Date.now()): Promise<boolean> {
    const key = typingRateLimitKey(userId, Math.floor(now / 1000));
    let count: number;
    try {
      const results = await this.redis.multi().incr(key).expire(key, 2).exec();
      const incr = results?.[0];
      if (incr === undefined || incr[0] !== null || typeof incr[1] !== 'number') {
        throw new Error('INCR failed');
      }
      count = incr[1];
    } catch {
      throw new RateLimitUnavailableError();
    }
    return count <= this.env.TYPING_EVENTS_PER_SECOND;
  }
}
