import { SetMetadata } from '@nestjs/common';
import type { RateLimitRule } from './rate-limiter.service.js';

export const RATE_LIMIT_KEY = 'bholtav:rate-limit';

export interface RateLimitOptions extends RateLimitRule {
  /** Bucket name, e.g. `auth.login`. */
  readonly name: string;
}

/**
 * Limits requests to this route per client IP address. Per-account limits (phone, email) are
 * applied in the services, which know the identifier.
 */
export const RateLimit = (options: RateLimitOptions) => SetMetadata(RATE_LIMIT_KEY, options);
