// Integration test: needs the PostgreSQL and Redis from docker-compose.yml.
import { randomBytes } from 'node:crypto';
import {
  type Database,
  enqueueOutboxEvent,
  eq,
  inArray,
  type OutboxEventMessage,
  outboxEvents,
  sql,
} from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import type { Queue } from 'bullmq';
import type { Env } from '../src/config/env.js';
import { OutboxRelayService } from '../src/outbox/outbox-relay.service.js';
import { OutboxRepository } from '../src/outbox/outbox.repository.js';
import { QueueService } from '../src/queue/queue.service.js';
import { openTestDatabase } from './support/test-database.js';
import { testEnv } from './support/test-env.js';

const SEARCH = 'search-indexing';
const ALERTS = 'saved-search-alerts';
const routes = {
  'listing.published': [SEARCH, ALERTS],
  'listing.sold': [SEARCH],
  'listing.renewed': [],
};

let database: TestDatabase;
let db: Database;
let env: Env;
let queues: QueueService;
let relay: OutboxRelayService;

function relayWith(queueService: QueueService, overrides: Partial<Env> = {}): OutboxRelayService {
  return new OutboxRelayService(new OutboxRepository(db), queueService, routes, {
    ...env,
    ...overrides,
  });
}

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = openTestDatabase(database.url, 'bholtav-worker-test');
  env = testEnv({ DATABASE_URL: database.url, OUTBOX_BATCH_SIZE: '5', OUTBOX_MAX_ATTEMPTS: '3' });
  queues = new QueueService(env);
  relay = relayWith(queues);
});

afterAll(async () => {
  for (const name of [SEARCH, ALERTS]) await queues.queue(name).obliterate({ force: true });
  await queues.onModuleDestroy();
  await queues.onApplicationShutdown();
  await db.close();
  await database.drop();
});

beforeEach(async () => {
  await db.primary.delete(outboxEvents);
  for (const name of [SEARCH, ALERTS]) await queues.queue(name).obliterate({ force: true });
});

function enqueue(eventType: string, aggregateId = randomBytes(4).toString('hex')) {
  return enqueueOutboxEvent(db.primary, {
    aggregateType: 'listing',
    aggregateId,
    eventType,
    payload: { listingId: aggregateId },
  });
}

async function row(id: string) {
  const [event] = await db.primary.select().from(outboxEvents).where(eq(outboxEvents.id, id));
  if (event === undefined) throw new Error(`no event ${id}`);
  return event;
}

async function jobIds(queue: Queue): Promise<string[]> {
  const jobs = await queue.getJobs(['waiting', 'delayed', 'active', 'completed', 'failed']);
  return jobs.map((job) => job.id ?? '').sort();
}

/** A QueueService whose queues reject every job, like an unreachable Redis. */
function brokenQueues(): QueueService {
  return {
    queue: () => ({ add: () => Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:6379')) }),
  } as unknown as QueueService;
}

describe('OutboxRelayService', () => {
  it('adds one job per subscribed queue, keyed by the event id, and marks the event published', async () => {
    const id = await enqueue('listing.published', 'listing-1');

    expect(await relay.relayBatch()).toEqual({ claimed: 1, published: 1, retried: 0, failed: 0 });

    const event = await row(id);
    expect(event.publishedAt).toBeInstanceOf(Date);
    expect(event.failedAt).toBeNull();
    for (const name of [SEARCH, ALERTS]) {
      const job = await queues.queue(name).getJob(id);
      expect(job?.name).toBe('listing.published');
      const data = job?.data as OutboxEventMessage;
      expect(data).toEqual({
        id,
        eventType: 'listing.published',
        aggregateType: 'listing',
        aggregateId: 'listing-1',
        payload: { listingId: 'listing-1' },
        occurredAt: event.createdAt.toISOString(),
      });
    }
    expect(await relay.relayBatch()).toEqual({ claimed: 0, published: 0, retried: 0, failed: 0 });
  });

  it('marks known events with no subscriber yet (an empty route) published, adding no job', async () => {
    const id = await enqueue('listing.renewed');

    expect(await relay.relayBatch()).toEqual({ claimed: 1, published: 1, retried: 0, failed: 0 });

    const event = await row(id);
    expect(event.publishedAt).toBeInstanceOf(Date);
    expect(event.failedAt).toBeNull();
    for (const name of [SEARCH, ALERTS]) {
      expect(await queues.queue(name).getJob(id)).toBeUndefined();
    }
  });

  it('marks events of an unknown type (no route at all) as failed, with the reason', async () => {
    const id = await enqueue('listing.unknown_thing');

    expect(await relay.relayBatch()).toMatchObject({ claimed: 1, failed: 1 });

    const event = await row(id);
    expect(event.failedAt).toBeInstanceOf(Date);
    expect(event.publishedAt).toBeNull();
    expect(event.lastError).toContain('listing.unknown_thing');
  });

  it('leaves events that are not due yet', async () => {
    const id = await enqueue('listing.sold');
    await db.primary
      .update(outboxEvents)
      .set({ availableAt: sql`now() + interval '1 hour'` })
      .where(eq(outboxEvents.id, id));

    expect(await relay.relayBatch()).toMatchObject({ claimed: 0 });
    expect((await row(id)).publishedAt).toBeNull();
  });

  it('does not create a second job when an event is published again', async () => {
    const id = await enqueue('listing.sold');
    await relay.relayBatch();
    // As if the relay crashed after handing the event to Redis but before its commit.
    await db.primary.update(outboxEvents).set({ publishedAt: null }).where(eq(outboxEvents.id, id));

    expect(await relay.relayBatch()).toMatchObject({ published: 1 });
    expect(await jobIds(queues.queue(SEARCH))).toEqual([id]);
  });

  it('retries with back-off when Redis refuses, then gives up after the maximum attempts', async () => {
    const id = await enqueue('listing.sold');
    const failing = relayWith(brokenQueues());

    expect(await failing.relayBatch()).toMatchObject({ claimed: 1, retried: 1 });
    let event = await row(id);
    expect(event).toMatchObject({ attempts: 1, publishedAt: null, failedAt: null });
    expect(event.lastError).toContain('ECONNREFUSED');
    const [{ waitSeconds } = { waitSeconds: 0 }] = (
      await db.primary.execute<{ waitSeconds: number }>(
        sql`SELECT extract(epoch FROM available_at - now())::float AS "waitSeconds" FROM outbox_events WHERE id = ${id}`,
      )
    ).rows;
    expect(waitSeconds).toBeGreaterThan(1);
    expect(waitSeconds).toBeLessThanOrEqual(2);

    // Not due yet: the next run skips it.
    expect(await failing.relayBatch()).toMatchObject({ claimed: 0 });

    const makeDue = () =>
      db.primary
        .update(outboxEvents)
        .set({ availableAt: sql`now()` })
        .where(eq(outboxEvents.id, id));
    await makeDue();
    expect(await failing.relayBatch()).toMatchObject({ retried: 1 });
    await makeDue();
    expect(await failing.relayBatch()).toMatchObject({ failed: 1 });
    event = await row(id);
    expect(event.attempts).toBe(3);
    expect(event.failedAt).toBeInstanceOf(Date);

    // Once Redis is back, a working relay leaves the failed event alone.
    expect(await relay.relayBatch()).toMatchObject({ claimed: 0 });
  });

  it('publishes every event exactly once when several relays run at the same time', async () => {
    const ids = await Promise.all(Array.from({ length: 23 }, () => enqueue('listing.sold')));

    const results = await Promise.all(Array.from({ length: 4 }, () => relayWith(queues).drain()));

    expect(results.reduce((sum, result) => sum + result.published, 0)).toBe(ids.length);
    expect(results.reduce((sum, result) => sum + result.claimed, 0)).toBe(ids.length);
    expect(await jobIds(queues.queue(SEARCH))).toEqual([...ids].sort());
    const published = await db.primary
      .select({ id: outboxEvents.id })
      .from(outboxEvents)
      .where(inArray(outboxEvents.id, ids));
    expect(published).toHaveLength(ids.length);
    expect(await db.primary.$count(outboxEvents, sql`${outboxEvents.publishedAt} IS NULL`)).toBe(0);
  });

  it('drains a backlog over several batches', async () => {
    await Promise.all(Array.from({ length: 12 }, () => enqueue('listing.sold')));

    expect(await relay.drain()).toEqual({ claimed: 12, published: 12, retried: 0, failed: 0 });
    expect(await relay.drain(1)).toMatchObject({ claimed: 0 });
  });
});
