import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { ENV, type Env } from '../config/env.js';
import { REDIS } from '../redis/redis.module.js';
import { checkoutTokenKey } from './orders.constants.js';

/** What a checkout token stands for. */
export interface CheckoutSessionData {
  readonly orderId: string;
  readonly buyerId: string;
}

const storedSchema = z.object({ orderId: z.uuid(), buyerId: z.uuid() });

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Short-lived checkout links (Step 17): the website checkout page works without a website session
 * (the mobile app opens it in a browser), so the link carries a random token. 32 random bytes,
 * base64url; only its SHA-256 is kept in Redis, bound to the order and its buyer, for
 * CHECKOUT_TOKEN_TTL_MINUTES. Redis problems answer 503.
 */
@Injectable()
export class CheckoutTokens {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async issue(session: CheckoutSessionData): Promise<{ token: string; expiresAt: Date }> {
    const token = randomBytes(32).toString('base64url');
    const ttlSeconds = this.env.CHECKOUT_TOKEN_TTL_MINUTES * 60;
    try {
      await this.redis.set(
        checkoutTokenKey(hashToken(token)),
        JSON.stringify(session),
        'EX',
        ttlSeconds,
      );
    } catch {
      throw new ServiceUnavailableException();
    }
    return { token, expiresAt: new Date(Date.now() + ttlSeconds * 1000) };
  }

  async resolve(token: string): Promise<CheckoutSessionData | undefined> {
    let raw: string | null;
    try {
      raw = await this.redis.get(checkoutTokenKey(hashToken(token)));
    } catch {
      throw new ServiceUnavailableException();
    }
    if (raw === null) return undefined;
    try {
      const parsed = storedSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : undefined;
    } catch {
      return undefined;
    }
  }
}
