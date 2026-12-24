import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthErrorCode, OTP_LENGTH, type OtpChallenge } from '@bholtav/validation';
import type { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env.js';
import { RateLimitedException } from '../rate-limit/rate-limited.exception.js';
import { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import { REDIS } from '../redis/redis.module.js';
import { AUTH_LIMITS, OTP_POLICY } from './auth.constants.js';
import { SMS_PROVIDER, type SmsProvider } from './sms/sms-provider.js';

// Counts the attempt and returns the stored digest; -1 = no challenge, -2 = too many attempts.
const CHECK_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 0 then return -1 end
local attempts = redis.call('HINCRBY', KEYS[1], 'attempts', 1)
if attempts > tonumber(ARGV[1]) then redis.call('DEL', KEYS[1]); return -2 end
return redis.call('HGET', KEYS[1], 'digest')
`;

/**
 * Phone sign-in codes. A challenge lives in Redis (shared by all API instances) as an HMAC of the
 * code, keyed by an HMAC of the phone number: neither the code nor the number is stored.
 */
@Injectable()
export class OtpService {
  private readonly logger = new Logger('Otp');

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
    private readonly limiter: RateLimiter,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Sends a new code. Throws 429 while the previous one is too recent or over the hourly limit. */
  async request(phone: string): Promise<OtpChallenge> {
    if (this.env.SMS_PROVIDER === 'none') {
      throw new ServiceUnavailableException(AuthErrorCode.SmsUnavailable);
    }
    const id = this.hmac(`phone:${phone}`);
    const cooldownKey = `otp:cooldown:${id}`;
    let started: string | null;
    try {
      started = await this.redis.set(cooldownKey, '1', 'EX', OTP_POLICY.resendAfterSeconds, 'NX');
    } catch {
      throw new ServiceUnavailableException();
    }
    if (started === null) {
      const ttl = await this.redis.ttl(cooldownKey);
      throw new RateLimitedException(Math.max(1, ttl));
    }
    await this.limiter.consume('otp.request.phone', phone, AUTH_LIMITS.otpRequestPerPhone);

    const code = String(randomInt(0, 10 ** OTP_LENGTH)).padStart(OTP_LENGTH, '0');
    const challengeKey = `otp:challenge:${id}`;
    await this.redis
      .multi()
      .del(challengeKey)
      .hset(challengeKey, { digest: this.digest(phone, code), attempts: 0 })
      .expire(challengeKey, OTP_POLICY.ttlSeconds)
      .exec();
    try {
      await this.sms.sendOtp(phone, code);
    } catch (error) {
      await this.redis.del(challengeKey, cooldownKey);
      this.logger.error(
        `OTP SMS failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new ServiceUnavailableException(AuthErrorCode.SmsUnavailable);
    }
    return {
      expiresInSeconds: OTP_POLICY.ttlSeconds,
      resendAfterSeconds: OTP_POLICY.resendAfterSeconds,
    };
  }

  /** Accepts the code once. Wrong codes count; after OTP_POLICY.maxAttempts the code is void. */
  async verify(phone: string, code: string): Promise<void> {
    const challengeKey = `otp:challenge:${this.hmac(`phone:${phone}`)}`;
    const stored = (await this.redis.eval(
      CHECK_SCRIPT,
      1,
      challengeKey,
      String(OTP_POLICY.maxAttempts),
    )) as string | number | null;
    if (stored === -1 || stored === null) throw new UnauthorizedException(AuthErrorCode.OtpExpired);
    if (stored === -2) throw new UnauthorizedException(AuthErrorCode.OtpAttemptsExceeded);

    const expected = Buffer.from(String(stored), 'hex');
    const actual = Buffer.from(this.digest(phone, code), 'hex');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      throw new UnauthorizedException(AuthErrorCode.OtpInvalid);
    }
    // Single use: of two concurrent correct submissions only the one that deletes the key wins.
    if ((await this.redis.del(challengeKey)) !== 1) {
      throw new UnauthorizedException(AuthErrorCode.OtpExpired);
    }
  }

  private digest(phone: string, code: string): string {
    return this.hmac(`code:${phone}:${code}`);
  }

  private hmac(value: string): string {
    return createHmac('sha256', this.env.OTP_PEPPER).update(value).digest('hex');
  }
}
