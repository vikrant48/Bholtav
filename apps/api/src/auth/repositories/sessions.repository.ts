import type { AccountStatus, DevicePlatform } from '@bholtav/shared-types';
import { Injectable } from '@nestjs/common';
import {
  and,
  type Device,
  devices,
  eq,
  isNull,
  ne,
  refreshTokens,
  sql,
  type Tx,
  users,
} from '@bholtav/db';
import type { DeviceInfo } from '@bholtav/validation';

/** Why refresh tokens were revoked (column refresh_tokens.revoked_reason). */
export type RevocationReason =
  | 'sign_out'
  | 'reuse_detected'
  | 'password_changed'
  | 'account_suspended'
  | 'account_deleted'
  | 'device_removed'
  | 'admin_revoked';

export interface RefreshTokenRecord {
  readonly id: string;
  readonly userId: string;
  readonly deviceId: string;
  readonly familyId: string;
  readonly expiresAt: Date;
  readonly usedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly deviceRevokedAt: Date | null;
  /** `admin`: an admin panel session (Step 20); the app refresh endpoint must refuse it. */
  readonly devicePlatform: DevicePlatform;
  readonly userStatus: AccountStatus;
  /** End of a suspension (Step 20); null: none, or until lifted. */
  readonly userSuspendedUntil: Date | null;
  readonly userRole: 'user' | 'moderator' | 'admin';
}

/** Devices and refresh tokens. Every method runs inside the caller's transaction. */
@Injectable()
export class SessionsRepository {
  /** Registers the device for this user (or brings a signed-out one back). */
  async upsertDevice(tx: Tx, userId: string, device: DeviceInfo): Promise<Device> {
    const [row] = await tx
      .insert(devices)
      .values({
        userId,
        installationId: device.installationId,
        platform: device.platform,
        name: device.name ?? null,
        appVersion: device.appVersion ?? null,
      })
      .onConflictDoUpdate({
        target: [devices.userId, devices.installationId],
        set: {
          platform: device.platform,
          name: device.name ?? null,
          appVersion: device.appVersion ?? null,
          lastSeenAt: sql`now()`,
          revokedAt: null,
        },
      })
      .returning();
    if (row === undefined) throw new Error('upsertDevice returned no row');
    return row;
  }

  async insertRefreshToken(
    tx: Tx,
    values: {
      userId: string;
      deviceId: string;
      familyId: string;
      tokenHash: string;
      expiresAt: Date;
    },
  ): Promise<string> {
    const [row] = await tx.insert(refreshTokens).values(values).returning({ id: refreshTokens.id });
    if (row === undefined) throw new Error('insertRefreshToken returned no row');
    return row.id;
  }

  /** Locks the token row (concurrent refreshes with one token are serialised). */
  async lockByHash(tx: Tx, tokenHash: string): Promise<RefreshTokenRecord | undefined> {
    const [row] = await tx
      .select({
        id: refreshTokens.id,
        userId: refreshTokens.userId,
        deviceId: refreshTokens.deviceId,
        familyId: refreshTokens.familyId,
        expiresAt: refreshTokens.expiresAt,
        usedAt: refreshTokens.usedAt,
        revokedAt: refreshTokens.revokedAt,
        deviceRevokedAt: devices.revokedAt,
        devicePlatform: devices.platform,
        userStatus: users.status,
        userSuspendedUntil: users.suspendedUntil,
        userRole: users.role,
      })
      .from(refreshTokens)
      .innerJoin(devices, eq(devices.id, refreshTokens.deviceId))
      .innerJoin(users, eq(users.id, refreshTokens.userId))
      .where(eq(refreshTokens.tokenHash, tokenHash))
      .for('update', { of: refreshTokens });
    return row;
  }

  async markUsed(tx: Tx, id: string, replacedById: string): Promise<void> {
    await tx
      .update(refreshTokens)
      .set({ usedAt: sql`now()`, replacedById })
      .where(eq(refreshTokens.id, id));
  }

  /** When the sign-in that started this family happened (its first token). */
  async familyStartedAt(tx: Tx, familyId: string): Promise<Date> {
    const [row] = await tx
      .select({
        startedAt: sql<Date>`min(${refreshTokens.createdAt})`.mapWith(refreshTokens.createdAt),
      })
      .from(refreshTokens)
      .where(eq(refreshTokens.familyId, familyId));
    // min() over no rows is NULL, whatever the declared type says.
    const startedAt = row?.startedAt as Date | null | undefined;
    if (startedAt === null || startedAt === undefined) {
      throw new Error(`Refresh token family ${familyId} has no tokens`);
    }
    return startedAt;
  }

  /** Revokes the still-valid tokens matched by `where`; returns the families they belonged to. */
  async revokeTokens(
    tx: Tx,
    where: { familyId: string } | { deviceId: string } | { userId: string },
    reason: RevocationReason,
  ): Promise<string[]> {
    const condition =
      'familyId' in where
        ? eq(refreshTokens.familyId, where.familyId)
        : 'deviceId' in where
          ? eq(refreshTokens.deviceId, where.deviceId)
          : eq(refreshTokens.userId, where.userId);
    const rows = await tx
      .update(refreshTokens)
      .set({ revokedAt: sql`now()`, revokedReason: reason })
      .where(and(condition, isNull(refreshTokens.revokedAt)))
      .returning({ familyId: refreshTokens.familyId });
    return [...new Set(rows.map((row) => row.familyId))];
  }

  /**
   * Revokes every live refresh token of the user except those of one session (password change:
   * the device that changed it stays signed in). Returns the revoked session families.
   */
  async revokeOtherTokens(
    tx: Tx,
    userId: string,
    keepFamilyId: string,
    reason: RevocationReason,
  ): Promise<string[]> {
    const rows = await tx
      .update(refreshTokens)
      .set({ revokedAt: sql`now()`, revokedReason: reason })
      .where(
        and(
          eq(refreshTokens.userId, userId),
          ne(refreshTokens.familyId, keepFamilyId),
          isNull(refreshTokens.revokedAt),
        ),
      )
      .returning({ familyId: refreshTokens.familyId });
    return [...new Set(rows.map((row) => row.familyId))];
  }

  /** Signs out every device of the user except one (no more push notifications to them). */
  async revokeOtherDevices(tx: Tx, userId: string, keepDeviceId: string): Promise<void> {
    await tx
      .update(devices)
      .set({ revokedAt: sql`now()`, pushToken: null, pushTokenUpdatedAt: null })
      .where(
        and(eq(devices.userId, userId), ne(devices.id, keepDeviceId), isNull(devices.revokedAt)),
      );
  }

  /** Signs devices out: no new tokens, and no more push notifications to them. */
  async revokeDevices(tx: Tx, where: { deviceId: string } | { userId: string }): Promise<void> {
    await tx
      .update(devices)
      .set({ revokedAt: sql`now()`, pushToken: null, pushTokenUpdatedAt: null })
      .where(
        and(
          'deviceId' in where ? eq(devices.id, where.deviceId) : eq(devices.userId, where.userId),
          isNull(devices.revokedAt),
        ),
      );
  }

  async touchDevice(tx: Tx, deviceId: string): Promise<void> {
    await tx
      .update(devices)
      .set({ lastSeenAt: sql`now()` })
      .where(eq(devices.id, deviceId));
  }
}
