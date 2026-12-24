import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  count,
  type Database,
  devices,
  eq,
  isNull,
  profiles,
  sql,
  staffMfa,
  type StaffMfaRow,
  staffRecoveryCodes,
  type Tx,
  type User,
  users,
} from '@bholtav/db';
import { DATABASE } from '../../database/database.module.js';

type Executor = Database['primary'] | Tx;

/** The installation ID of the admin panel device (one admin panel session per staff member). */
export const ADMIN_INSTALLATION_ID = 'bholtav-admin-panel';

/** A staff account as the admin panel shows it. */
export interface StaffRecord {
  readonly id: string;
  readonly email: string | null;
  readonly displayName: string | null;
  readonly role: User['role'];
  readonly status: User['status'];
  readonly mfaEnabled: boolean;
  readonly createdAt: Date;
}

/** staff_mfa, staff_recovery_codes and the admin panel device (Step 20). */
@Injectable()
export class StaffAuthRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  async findUserByEmail(executor: Executor, email: string): Promise<User | undefined> {
    const [row] = await executor.select().from(users).where(eq(users.email, email));
    return row;
  }

  async lockUser(tx: Tx, userId: string): Promise<User | undefined> {
    const [row] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    return row;
  }

  async findMfa(executor: Executor, userId: string): Promise<StaffMfaRow | undefined> {
    const [row] = await executor.select().from(staffMfa).where(eq(staffMfa.userId, userId));
    return row;
  }

  async lockMfa(tx: Tx, userId: string): Promise<StaffMfaRow | undefined> {
    const [row] = await tx.select().from(staffMfa).where(eq(staffMfa.userId, userId)).for('update');
    return row;
  }

  /** A new pending setup (replaces an unfinished one; never an enabled one). */
  async startSetup(tx: Tx, userId: string, secretCiphertext: string): Promise<void> {
    await tx
      .insert(staffMfa)
      .values({ userId, secretCiphertext, enabledAt: null, lastUsedStep: null })
      .onConflictDoUpdate({
        target: staffMfa.userId,
        set: { secretCiphertext, enabledAt: null, lastUsedStep: null, updatedAt: sql`now()` },
        setWhere: isNull(staffMfa.enabledAt),
      });
  }

  async enable(tx: Tx, userId: string, step: number, at: Date): Promise<void> {
    await tx
      .update(staffMfa)
      .set({ enabledAt: at, lastUsedStep: step, updatedAt: sql`now()` })
      .where(eq(staffMfa.userId, userId));
  }

  async markStepUsed(tx: Tx, userId: string, step: number): Promise<void> {
    await tx
      .update(staffMfa)
      .set({ lastUsedStep: step, updatedAt: sql`now()` })
      .where(eq(staffMfa.userId, userId));
  }

  /** Removes the 2FA setup and the recovery codes (admin reset, demotion to user). */
  async deleteMfa(tx: Tx, userId: string): Promise<boolean> {
    await tx.delete(staffRecoveryCodes).where(eq(staffRecoveryCodes.userId, userId));
    const deleted = await tx
      .delete(staffMfa)
      .where(eq(staffMfa.userId, userId))
      .returning({ userId: staffMfa.userId });
    return deleted.length > 0;
  }

  async replaceRecoveryCodes(tx: Tx, userId: string, hashes: readonly string[]): Promise<void> {
    await tx.delete(staffRecoveryCodes).where(eq(staffRecoveryCodes.userId, userId));
    await tx.insert(staffRecoveryCodes).values(hashes.map((codeHash) => ({ userId, codeHash })));
  }

  /** Uses an unused recovery code; returns how many are left, or null when none matched. */
  async useRecoveryCode(tx: Tx, userId: string, codeHash: string): Promise<number | null> {
    const used = await tx
      .update(staffRecoveryCodes)
      .set({ usedAt: sql`now()` })
      .where(
        and(
          eq(staffRecoveryCodes.userId, userId),
          eq(staffRecoveryCodes.codeHash, codeHash),
          isNull(staffRecoveryCodes.usedAt),
        ),
      )
      .returning({ id: staffRecoveryCodes.id });
    if (used.length === 0) return null;
    const [left] = await tx
      .select({ value: count() })
      .from(staffRecoveryCodes)
      .where(and(eq(staffRecoveryCodes.userId, userId), isNull(staffRecoveryCodes.usedAt)));
    return left?.value ?? 0;
  }

  /** The admin panel device of the user (created or signed in again). */
  async upsertAdminDevice(tx: Tx, userId: string, userAgent: string | null): Promise<string> {
    const name = userAgent === null ? 'Admin panel' : `Admin panel – ${userAgent}`.slice(0, 100);
    const [row] = await tx
      .insert(devices)
      .values({ userId, installationId: ADMIN_INSTALLATION_ID, platform: 'admin', name })
      .onConflictDoUpdate({
        target: [devices.userId, devices.installationId],
        set: { platform: 'admin', name, lastSeenAt: sql`now()`, revokedAt: null },
      })
      .returning({ id: devices.id });
    if (row === undefined) throw new Error('upsertAdminDevice returned no row');
    return row.id;
  }

  /** The admin panel device of the user, if any. */
  async adminDeviceId(executor: Executor, userId: string): Promise<string | undefined> {
    const [row] = await executor
      .select({ id: devices.id })
      .from(devices)
      .where(
        and(
          eq(devices.userId, userId),
          eq(devices.installationId, ADMIN_INSTALLATION_ID),
          eq(devices.platform, 'admin'),
        ),
      );
    return row?.id;
  }

  async staffMember(executor: Executor, userId: string): Promise<StaffRecord | undefined> {
    const [row] = await this.staffQuery(executor).where(eq(users.id, userId));
    return row;
  }

  /** Every moderator and admin (a short list). */
  async staffList(): Promise<StaffRecord[]> {
    return this.staffQuery(this.database.primary)
      .where(sql`${users.role} <> 'user' AND ${users.status} <> 'deleted'`)
      .orderBy(users.role, users.createdAt);
  }

  async setRole(tx: Tx, userId: string, role: User['role']): Promise<void> {
    await tx
      .update(users)
      .set({ role, updatedAt: sql`now()` })
      .where(eq(users.id, userId));
  }

  /** Admins right now, counted under a lock of their rows (no concurrent "last admin" demotion). */
  async lockAdminCount(tx: Tx): Promise<number> {
    const rows = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, 'admin'), eq(users.status, 'active')))
      .for('update');
    return rows.length;
  }

  private staffQuery(executor: Executor) {
    return executor
      .select({
        id: users.id,
        email: users.email,
        displayName: profiles.displayName,
        role: users.role,
        status: users.status,
        mfaEnabled: sql<boolean>`${staffMfa.enabledAt} IS NOT NULL`,
        createdAt: users.createdAt,
      })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .leftJoin(staffMfa, eq(staffMfa.userId, users.id))
      .$dynamic();
  }
}
