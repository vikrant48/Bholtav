// Integration test: needs the PostgreSQL and Redis from docker-compose.yml. Covers the system
// notices posted into the chats of sold or removed listings and their broadcast (Step 14).
import { randomUUID } from 'node:crypto';
import {
  categories,
  type Conversation,
  conversations,
  type Database,
  eq,
  ListingOutboxEvent,
  listings,
  messages,
  sql,
  users,
} from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import { type ChatMessageEvent, socketIoRedisKey } from '@bholtav/validation';
import { Redis } from 'ioredis';
import { ChatEmitter } from '../src/chat/chat-emitter.js';
import { ChatSystemMessagesRepository } from '../src/chat/chat-system-messages.repository.js';
import { ChatSystemMessagesService } from '../src/chat/chat-system-messages.service.js';
import type { Env } from '../src/config/env.js';
import { openTestDatabase } from './support/test-database.js';
import { testEnv } from './support/test-env.js';

let database: TestDatabase;
let db: Database;
let env: Env;
let service: ChatSystemMessagesService;
let sellerId: string;
let categoryId: string;
const emitted: { userIds: readonly string[]; event: ChatMessageEvent }[] = [];

let phoneCounter = 0;
async function user(): Promise<string> {
  phoneCounter += 1;
  const [row] = await db.primary
    .insert(users)
    .values({ phone: `+9198000008${String(phoneCounter).padStart(2, '0')}` })
    .returning();
  if (row === undefined) throw new Error('no user');
  return row.id;
}

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = openTestDatabase(database.url, 'bholtav-worker-chat-test');
  env = testEnv({ DATABASE_URL: database.url, CHAT_SYSTEM_MESSAGE_BATCH_SIZE: '10' });
  const recorder = {
    message: (userIds: readonly string[], event: ChatMessageEvent) => {
      emitted.push({ userIds, event });
    },
  };
  service = new ChatSystemMessagesService(
    new ChatSystemMessagesRepository(db),
    recorder as unknown as ChatEmitter,
    env,
  );
  sellerId = await user();
  const [category] = await db.primary
    .insert(categories)
    .values({ slug: 'chat-test', name: { en: 'Test' }, attributeSchema: [] })
    .returning();
  if (category === undefined) throw new Error('no category');
  categoryId = category.id;
});

beforeEach(() => {
  emitted.length = 0;
});

afterAll(async () => {
  await db.close();
  await database.drop();
});

async function listing(): Promise<string> {
  const [row] = await db.primary
    .insert(listings)
    .values({ sellerId, categoryId, title: 'Teak sofa' })
    .returning();
  if (row === undefined) throw new Error('no listing');
  return row.id;
}

/** A conversation as the API leaves it; with `withMessage`, the buyer has written once. */
async function conversation(listingId: string, withMessage = true): Promise<Conversation> {
  const buyerId = await user();
  const [row] = await db.primary
    .insert(conversations)
    .values({ listingId, buyerId, sellerId })
    .returning();
  if (row === undefined) throw new Error('no conversation');
  if (!withMessage) return row;
  const [message] = await db.primary
    .insert(messages)
    .values({ conversationId: row.id, senderId: buyerId, type: 'text', body: 'Is it available?' })
    .returning();
  if (message === undefined) throw new Error('no message');
  const [updated] = await db.primary
    .update(conversations)
    .set({
      lastMessageAt: message.createdAt,
      lastMessageId: message.id,
      lastMessageSenderId: buyerId,
      lastMessageType: 'text',
      lastMessagePreview: 'Is it available?',
      sellerUnreadCount: 1,
    })
    .where(eq(conversations.id, row.id))
    .returning();
  if (updated === undefined) throw new Error('no update');
  return updated;
}

async function systemMessagesOf(conversationId: string) {
  return db.primary
    .select()
    .from(messages)
    .where(sql`${messages.conversationId} = ${conversationId} AND ${messages.type} = 'system'`);
}

async function reload(id: string): Promise<Conversation> {
  const [row] = await db.primary.select().from(conversations).where(eq(conversations.id, id));
  if (row === undefined) throw new Error('gone');
  return row;
}

describe('chat system messages', () => {
  it('posts "sold" into every chat of the listing and broadcasts it to both members', async () => {
    const listingId = await listing();
    const first = await conversation(listingId);
    const second = await conversation(listingId);
    const silent = await conversation(listingId, false);

    await expect(service.handleListingEvent(ListingOutboxEvent.Sold, listingId)).resolves.toBe(2);

    for (const chat of [first, second]) {
      const [notice, ...rest] = await systemMessagesOf(chat.id);
      expect(rest).toEqual([]);
      expect(notice).toMatchObject({
        senderId: null,
        type: 'system',
        body: null,
        mediaId: null,
        data: { code: 'listing.sold', params: {} },
      });
      const after = await reload(chat.id);
      expect(after).toMatchObject({
        lastMessageId: notice?.id,
        lastMessageType: 'system',
        lastMessageSenderId: null,
        lastMessagePreview: null,
        // A notice is not an unread message.
        sellerUnreadCount: 1,
        buyerUnreadCount: 0,
      });
      expect(after.lastMessageAt?.getTime()).toBe(notice?.createdAt.getTime());

      const broadcast = emitted.find((entry) => entry.event.conversationId === chat.id);
      expect(broadcast?.userIds).toEqual([chat.buyerId, sellerId]);
      expect(broadcast?.event.message).toMatchObject({
        id: notice?.id,
        type: 'system',
        senderId: null,
        system: { code: 'listing.sold', params: {} },
      });
    }

    // A chat nobody wrote in stays empty (and unlisted).
    expect(await systemMessagesOf(silent.id)).toEqual([]);
    expect((await reload(silent.id)).lastMessageAt).toBeNull();
  });

  it('posts nothing twice when the job runs again', async () => {
    const listingId = await listing();
    const chat = await conversation(listingId);
    await service.handleListingEvent(ListingOutboxEvent.Archived, listingId);
    emitted.length = 0;

    await expect(service.handleListingEvent(ListingOutboxEvent.Archived, listingId)).resolves.toBe(
      0,
    );
    expect(await systemMessagesOf(chat.id)).toHaveLength(1);
    expect(emitted).toEqual([]);

    // A different notice is still posted.
    await expect(service.handleListingEvent(ListingOutboxEvent.Sold, listingId)).resolves.toBe(1);
    expect((await systemMessagesOf(chat.id)).map((m) => m.data)).toEqual(
      expect.arrayContaining([
        { code: 'listing.archived', params: {} },
        { code: 'listing.sold', params: {} },
      ]),
    );
  });

  it('handles listings with more chats than one batch', async () => {
    const listingId = await listing();
    const chats = [];
    for (let i = 0; i < 12; i += 1) chats.push(await conversation(listingId));

    await expect(service.handleListingEvent(ListingOutboxEvent.Sold, listingId)).resolves.toBe(12);
    for (const chat of chats) expect(await systemMessagesOf(chat.id)).toHaveLength(1);
    expect(new Set(emitted.map((entry) => entry.event.conversationId)).size).toBe(12);
  });
});

describe('ChatEmitter (Redis)', () => {
  it('publishes on the channels the realtime service subscribes to', async () => {
    const subscriber = new Redis(env.REDIS_URL);
    // A dropped connection reconnects (and re-subscribes) by itself; do not leave it unhandled.
    subscriber.on('error', () => undefined);
    const emitter = new ChatEmitter(env);
    let resend: NodeJS.Timeout | undefined;
    try {
      const channels: string[] = [];
      await subscriber.psubscribe(`${socketIoRedisKey(env.REDIS_KEY_PREFIX)}#*`);
      const received = new Promise<void>((resolve) => {
        subscriber.on('pmessageBuffer', (_pattern: Buffer, channel: Buffer) => {
          channels.push(channel.toString());
          resolve();
        });
      });
      const userId = randomUUID();
      const conversationId = randomUUID();
      const send = () => {
        emitter.message([userId], {
          conversationId,
          message: {
            id: randomUUID(),
            conversationId,
            senderId: null,
            type: 'system',
            text: null,
            image: null,
            offer: null,
            system: { code: 'listing.sold', params: {} },
            createdAt: new Date().toISOString(),
          },
        });
      };
      send();
      // Broadcasts are best effort (no retry): under a heavily loaded Redis a publish made while
      // the emitter's connection is being re-established can be lost, so send again until one
      // arrives. Every message must still arrive on the user room's channel only.
      resend = setInterval(send, 1_000);
      await received;
      expect(new Set(channels)).toEqual(
        new Set([`${socketIoRedisKey(env.REDIS_KEY_PREFIX)}#/#user:${userId}#`]),
      );
    } finally {
      clearInterval(resend);
      await emitter.onApplicationShutdown();
      await subscriber.quit();
    }
  });
});
