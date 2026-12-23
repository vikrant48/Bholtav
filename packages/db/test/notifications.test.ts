// Integration test: needs the PostgreSQL from docker-compose.yml.
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabase,
  type Database,
  dropExpiredPartitions,
  ensureMonthlyPartitions,
  notifications,
  notificationSettings,
  users,
} from '../src/index.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

let database: TestDatabase;
let db: Database;
let userId: string;

const CHECK_VIOLATION = '23514';

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = createDatabase({ url: database.url, applicationName: 'bholtav-db-notifications-test' });
  const [user] = await db.primary.insert(users).values({ phone: '+919700000301' }).returning();
  if (user === undefined) throw new Error('no user');
  userId = user.id;
});

afterAll(async () => {
  await db.close();
  await database.drop();
});

/** The SQLSTATE of the error a promise rejects with (drizzle wraps the driver error as `cause`). */
async function sqlState(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    const cause = (error as { cause?: { code?: string } }).cause;
    return cause?.code ?? (error as { code?: string }).code;
  }
}

describe('notification_settings', () => {
  it('has the documented defaults and checks the quiet hours', async () => {
    const [row] = await db.primary.insert(notificationSettings).values({ userId }).returning();
    expect(row).toMatchObject({
      pushMessages: true,
      pushOffers: true,
      pushSavedSearches: true,
      pushPriceDrops: true,
      pushOrders: true,
      quietHoursEnabled: false,
      quietStartMinute: 1320,
      quietEndMinute: 480,
      timezone: 'Asia/Kolkata',
    });
    expect(
      await sqlState(
        db.primary
          .update(notificationSettings)
          .set({ quietStartMinute: 480 })
          .where(eq(notificationSettings.userId, userId)),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(
        db.primary
          .update(notificationSettings)
          .set({ quietEndMinute: 1440 })
          .where(eq(notificationSettings.userId, userId)),
      ),
    ).toBe(CHECK_VIOLATION);
  });
});

describe('notifications (Step 16 types)', () => {
  it('accepts the offer and order types, still refuses chat messages', async () => {
    for (const type of ['offer.received', 'offer.listing_available', 'order.updated'] as const) {
      await db.primary.insert(notifications).values({ userId, type, data: {} });
    }
    expect(
      await sqlState(
        db.primary.execute(
          sql`INSERT INTO notifications (user_id, type, data)
              VALUES (${userId}, 'chat.message', '{}'::jsonb)`,
        ),
      ),
    ).toBe(CHECK_VIOLATION);
  });
});

describe('dropExpiredPartitions', () => {
  it('drops whole months older than the retention and keeps the rest', async () => {
    await db.primary.execute(
      sql.raw(`CREATE TABLE notifications_p202001 PARTITION OF notifications
               FOR VALUES FROM ('2020-01-01 00:00:00+00') TO ('2020-02-01 00:00:00+00')`),
    );
    await db.primary
      .insert(notifications)
      .values({ userId, type: 'offer.expired', data: {}, createdAt: new Date('2020-01-15Z') });

    const result = await dropExpiredPartitions(db.primary, 'notifications', 90);
    expect(result.dropped).toEqual(['notifications_p202001']);
    const { rows } = await db.primary.execute<{ found: boolean }>(
      sql`SELECT to_regclass('notifications_p202001') IS NOT NULL AS found`,
    );
    expect(rows[0]?.found).toBe(false);
    // Current months and the DEFAULT partition stay; nothing more to drop.
    expect(await ensureMonthlyPartitions(db.primary, 'notifications', 3)).toEqual({
      created: 0,
      rowsInDefault: false,
    });
    expect((await dropExpiredPartitions(db.primary, 'notifications', 90)).dropped).toEqual([]);
  });
});
