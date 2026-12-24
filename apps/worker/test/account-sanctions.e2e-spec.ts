// Integration test: needs the PostgreSQL and Redis from docker-compose.yml.
import { and, auditLogs, type Database, eq, inArray, outboxEvents, users } from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import { ADMIN_AUDIT_ACTIONS } from '@bholtav/validation';
import { Redis } from 'ioredis';
import { ListingCache } from '../src/listings/listing-cache.js';
import { AccountSanctionsRepository } from '../src/moderation/account-sanctions.repository.js';
import { AccountSanctionsService } from '../src/moderation/account-sanctions.service.js';
import { openTestDatabase } from './support/test-database.js';
import { testEnv } from './support/test-env.js';

let database: TestDatabase;
let db: Database;
let redis: Redis;
let sanctions: AccountSanctionsService;

const HOUR_MS = 3600_000;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = openTestDatabase(database.url, 'bholtav-worker-sanctions-test');
  const env = testEnv({ DATABASE_URL: database.url });
  redis = new Redis(env.REDIS_URL, { keyPrefix: env.REDIS_KEY_PREFIX });
  sanctions = new AccountSanctionsService(
    new AccountSanctionsRepository(db),
    new ListingCache(redis),
  );
});

afterAll(async () => {
  await redis.quit();
  await db.close();
  await database.drop();
});

async function suspendedUser(phone: string, until: Date | null): Promise<string> {
  const [user] = await db.primary
    .insert(users)
    .values({
      phone,
      status: 'suspended',
      suspendedAt: new Date(Date.now() - 48 * HOUR_MS),
      suspensionReason: 'spam',
      suspendedUntil: until,
    })
    .returning({ id: users.id });
  if (user === undefined) throw new Error('no user');
  return user.id;
}

describe('AccountSanctionsService.liftDueSuspensions (Step 20)', () => {
  it('lifts only ended suspensions, once, with an audit entry and user.unsuspended', async () => {
    const ended = await suspendedUser('+919800000501', new Date(Date.now() - HOUR_MS));
    const running = await suspendedUser('+919800000502', new Date(Date.now() + HOUR_MS));
    const untilLifted = await suspendedUser('+919800000503', null);

    expect(await sanctions.liftDueSuspensions()).toBe(1);
    // Idempotent: nothing is due any more.
    expect(await sanctions.liftDueSuspensions()).toBe(0);

    const rows = await db.primary
      .select()
      .from(users)
      .where(inArray(users.id, [ended, running, untilLifted]));
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(ended)).toMatchObject({
      status: 'active',
      suspendedAt: null,
      suspensionReason: null,
      suspendedUntil: null,
    });
    expect(byId.get(running)?.status).toBe('suspended');
    expect(byId.get(untilLifted)?.status).toBe('suspended');

    const events = await db.primary
      .select({ type: outboxEvents.eventType, payload: outboxEvents.payload })
      .from(outboxEvents)
      .where(eq(outboxEvents.aggregateId, ended));
    expect(events).toEqual([
      { type: 'user.unsuspended', payload: { userId: ended, moderatorId: null } },
    ]);

    const audit = await db.primary
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityType, 'user'), eq(auditLogs.entityId, ended)));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actorType: 'system',
      actorUserId: null,
      action: ADMIN_AUDIT_ACTIONS.UserUnsuspended,
      metadata: { automatic: true },
    });
  });
});
