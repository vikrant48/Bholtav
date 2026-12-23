import { Inject, Injectable } from '@nestjs/common';
import { presenceRedisKey } from '@bholtav/validation';
import type { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env.js';
import { REDIS } from '../redis/redis.module.js';

const HOUR_MS = 3_600_000;

/**
 * Hourly push cap per user (Redis fixed window, PUSH_MAX_PER_USER_PER_HOUR), so a busy day never
 * floods a phone. Keys get REDIS_KEY_PREFIX from the client.
 */
@Injectable()
export class PushRateLimiter {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Counts one push; false when the user is over the cap for this hour. */
  async consume(userId: string, now: number = Date.now()): Promise<boolean> {
    const window = Math.floor(now / HOUR_MS);
    const key = `push-cap:${userId}:${String(window)}`;
    const result = await this.redis.multi().incr(key).expire(key, 3_660).exec();
    const count = Number(result?.[0]?.[1] ?? Number.POSITIVE_INFINITY);
    return count <= this.env.PUSH_MAX_PER_USER_PER_HOUR;
  }
}

/**
 * Reads the presence the realtime service keeps (`presenceRedisKey`: a sorted set of the user's
 * sockets scored by their last heartbeat). The client adds REDIS_KEY_PREFIX itself, hence `''`.
 */
@Injectable()
export class PresenceReader {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Whether one of the user's sockets sent a heartbeat in the last PRESENCE_STALE_SECONDS. */
  async isOnline(userId: string, now: number = Date.now()): Promise<boolean> {
    const since = now - this.env.PRESENCE_STALE_SECONDS * 1_000;
    const count = await this.redis.zcount(
      presenceRedisKey('', userId),
      `(${String(since)}`,
      '+inf',
    );
    return count > 0;
  }
}
