// Integration test: needs the PostgreSQL and Redis from docker-compose.yml. Covers the
// notification dispatcher end to end (Step 16): row (once per event), live unread count, push job,
// push through the transport (a fake injected through DI: test code only), settings and dead
// tokens.
import { randomUUID } from 'node:crypto';
import { type DynamicModule, Module } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import {
  type Database,
  devices,
  eq,
  notificationSettings,
  notifications,
  profiles,
  users,
} from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import type { NotificationContent, NotificationCreatedEvent } from '@bholtav/validation';
import { ChatEmitter } from '../src/chat/chat-emitter.js';
import { ENV, type Env } from '../src/config/env.js';
import { DatabaseModule } from '../src/database/database.module.js';
import type {
  ExpoPushMessage,
  ExpoPushReceipt,
  ExpoPushTicket,
  PushTransport,
} from '../src/notifications/expo-push.client.js';
import { PUSH_TRANSPORT } from '../src/notifications/expo-push.client.js';
import { NotificationDispatcher } from '../src/notifications/notification-dispatcher.service.js';
import {
  PUSH_NOTIFICATIONS_QUEUE,
  PUSH_RECEIPTS_QUEUE,
} from '../src/notifications/notification-queues.js';
import { NotificationsModule } from '../src/notifications/notifications.module.js';
import { type PushJobData, PushService } from '../src/notifications/push.service.js';
import { QueueModule } from '../src/queue/queue.module.js';
import { QueueService } from '../src/queue/queue.service.js';
import { RedisModule } from '../src/redis/redis.module.js';
import { openTestDatabase } from './support/test-database.js';
import { testEnv } from './support/test-env.js';

@Module({})
class TestEnvModule {
  static register(env: Env): DynamicModule {
    return {
      module: TestEnvModule,
      global: true,
      providers: [{ provide: ENV, useValue: env }],
      exports: [ENV],
    };
  }
}

/** Records what would go to Expo; answers with the next queued tickets (default: all ok). */
class FakePushTransport implements PushTransport {
  readonly sent: ExpoPushMessage[][] = [];
  readonly nextTickets: ExpoPushTicket[][] = [];

  send(messages: readonly ExpoPushMessage[]): Promise<ExpoPushTicket[]> {
    this.sent.push([...messages]);
    return Promise.resolve(
      this.nextTickets.shift() ?? messages.map(() => ({ status: 'ok' as const, id: randomUUID() })),
    );
  }

  getReceipts(): Promise<Map<string, ExpoPushReceipt>> {
    return Promise.resolve(new Map<string, ExpoPushReceipt>());
  }
}

let database: TestDatabase;
let db: Database;
let moduleRef: TestingModule;
let dispatcher: NotificationDispatcher;
let push: PushService;
let queues: QueueService;
const transport = new FakePushTransport();
const live: { userId: string; event: NotificationCreatedEvent }[] = [];

let phoneCounter = 0;
async function userWithDevice(language: string): Promise<{ userId: string; deviceId: string }> {
  phoneCounter += 1;
  const [user] = await db.primary
    .insert(users)
    .values({ phone: `+9198000016${String(phoneCounter).padStart(2, '0')}` })
    .returning();
  if (user === undefined) throw new Error('no user');
  await db.primary
    .insert(profiles)
    .values({ userId: user.id, displayName: 'Ravi', preferredLanguage: language });
  const [device] = await db.primary
    .insert(devices)
    .values({
      userId: user.id,
      installationId: randomUUID(),
      platform: 'android',
      pushToken: `ExponentPushToken[${randomUUID()}]`,
      pushTokenUpdatedAt: new Date(),
    })
    .returning();
  if (device === undefined) throw new Error('no device');
  return { userId: user.id, deviceId: device.id };
}

function offerReceived(): NotificationContent {
  return {
    type: 'offer.received',
    data: {
      negotiationId: randomUUID(),
      conversationId: randomUUID(),
      listingId: randomUUID(),
      listingTitle: 'Honda Activa 6G',
      role: 'seller',
      minPaise: 4_000_000,
      maxPaise: 5_000_000,
    },
  };
}

async function pushJob(notificationId: string): Promise<PushJobData> {
  const job = await queues.queue(PUSH_NOTIFICATIONS_QUEUE).getJob(`push-${notificationId}`);
  if (job === undefined) throw new Error('no push job');
  return job.data as PushJobData;
}

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = openTestDatabase(database.url, 'bholtav-worker-push-test');
  const env = testEnv({ DATABASE_URL: database.url });
  moduleRef = await Test.createTestingModule({
    imports: [
      TestEnvModule.register(env),
      RedisModule,
      DatabaseModule,
      QueueModule,
      NotificationsModule,
    ],
  })
    .overrideProvider(PUSH_TRANSPORT)
    .useValue(transport)
    .overrideProvider(ChatEmitter)
    .useValue({
      notificationCreated: (userId: string, event: NotificationCreatedEvent) => {
        live.push({ userId, event });
      },
    })
    .compile();
  dispatcher = moduleRef.get(NotificationDispatcher);
  push = moduleRef.get(PushService);
  queues = moduleRef.get(QueueService);
});

afterAll(async () => {
  for (const name of [PUSH_NOTIFICATIONS_QUEUE, PUSH_RECEIPTS_QUEUE]) {
    await queues.queue(name).obliterate({ force: true });
  }
  await moduleRef.close();
  await db.close();
  await database.drop();
});

beforeEach(() => {
  live.length = 0;
  transport.sent.length = 0;
});

describe('notification dispatcher (e2e)', () => {
  it('writes the row once per event, announces it and pushes it in the user language', async () => {
    const { userId } = await userWithDevice('hi');
    const content = offerReceived();
    const row = { userId, content, dedupeKey: `event-1:${userId}:offer.received` };

    const [saved] = await dispatcher.notify([row]);
    // A redelivered event: no second row.
    await dispatcher.notify([row]);
    if (saved === undefined) throw new Error('not saved');

    const rows = await db.primary
      .select()
      .from(notifications)
      .where(eq(notifications.userId, userId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: saved.id, type: 'offer.received', readAt: null });
    expect(live[0]).toEqual({ userId, event: { unreadCount: 1 } });

    const job = await pushJob(saved.id);
    expect(job).toMatchObject({ userId, notificationId: saved.id, badge: 1 });
    expect(await push.send(job)).toEqual({ sent: 1, failed: 0 });

    const [message] = transport.sent[0] ?? [];
    expect(message).toMatchObject({
      channelId: 'offers',
      priority: 'high',
      badge: 1,
      data: {
        type: 'offer.received',
        notificationId: saved.id,
        url: `/chats/${content.type === 'offer.received' ? content.data.conversationId : ''}`,
      },
    });
    expect(message?.body).toContain('Honda Activa 6G');
    // Receipts are checked later.
    expect(await queues.queue(PUSH_RECEIPTS_QUEUE).getDelayedCount()).toBe(1);
  });

  it('respects the category switch (the row still appears)', async () => {
    const { userId } = await userWithDevice('en');
    await db.primary.insert(notificationSettings).values({ userId, pushOffers: false });

    const [saved] = await dispatcher.notify([
      { userId, content: offerReceived(), dedupeKey: `event-2:${userId}:offer.received` },
    ]);
    if (saved === undefined) throw new Error('not saved');

    expect(await push.send(await pushJob(saved.id))).toEqual({ skipped: 'category_off' });
    expect(transport.sent).toEqual([]);
    expect(live).toEqual([{ userId, event: { unreadCount: 1 } }]);
  });

  it('removes a token Expo reports as no longer registered', async () => {
    const { userId, deviceId } = await userWithDevice('en');
    const [saved] = await dispatcher.notify([
      { userId, content: offerReceived(), dedupeKey: `event-3:${userId}:offer.received` },
    ]);
    if (saved === undefined) throw new Error('not saved');
    transport.nextTickets.push([
      { status: 'error', message: 'not registered', details: { error: 'DeviceNotRegistered' } },
    ]);

    expect(await push.send(await pushJob(saved.id))).toEqual({ sent: 0, failed: 1 });
    const [device] = await db.primary.select().from(devices).where(eq(devices.id, deviceId));
    expect(device?.pushToken).toBeNull();
  });
});
