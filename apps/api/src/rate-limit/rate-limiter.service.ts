import { createHash } from 'node:crypto';
import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';
import { RateLimitedException } from './rate-limited.exception.js';

export interface RateLimitRule {
  /** Requests allowed per window. */
  readonly limit: number;
  readonly windowSeconds: number;
}

// Fixed window: the first hit creates the counter with the window as its lifetime.
const CONSUME_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]); ttl = tonumber(ARGV[1]) end
return {count, ttl}
`;

/**
 * Redis-backed rate limits (brief §5), shared by every API instance. Keys are hashed, so phone
 * numbers and email addresses never appear in Redis. If Redis is unreachable, limited requests
 * fail with 503 (fail closed: an OTP endpoint without limits costs money and invites abuse).
 */
@Injectable()
export class RateLimiter {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Counts one request for `subject` in `bucket`; throws RateLimitedException over the limit. */
  async consume(bucket: string, subject: string, rule: RateLimitRule): Promise<void> {
    const key = `rl:${bucket}:${createHash('sha256').update(subject).digest('hex')}`;
    let result: unknown;
    try {
      result = await this.redis.eval(CONSUME_SCRIPT, 1, key, String(rule.windowSeconds));
    } catch {
      throw new ServiceUnavailableException();
    }
    const [count, ttl] = result as [number, number];
    if (count > rule.limit) {
      throw new RateLimitedException(Math.max(1, ttl));
    }
  }
}
