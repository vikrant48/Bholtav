import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';
import { TokenService } from './token.service.js';

const key = (sessionId: string) => `revoked-session:${sessionId}`;

/**
 * Ends sessions immediately: access tokens are stateless, so a signed-out session's tokens are
 * listed in Redis until the longest-lived one has expired. Checked by JwtAuthGuard on every
 * authenticated request (fails closed when Redis is down).
 */
@Injectable()
export class SessionRevocations {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly tokens: TokenService,
  ) {}

  async revoke(sessionIds: readonly string[]): Promise<void> {
    if (sessionIds.length === 0) return;
    const pipeline = this.redis.multi();
    for (const sessionId of sessionIds) {
      pipeline.set(key(sessionId), '1', 'EX', this.tokens.accessTokenTtlSeconds + 60);
    }
    await pipeline.exec();
  }

  async isRevoked(sessionId: string): Promise<boolean> {
    try {
      return (await this.redis.exists(key(sessionId))) === 1;
    } catch {
      throw new ServiceUnavailableException();
    }
  }
}
