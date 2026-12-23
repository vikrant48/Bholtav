import { Inject, Injectable } from '@nestjs/common';
import { and, type Database, devices, eq, isNotNull, isNull, ne, sql } from '@bholtav/db';
import { DATABASE } from '../database/database.module.js';

/**
 * Expo push tokens on `devices` (Step 16). A token belongs to one app installation, so it is
 * active on at most one device row (partial unique index `devices_active_push_token_key`).
 * Revoking a device clears its token (sessions.repository).
 */
@Injectable()
export class PushTokensRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  /**
   * Sets the token on the user's active device; first removes it from any other active device
   * (another account signed in earlier on the same installation, or a stale row). Returns false
   * if the device is revoked or not the user's.
   */
  async set(userId: string, deviceId: string, token: string): Promise<boolean> {
    return this.database.primary.transaction(async (tx) => {
      const [device] = await tx
        .select({ id: devices.id })
        .from(devices)
        .where(and(eq(devices.id, deviceId), eq(devices.userId, userId), isNull(devices.revokedAt)))
        .for('update');
      if (device === undefined) return false;
      await tx
        .update(devices)
        .set({ pushToken: null, pushTokenUpdatedAt: sql`now()` })
        .where(
          and(eq(devices.pushToken, token), ne(devices.id, deviceId), isNull(devices.revokedAt)),
        );
      await tx
        .update(devices)
        .set({ pushToken: token, pushTokenUpdatedAt: sql`now()` })
        .where(eq(devices.id, deviceId));
      return true;
    });
  }

  /** Removes the token of the user's device (any state: a revoked device has none anyway). */
  async clear(userId: string, deviceId: string): Promise<void> {
    await this.database.primary
      .update(devices)
      .set({ pushToken: null, pushTokenUpdatedAt: sql`now()` })
      .where(
        and(eq(devices.id, deviceId), eq(devices.userId, userId), isNotNull(devices.pushToken)),
      );
  }
}
