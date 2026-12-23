// Integration test: needs the PostgreSQL and Redis from docker-compose.yml.
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import {
  auditLogs,
  type Database,
  enqueueOutboxEvent,
  eq,
  MONTHLY_PARTITIONED_TABLES,
  outboxEvents,
  sql,
} from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import type { HealthResponse } from '@bholtav/shared-types';
import { AppModule } from '../src/app.module.js';
import type { Env } from '../src/config/env.js';
import {
  CLEANUP_ALERT_DATA_JOB,
  ENSURE_PARTITIONS_JOB,
  MAINTENANCE_QUEUE,
} from '../src/maintenance/maintenance.processor.js';
import { OUTBOX_RELAY_QUEUE } from '../src/outbox/outbox-relay.processor.js';
import { OUTBOX_ROUTES_TOKEN } from '../src/outbox/outbox.routes.js';
import { QueueService } from '../src/queue/queue.service.js';
import { openTestDatabase } from './support/test-database.js';
import { dropTestSearchIndices, testEnv } from './support/test-env.js';

const CONSUMER_QUEUE = 'e2e-consumer';

async function waitFor<T>(probe: () => Promise<T | undefined>, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error('waitFor: timed out');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

describe('Worker (e2e)', () => {
  let database: TestDatabase;
  let db: Database;
  let env: Env;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    database = await createTestDatabase({ migrate: true });
    db = openTestDatabase(database.url, 'bholtav-worker-e2e');
    // Drop next month's partitions, so the start-up maintenance run has something to create.
    const next = new Date();
    next.setUTCDate(1);
    next.setUTCMonth(next.getUTCMonth() + 1);
    const month = next.toISOString().slice(0, 7).replace('-', '');
    for (const table of MONTHLY_PARTITIONED_TABLES) {
      await db.primary.execute(sql`DROP TABLE ${sql.identifier(`${table}_p${month}`)}`);
    }

    env = testEnv({ DATABASE_URL: database.url, OUTBOX_POLL_INTERVAL_MS: '200' });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(env)] })
      .overrideProvider(OUTBOX_ROUTES_TOKEN)
      .useValue({ 'user.created': [CONSUMER_QUEUE] })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    const queues = app.get(QueueService);
    for (const name of [CONSUMER_QUEUE, OUTBOX_RELAY_QUEUE, MAINTENANCE_QUEUE]) {
      await queues.queue(name).obliterate({ force: true });
    }
    await app.close();
    await dropTestSearchIndices(env);
    await db.close();
    await database.drop();
  });

  it('GET /health reports Redis, PostgreSQL and OpenSearch as up', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    const body = response.json<HealthResponse>();
    expect(body.service).toBe('worker');
    expect(body.checks.redis?.status).toBe('up');
    expect(body.checks.database?.status).toBe('up');
    expect(body.checks.opensearch?.status).toBe('up');
  });

  it('the scheduled relay job publishes new outbox events to their queues', async () => {
    const id = await enqueueOutboxEvent(db.primary, {
      aggregateType: 'user',
      aggregateId: 'u-1',
      eventType: 'user.created',
      payload: { source: 'e2e' },
    });

    const publishedAt = await waitFor(async () => {
      const [event] = await db.primary
        .select({ publishedAt: outboxEvents.publishedAt })
        .from(outboxEvents)
        .where(eq(outboxEvents.id, id));
      return event?.publishedAt ?? undefined;
    });
    expect(publishedAt).toBeInstanceOf(Date);

    const job = await app.get(QueueService).queue(CONSUMER_QUEUE).getJob(id);
    expect(job?.name).toBe('user.created');
  });

  it('creates missing monthly partitions at start-up and schedules the daily run', async () => {
    for (const table of MONTHLY_PARTITIONED_TABLES) {
      await waitFor(async () => {
        const { rows } = await db.primary.execute<{ count: number }>(
          sql`SELECT count(*)::int AS count FROM pg_inherits WHERE inhparent = ${table}::regclass`,
        );
        // default + current month + 3 ahead
        return rows[0]?.count === 5 ? true : undefined;
      });
    }

    // Daily housekeeping on the same queue: partitions, and the alert data cleanup (Step 13).
    const schedulers = await app.get(QueueService).queue(MAINTENANCE_QUEUE).getJobSchedulers();
    expect(
      schedulers
        .map((scheduler) => [scheduler.key, scheduler.pattern, scheduler.tz])
        .sort(([a], [b]) => String(a).localeCompare(String(b))),
    ).toEqual([
      [CLEANUP_ALERT_DATA_JOB, '15 1 * * *', 'UTC'],
      [ENSURE_PARTITIONS_JOB, '30 0 * * *', 'UTC'],
    ]);
    // Rows of the recreated month land in a monthly partition, not the default one.
    await db.primary.insert(auditLogs).values({ actorType: 'system', action: 'system.e2e_check' });
    expect(await db.primary.$count(sql`audit_logs_default`)).toBe(0);
  });
});
