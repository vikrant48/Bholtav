import { Injectable, NotFoundException } from '@nestjs/common';
import { NotificationErrorCode } from '@bholtav/validation';
import type { AuthContext } from '../auth/auth.types.js';
import { postgresErrorOf } from '../offers/offers.errors.js';
import { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import { PUSH_TOKEN_WRITE_LIMIT } from './notifications.constants.js';
import { PushTokensRepository } from './push-tokens.repository.js';

const ACTIVE_PUSH_TOKEN_KEY = 'devices_active_push_token_key';

/**
 * The Expo push token of the caller's current device (Step 16). The device comes from the access
 * token, so a user can only ever change their own current device. The worker sends pushes to
 * every active device of a user that has a token, and clears tokens Expo reports as no longer
 * registered.
 */
@Injectable()
export class PushTokensService {
  constructor(
    private readonly repository: PushTokensRepository,
    private readonly limiter: RateLimiter,
  ) {}

  /** Sets the token; it is removed from any other device it was active on. */
  async register(auth: AuthContext, token: string): Promise<void> {
    await this.limiter.consume('user:push-token', auth.userId, PUSH_TOKEN_WRITE_LIMIT);
    let found: boolean;
    try {
      found = await this.repository.set(auth.userId, auth.deviceId, token);
    } catch (error) {
      // Two devices registering the same token at the same moment: the other one committed
      // first. Trying again moves the token here (the latest registration wins).
      if (postgresErrorOf(error)?.constraint !== ACTIVE_PUSH_TOKEN_KEY) throw error;
      found = await this.repository.set(auth.userId, auth.deviceId, token);
    }
    if (!found) throw new NotFoundException(NotificationErrorCode.DeviceNotFound);
  }

  /** Removes the token (notifications turned off on the device, or before signing out). */
  async unregister(auth: AuthContext): Promise<void> {
    await this.limiter.consume('user:push-token', auth.userId, PUSH_TOKEN_WRITE_LIMIT);
    await this.repository.clear(auth.userId, auth.deviceId);
  }
}
