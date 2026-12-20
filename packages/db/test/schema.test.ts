import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  auditLogs,
  createDatabase,
  type Database,
  devices,
  enqueueOutboxEvent,
  ensureMonthlyPartitions,
  idempotencyKeys,
  outboxEvents,
  profiles,
  refreshTokens,
  SEED_ACCOUNTS,
  seedDevelopmentData,
  users,
} from '../src/index.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

let database: TestDatabase;
let db: Database;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = createDatabase({ url: database.url, applicationName: 'bholtav-db-test' });
});

afterAll(async () => {
  await db.close();
  await database.drop();
});

/** The SQLSTATE of the error a promise rejects with (drizzle wraps the driver error as `cause`). */
async function sqlState(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    const cause = (error as { cause?: { code?: string } }).cause;
    return cause?.code ?? (error as { code?: string }).code;
  }
  return undefined;
}

const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';
const INSUFFICIENT_PRIVILEGE = '42501';
const READ_ONLY_TRANSACTION = '25006';

let phoneCounter = 7_000_000_000;
function nextPhone(): string {
  phoneCounter += 1;
  return `+91${String(phoneCounter)}`;
}

async function createUser(values: Partial<typeof users.$inferInsert> = {}) {
  const [user] = await db.primary
    .insert(users)
    .values({ phone: nextPhone(), ...values })
    .returning();
  if (user === undefined) throw new Error('no user');
  return user;
}

describe('ids', () => {
  it('are time-ordered UUID v7', async () => {
    const first = await createUser();
    const second = await createUser();
    for (const id of [first.id, second.id]) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
    expect(second.id > first.id).toBe(true);
  });
});

describe('users', () => {
  it('stores E.164 Indian mobiles only', async () => {
    expect(await sqlState(createUser({ phone: '9876543210' }))).toBe(CHECK_VIOLATION);
    expect(await sqlState(createUser({ phone: '+15551234567' }))).toBe(CHECK_VIOLATION);
  });

  it('treats email addresses case-insensitively', async () => {
    await createUser({ email: 'Seller@Example.com' });
    expect(await sqlState(createUser({ email: 'seller@example.COM' }))).toBe(UNIQUE_VIOLATION);
  });

  it('accepts only Argon2id password hashes', async () => {
    expect(await sqlState(createUser({ passwordHash: '$2b$10$bcrypt' }))).toBe(CHECK_VIOLATION);
    const user = await createUser({ passwordHash: '$argon2id$v=19$m=65536,t=3,p=4$c2FsdA$aGFzaA' });
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
  });

  it('requires a sign-in method for live accounts', async () => {
    expect(await sqlState(createUser({ phone: null }))).toBe(CHECK_VIOLATION);
    const user = await createUser({ phone: null, googleSubject: 'google-sub-1' });
    expect(user.role).toBe('user');
    expect(user.status).toBe('active');
  });

  it('requires deleted accounts to be anonymised', async () => {
    const user = await createUser({ email: 'leaving@example.com' });
    const deleteKeepingData = db.primary
      .update(users)
      .set({ status: 'deleted', deletedAt: new Date() })
      .where(eq(users.id, user.id));
    expect(await sqlState(deleteKeepingData)).toBe(CHECK_VIOLATION);

    await db.primary
      .update(users)
      .set({ status: 'deleted', deletedAt: new Date(), phone: null, email: null })
      .where(eq(users.id, user.id));
    const [deleted] = await db.primary.select().from(users).where(eq(users.id, user.id));
    expect(deleted?.status).toBe('deleted');
  });

  it('keeps updated_at current', async () => {
    const user = await createUser();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const [updated] = await db.primary
      .update(users)
      .set({ role: 'moderator' })
      .where(eq(users.id, user.id))
      .returning();
    expect(updated?.updatedAt.getTime()).toBeGreaterThan(user.updatedAt.getTime());
    expect(updated?.createdAt.getTime()).toBe(user.createdAt.getTime());
  });
});

describe('profiles', () => {
  it('round-trips the default location and supports PostGIS distance queries', async () => {
    const user = await createUser();
    const andheri = { lat: 19.1364, lng: 72.8296 };
    await db.primary.insert(profiles).values({
      userId: user.id,
      displayName: 'Priya',
      defaultLocation: andheri,
      defaultLocality: 'Andheri West, Mumbai',
    });
    const [profile] = await db.primary.select().from(profiles).where(eq(profiles.userId, user.id));
    expect(profile?.defaultLocation?.lat).toBeCloseTo(andheri.lat, 10);
    expect(profile?.defaultLocation?.lng).toBeCloseTo(andheri.lng, 10);
    expect(profile?.preferredLanguage).toBe('en');

    // Bandra is about 8.5 km south of Andheri West.
    const [row] = await db.primary
      .execute<{ metres: number }>(
        sql`
      SELECT ST_Distance(default_location, ST_SetSRID(ST_MakePoint(72.8347, 19.0596), 4326)::geography) AS metres
      FROM profiles WHERE user_id = ${user.id}`,
      )
      .then((result) => result.rows);
    expect(row?.metres).toBeGreaterThan(8_000);
    expect(row?.metres).toBeLessThan(9_000);
  });

  it('rejects untrimmed or empty names and malformed language tags', async () => {
    const user = await createUser();
    for (const values of [
      { displayName: ' Priya' },
      { displayName: '' },
      { displayName: 'x'.repeat(61) },
      { displayName: 'Priya', preferredLanguage: 'Hindi' },
    ]) {
      expect(
        await sqlState(db.primary.insert(profiles).values({ userId: user.id, ...values })),
      ).toBe(CHECK_VIOLATION);
    }
  });

  it('is deleted with its user', async () => {
    const user = await createUser();
    await db.primary.insert(profiles).values({ userId: user.id, displayName: 'Temp' });
    await db.primary.delete(users).where(eq(users.id, user.id));
    expect(await db.primary.select().from(profiles).where(eq(profiles.userId, user.id))).toEqual(
      [],
    );
  });
});

describe('devices and refresh tokens', () => {
  it('allows one row per installation and one active owner per push token', async () => {
    const owner = await createUser();
    const other = await createUser();
    const device = { installationId: 'install-0001', platform: 'android' as const };
    await db.primary
      .insert(devices)
      .values({ userId: owner.id, ...device, pushToken: 'ExponentPushToken[a]' });
    expect(await sqlState(db.primary.insert(devices).values({ userId: owner.id, ...device }))).toBe(
      UNIQUE_VIOLATION,
    );
    // Same phone, other account: the token cannot be active twice ...
    expect(
      await sqlState(
        db.primary.insert(devices).values({
          userId: other.id,
          ...device,
          pushToken: 'ExponentPushToken[a]',
        }),
      ),
    ).toBe(UNIQUE_VIOLATION);
    // ... until the first device is signed out.
    await db.primary
      .update(devices)
      .set({ revokedAt: new Date() })
      .where(eq(devices.userId, owner.id));
    await db.primary
      .insert(devices)
      .values({ userId: other.id, ...device, pushToken: 'ExponentPushToken[a]' });
  });

  it('stores only well-formed hashes with consistent revocation state', async () => {
    const user = await createUser();
    const [device] = await db.primary
      .insert(devices)
      .values({ userId: user.id, installationId: 'install-0002', platform: 'ios' })
      .returning();
    if (device === undefined) throw new Error('no device');
    const base = {
      userId: user.id,
      deviceId: device.id,
      familyId: device.id,
      expiresAt: new Date(Date.now() + 86_400_000),
    };
    expect(
      await sqlState(db.primary.insert(refreshTokens).values({ ...base, tokenHash: 'not-a-hash' })),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(
        db.primary
          .insert(refreshTokens)
          .values({ ...base, tokenHash: 'a'.repeat(64), revokedAt: new Date() }),
      ),
    ).toBe(CHECK_VIOLATION);
    await db.primary.insert(refreshTokens).values({ ...base, tokenHash: 'b'.repeat(64) });
    expect(
      await sqlState(
        db.primary.insert(refreshTokens).values({ ...base, tokenHash: 'b'.repeat(64) }),
      ),
    ).toBe(UNIQUE_VIOLATION);

    await db.primary.delete(devices).where(eq(devices.id, device.id));
    expect(
      await db.primary.select().from(refreshTokens).where(eq(refreshTokens.userId, user.id)),
    ).toEqual([]);
  });
});

describe('audit_logs', () => {
  it('stores rows in the monthly partition and keeps far-future rows in the default one', async () => {
    const [now] = await db.primary
      .insert(auditLogs)
      .values({ actorType: 'system', action: 'system.test_event', metadata: { ok: true } })
      .returning();
    const [future] = await db.primary
      .insert(auditLogs)
      .values({
        actorType: 'system',
        action: 'system.test_event',
        createdAt: new Date('2099-01-15T00:00:00Z'),
      })
      .returning();
    const { rows } = await db.primary.execute<{ id: string; partition: string }>(
      sql`SELECT id, tableoid::regclass::text AS partition FROM audit_logs`,
    );
    const month = new Date().toISOString().slice(0, 7).replace('-', '');
    expect(rows.find((row) => row.id === now?.id)?.partition).toBe(`audit_logs_p${month}`);
    expect(rows.find((row) => row.id === future?.id)?.partition).toBe('audit_logs_default');
    await db.primary.execute(sql`TRUNCATE audit_logs_default`);
  });

  it('is append-only', async () => {
    const user = await createUser();
    await db.primary.insert(auditLogs).values({
      actorType: 'user',
      actorUserId: user.id,
      action: 'auth.sign_in',
      ip: '203.0.113.7',
    });
    expect(await sqlState(db.primary.update(auditLogs).set({ action: 'auth.sign_out' }))).toBe(
      INSUFFICIENT_PRIVILEGE,
    );
    expect(await sqlState(db.primary.delete(auditLogs))).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it('validates actions and actors', async () => {
    expect(
      await sqlState(
        db.primary.insert(auditLogs).values({ actorType: 'system', action: 'Sign In' }),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(
        db.primary.insert(auditLogs).values({ actorType: 'user', action: 'auth.sign_in' }),
      ),
    ).toBe(CHECK_VIOLATION);
  });

  it('creates monthly partitions ahead, idempotently', async () => {
    const created = async (months: number) =>
      (
        await db.primary.execute<{ created: number }>(
          sql`SELECT ensure_monthly_partitions('audit_logs', ${months}) AS created`,
        )
      ).rows[0]?.created;
    expect(await created(3)).toBe(0);
    expect(await created(6)).toBe(3);
    expect(await created(6)).toBe(0);
    await expect(created(25)).rejects.toThrow();
  });

  it('refuses to create a month whose rows already sit in the default partition', async () => {
    const inEightMonths = new Date();
    inEightMonths.setUTCDate(15);
    inEightMonths.setUTCMonth(inEightMonths.getUTCMonth() + 8);
    await db.primary
      .insert(auditLogs)
      .values({ actorType: 'system', action: 'system.test_event', createdAt: inEightMonths });
    await expect(
      db.primary.execute(sql`SELECT ensure_monthly_partitions('audit_logs', 8)`),
    ).rejects.toThrow();
    await db.primary.execute(sql`TRUNCATE audit_logs_default`);
    await db.primary.execute(sql`SELECT ensure_monthly_partitions('audit_logs', 8)`);
  });
});

describe('ensureMonthlyPartitions', () => {
  it('reports created partitions and rows waiting in the default partition', async () => {
    expect(await ensureMonthlyPartitions(db.primary, 'audit_logs', 3)).toEqual({
      created: 0,
      rowsInDefault: false,
    });
    await db.primary.insert(auditLogs).values({
      actorType: 'system',
      action: 'system.test_event',
      createdAt: new Date('2099-01-01Z'),
    });
    expect(await ensureMonthlyPartitions(db.primary, 'audit_logs', 3)).toEqual({
      created: 0,
      rowsInDefault: true,
    });
    await db.primary.execute(sql`TRUNCATE audit_logs_default`);
  });
});

describe('idempotency_keys', () => {
  it('enforces the in-progress / completed states', async () => {
    const user = await createUser();
    const base = {
      userId: user.id,
      scope: 'offers.create',
      requestHash: 'c'.repeat(64),
      expiresAt: new Date(Date.now() + 86_400_000),
    };
    expect(await sqlState(db.primary.insert(idempotencyKeys).values({ ...base, key: 'k1' }))).toBe(
      CHECK_VIOLATION,
    );
    await db.primary
      .insert(idempotencyKeys)
      .values({ ...base, key: 'k1', lockedUntil: new Date(Date.now() + 30_000) });
    expect(
      await sqlState(
        db.primary
          .insert(idempotencyKeys)
          .values({ ...base, key: 'k1', lockedUntil: new Date(Date.now() + 30_000) }),
      ),
    ).toBe(UNIQUE_VIOLATION);
    await db.primary
      .update(idempotencyKeys)
      .set({ status: 'completed', lockedUntil: null, responseStatus: 201, responseBody: { id: 1 } })
      .where(eq(idempotencyKeys.key, 'k1'));
  });
});

describe('outbox_events', () => {
  it('records events in the caller transaction', async () => {
    const id = await db.primary.transaction(async (tx) => {
      const user = await tx.insert(users).values({ phone: nextPhone() }).returning();
      return enqueueOutboxEvent(tx, {
        aggregateType: 'user',
        aggregateId: user[0]?.id ?? '',
        eventType: 'user.created',
        payload: { source: 'test' },
      });
    });
    const [event] = await db.primary.select().from(outboxEvents).where(eq(outboxEvents.id, id));
    expect(event).toMatchObject({ eventType: 'user.created', attempts: 0, publishedAt: null });
  });

  it('drops the event when the transaction rolls back', async () => {
    const before = await db.primary.$count(outboxEvents);
    await expect(
      db.primary.transaction(async (tx) => {
        await enqueueOutboxEvent(tx, {
          aggregateType: 'user',
          aggregateId: 'x',
          eventType: 'user.created',
          payload: {},
        });
        throw new Error('business rule failed');
      }),
    ).rejects.toThrow('business rule failed');
    expect(await db.primary.$count(outboxEvents)).toBe(before);
  });

  it('rejects malformed event types and non-object payloads', async () => {
    const event = { aggregateType: 'user', aggregateId: '1', payload: {} };
    expect(
      await sqlState(enqueueOutboxEvent(db.primary, { ...event, eventType: 'UserCreated' })),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(
        db.primary.insert(outboxEvents).values({
          ...event,
          eventType: 'user.created',
          payload: [1] as unknown as Record<string, unknown>,
        }),
      ),
    ).toBe(CHECK_VIOLATION);
  });
});

describe('read replica handle', () => {
  it('is the primary when no replica is configured', () => {
    expect(db.hasReplica).toBe(false);
    expect(db.replica).toBe(db.primary);
  });

  it('uses a separate read-only pool when a replica URL is given', async () => {
    const replicated = createDatabase({
      url: database.url,
      readUrl: database.url,
      applicationName: 'bholtav-db-test',
    });
    try {
      expect(replicated.hasReplica).toBe(true);
      expect(await replicated.ping('primary')).toBeGreaterThanOrEqual(0);
      expect(await replicated.ping('replica')).toBeGreaterThanOrEqual(0);
      expect(await replicated.replica.$count(users)).toBeGreaterThan(0);
      expect(await sqlState(replicated.replica.insert(users).values({ phone: nextPhone() }))).toBe(
        READ_ONLY_TRANSACTION,
      );
      await replicated.primary.insert(users).values({ phone: nextPhone() });
    } finally {
      await replicated.close();
    }
  });
});

describe('seed data', () => {
  it('creates the development accounts idempotently', async () => {
    expect(await seedDevelopmentData(db.primary, 'development')).toBe(SEED_ACCOUNTS.length);
    expect(await seedDevelopmentData(db.primary, 'development')).toBe(SEED_ACCOUNTS.length);
    const rows = await db.primary
      .select({ phone: users.phone, role: users.role, name: profiles.displayName })
      .from(users)
      .innerJoin(profiles, eq(profiles.userId, users.id))
      .where(sql`${users.phone} LIKE '+9160000000%'`);
    expect(rows).toHaveLength(SEED_ACCOUNTS.length);
    expect(rows.find((row) => row.role === 'admin')?.phone).toBe('+916000000001');
  });

  it('refuses to run in production', async () => {
    await expect(seedDevelopmentData(db.primary, 'production')).rejects.toThrow(/production/);
  });
});
