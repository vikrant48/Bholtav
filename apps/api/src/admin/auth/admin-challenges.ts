import { createHash, randomBytes } from 'node:crypto';
import {
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ADMIN_CHALLENGE_MAX_ATTEMPTS,
  ADMIN_CHALLENGE_TTL_SECONDS,
  AdminAuthErrorCode,
} from '@bholtav/validation';
import type { Redis } from 'ioredis';
import { REDIS } from '../../redis/redis.module.js';

/** What the password step proved: whose sign-in it is, and which code step comes next. */
export type ChallengeStep = 'mfa_setup' | 'mfa';

const key = (token: string) =>
  `admin-challenge:${createHash('sha256').update(token).digest('hex')}`;

// Counts one attempt: the challenge must exist and be of the step; over the limit it is deleted.
// Returns the user ID, or an error marker.
const ATTEMPT_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 0 then return 'missing' end
if redis.call('HGET', KEYS[1], 'step') ~= ARGV[1] then return 'missing' end
local attempts = redis.call('HINCRBY', KEYS[1], 'attempts', 1)
if attempts > tonumber(ARGV[2]) then redis.call('DEL', KEYS[1]); return 'missing' end
return redis.call('HGET', KEYS[1], 'userId')
`;

/**
 * The sign-in challenge between the password and the authenticator code (Step 20): a random
 * 256-bit token, only its SHA-256 kept in Redis, valid ADMIN_CHALLENGE_TTL_SECONDS, at most
 * ADMIN_CHALLENGE_MAX_ATTEMPTS codes, deleted once used. Redis down: 503 (fail closed).
 */
@Injectable()
export class AdminChallenges {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async create(userId: string, step: ChallengeStep): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    try {
      await this.redis
        .multi()
        .hset(key(token), { userId, step, attempts: '0' })
        .expire(key(token), ADMIN_CHALLENGE_TTL_SECONDS)
        .exec();
    } catch {
      throw new ServiceUnavailableException();
    }
    return token;
  }

  /** Counts one code attempt; returns the user ID, or 401 `admin.challenge_invalid`. */
  async attempt(token: string, step: ChallengeStep): Promise<string> {
    let result: unknown;
    try {
      result = await this.redis.eval(
        ATTEMPT_SCRIPT,
        1,
        key(token),
        step,
        String(ADMIN_CHALLENGE_MAX_ATTEMPTS),
      );
    } catch {
      throw new ServiceUnavailableException();
    }
    if (typeof result !== 'string' || result === 'missing') {
      throw new UnauthorizedException(AdminAuthErrorCode.ChallengeInvalid);
    }
    return result;
  }

  /** The challenge worked: it cannot be used again. */
  async consume(token: string): Promise<void> {
    try {
      await this.redis.del(key(token));
    } catch {
      // It expires within ADMIN_CHALLENGE_TTL_SECONDS anyway, and its sign-in is already done.
    }
  }
}
