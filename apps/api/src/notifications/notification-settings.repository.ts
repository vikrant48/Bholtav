import { Inject, Injectable } from '@nestjs/common';
import {
  type Database,
  eq,
  type NotificationSettingsRow,
  notificationSettings,
  sql,
  type Tx,
} from '@bholtav/db';
import { DATABASE } from '../database/database.module.js';

/** The stored columns a settings change writes (all of them: the service merges first). */
export type NotificationSettingsValues = Omit<NotificationSettingsRow, 'userId' | 'updatedAt'>;

/** Push notification settings (Step 16), one row per user; a missing row means the defaults. */
@Injectable()
export class NotificationSettingsRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  /** The user's row. From the primary: the owner reads right after changing it. */
  async find(
    userId: string,
    executor: Database['primary'] | Tx = this.database.primary,
  ): Promise<NotificationSettingsRow | undefined> {
    const [row] = await executor
      .select()
      .from(notificationSettings)
      .where(eq(notificationSettings.userId, userId));
    return row;
  }

  /**
   * The user's row locked for a read-modify-write, created with the column defaults first if
   * there is none yet (so two concurrent first changes cannot overwrite each other's fields).
   */
  async lockOrCreate(tx: Tx, userId: string): Promise<NotificationSettingsRow> {
    await tx.insert(notificationSettings).values({ userId }).onConflictDoNothing();
    const [row] = await tx
      .select()
      .from(notificationSettings)
      .where(eq(notificationSettings.userId, userId))
      .for('update');
    if (row === undefined) throw new Error('notification settings row missing after insert');
    return row;
  }

  async update(
    tx: Tx,
    userId: string,
    values: NotificationSettingsValues,
  ): Promise<NotificationSettingsRow> {
    const [row] = await tx
      .update(notificationSettings)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(notificationSettings.userId, userId))
      .returning();
    if (row === undefined) throw new Error('notification settings update returned no row');
    return row;
  }

  /** Account deletion (the user row is anonymised, not deleted, so the cascade does not run). */
  async deleteOf(tx: Tx, userId: string): Promise<void> {
    await tx.delete(notificationSettings).where(eq(notificationSettings.userId, userId));
  }
}
