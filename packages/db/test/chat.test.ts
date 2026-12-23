// Integration test: needs the PostgreSQL from docker-compose.yml.
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  categories,
  ChatOutboxEvent,
  type Conversation,
  conversations,
  createDatabase,
  type Database,
  enqueueChatEvent,
  ensureMonthlyPartitions,
  imageVariantKeyFor,
  type Listing,
  listings,
  media,
  mediaUploadKey,
  messages,
  MONTHLY_PARTITIONED_TABLES,
  outboxEvents,
  privateImageVariantKey,
  users,
} from '../src/index.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

let database: TestDatabase;
let db: Database;
let sellerId: string;
let buyerId: string;
let otherId: string;
let categoryId: string;

const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = createDatabase({ url: database.url, applicationName: 'bholtav-db-chat-test' });
  const [seller, buyer, other] = await db.primary
    .insert(users)
    .values([{ phone: '+919700000301' }, { phone: '+919700000302' }, { phone: '+919700000303' }])
    .returning();
  if (seller === undefined || buyer === undefined || other === undefined) {
    throw new Error('no users');
  }
  sellerId = seller.id;
  buyerId = buyer.id;
  otherId = other.id;
  const [category] = await db.primary
    .insert(categories)
    .values({ slug: 'chat-test-furniture', name: { en: 'Furniture' } })
    .returning();
  if (category === undefined) throw new Error('no category');
  categoryId = category.id;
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

/** The data of an offer card (Step 15 shape). */
function offerData() {
  return {
    negotiationId: randomUUID(),
    offerId: randomUUID(),
    round: 1,
    kind: 'buyer_range' as const,
    minPaise: 100_000,
    maxPaise: 120_000,
  };
}

async function draftListing(): Promise<Listing> {
  const [row] = await db.primary
    .insert(listings)
    .values({
      sellerId,
      categoryId,
      title: 'Teak wood dining table',
      description: 'Six seater dining table, solid teak, a few light scratches on top.',
      condition: 'good',
      pricePaise: 1_500_000,
      location: { lat: 28.61394, lng: 77.20902 },
    })
    .returning();
  if (row === undefined) throw new Error('no listing');
  return row;
}

async function conversation(values: Partial<Conversation> = {}): Promise<Conversation> {
  const listing = await draftListing();
  const [row] = await db.primary
    .insert(conversations)
    .values({ listingId: listing.id, buyerId, sellerId, ...values })
    .returning();
  if (row === undefined) throw new Error('no conversation');
  return row;
}

describe('conversations', () => {
  it('is unique per listing and buyer, with zero unread counts', async () => {
    const row = await conversation();
    expect(row).toMatchObject({
      buyerUnreadCount: 0,
      sellerUnreadCount: 0,
      lastMessageAt: null,
      dealAcceptedAt: null,
    });
    expect(
      await sqlState(
        db.primary.insert(conversations).values({ listingId: row.listingId, buyerId, sellerId }),
      ),
    ).toBe(UNIQUE_VIOLATION);
  });

  it('refuses a buyer who is the seller, and a seller who does not own the listing', async () => {
    const listing = await draftListing();
    expect(
      await sqlState(
        db.primary
          .insert(conversations)
          .values({ listingId: listing.id, buyerId: sellerId, sellerId }),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(
        db.primary
          .insert(conversations)
          .values({ listingId: listing.id, buyerId, sellerId: otherId }),
      ),
    ).toBe(CHECK_VIOLATION);
  });

  it('keeps the last message columns consistent', async () => {
    const row = await conversation();
    const now = new Date();
    // Time without an ID.
    expect(
      await sqlState(
        db.primary
          .update(conversations)
          .set({ lastMessageAt: now, lastMessageType: 'text' })
          .where(eq(conversations.id, row.id)),
      ),
    ).toBe(CHECK_VIOLATION);
    // A preview for an image message.
    expect(
      await sqlState(
        db.primary
          .update(conversations)
          .set({
            lastMessageAt: now,
            lastMessageId: randomUUID(),
            lastMessageType: 'image',
            lastMessageSenderId: buyerId,
            lastMessagePreview: 'hello',
          })
          .where(eq(conversations.id, row.id)),
      ),
    ).toBe(CHECK_VIOLATION);
    // A preview longer than 120 characters.
    expect(
      await sqlState(
        db.primary
          .update(conversations)
          .set({
            lastMessageAt: now,
            lastMessageId: randomUUID(),
            lastMessageType: 'text',
            lastMessageSenderId: buyerId,
            lastMessagePreview: 'a'.repeat(121),
          })
          .where(eq(conversations.id, row.id)),
      ),
    ).toBe(CHECK_VIOLATION);
    // A system message with a sender.
    expect(
      await sqlState(
        db.primary
          .update(conversations)
          .set({
            lastMessageAt: now,
            lastMessageId: randomUUID(),
            lastMessageType: 'system',
            lastMessageSenderId: buyerId,
          })
          .where(eq(conversations.id, row.id)),
      ),
    ).toBe(CHECK_VIOLATION);
    // Negative unread count.
    expect(
      await sqlState(
        db.primary
          .update(conversations)
          .set({ sellerUnreadCount: -1 })
          .where(eq(conversations.id, row.id)),
      ),
    ).toBe(CHECK_VIOLATION);
    const [updated] = await db.primary
      .update(conversations)
      .set({
        lastMessageAt: now,
        lastMessageId: randomUUID(),
        lastMessageType: 'text',
        lastMessageSenderId: buyerId,
        lastMessagePreview: 'Is it still available?',
        sellerUnreadCount: 1,
      })
      .where(eq(conversations.id, row.id))
      .returning();
    expect(updated?.updatedAt.getTime()).toBeGreaterThanOrEqual(row.updatedAt.getTime());
    expect(updated?.sellerUnreadCount).toBe(1);
  });

  it('is deleted with its listing, messages included', async () => {
    const row = await conversation();
    await db.primary
      .insert(messages)
      .values({ conversationId: row.id, senderId: buyerId, type: 'text', body: 'Hi' });
    await db.primary.delete(listings).where(eq(listings.id, row.listingId));
    expect(
      await db.primary.select().from(messages).where(eq(messages.conversationId, row.id)),
    ).toEqual([]);
  });
});

describe('messages', () => {
  it('stores rows in the monthly partition and far-future rows in the default one', async () => {
    const row = await conversation();
    const [now] = await db.primary
      .insert(messages)
      .values({ conversationId: row.id, senderId: buyerId, type: 'text', body: 'Hello' })
      .returning();
    const [future] = await db.primary
      .insert(messages)
      .values({
        conversationId: row.id,
        senderId: sellerId,
        type: 'text',
        body: 'Later',
        createdAt: new Date('2099-01-15T00:00:00Z'),
      })
      .returning();
    const { rows } = await db.primary.execute<{ id: string; partition: string }>(
      sql`SELECT id, tableoid::regclass::text AS partition FROM messages`,
    );
    const month = new Date().toISOString().slice(0, 7).replace('-', '');
    expect(rows.find((r) => r.id === now?.id)?.partition).toBe(`messages_p${month}`);
    expect(rows.find((r) => r.id === future?.id)?.partition).toBe('messages_default');
    await db.primary.execute(sql`TRUNCATE messages_default`);
  });

  it('checks the content of each type', async () => {
    const row = await conversation();
    const base = { conversationId: row.id, senderId: buyerId };
    const refused = [
      { ...base, type: 'text' as const },
      { ...base, type: 'text' as const, body: '' },
      { ...base, type: 'text' as const, body: ' padded ' },
      { ...base, type: 'text' as const, body: 'a'.repeat(2001) },
      { ...base, type: 'image' as const },
      { ...base, type: 'image' as const, body: 'caption', mediaId: randomUUID() },
      { ...base, type: 'offer' as const },
      { ...base, type: 'offer' as const, data: offerData(), body: 'x' },
      { conversationId: row.id, type: 'text' as const, body: 'no sender' },
      { ...base, type: 'system' as const, data: { code: 'listing.sold', params: {} } },
      { conversationId: row.id, senderId: null, type: 'system' as const },
    ];
    for (const values of refused) {
      expect(await sqlState(db.primary.insert(messages).values(values))).toBe(CHECK_VIOLATION);
    }
    expect(
      await sqlState(
        db.primary.execute(
          sql`INSERT INTO messages (conversation_id, sender_id, type, body)
              VALUES (${row.id}, ${buyerId}, 'voice', 'x')`,
        ),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(
        db.primary.execute(
          sql`INSERT INTO messages (conversation_id, type, data)
              VALUES (${row.id}, 'system', '[]'::jsonb)`,
        ),
      ),
    ).toBe(CHECK_VIOLATION);
    const accepted = await db.primary
      .insert(messages)
      .values([
        { ...base, type: 'text', body: 'a'.repeat(2000) },
        { ...base, type: 'offer', data: offerData() },
        { conversationId: row.id, type: 'system', data: { code: 'listing.sold', params: {} } },
      ])
      .returning();
    expect(accepted).toHaveLength(3);
  });

  it('references a real conversation and a real photo', async () => {
    const row = await conversation();
    expect(
      await sqlState(
        db.primary
          .insert(messages)
          .values({ conversationId: randomUUID(), senderId: buyerId, type: 'text', body: 'x' }),
      ),
    ).toBe(FOREIGN_KEY_VIOLATION);
    expect(
      await sqlState(
        db.primary
          .insert(messages)
          .values({
            conversationId: row.id,
            senderId: buyerId,
            type: 'image',
            mediaId: randomUUID(),
          }),
      ),
    ).toBe(FOREIGN_KEY_VIOLATION);
  });

  it('keeps a chat photo while a message uses it', async () => {
    const row = await conversation();
    const id = randomUUID();
    const variants = {
      thumb: { key: privateImageVariantKey(id, 'thumb'), width: 1, height: 1 },
      medium: { key: privateImageVariantKey(id, 'medium'), width: 1, height: 1 },
      large: { key: privateImageVariantKey(id, 'large'), width: 1, height: 1 },
    };
    await db.primary.insert(media).values({
      id,
      ownerId: buyerId,
      purpose: 'chat_image',
      status: 'ready',
      contentType: 'image/jpeg',
      byteSize: 1000,
      storageKey: mediaUploadKey(id),
      width: 1,
      height: 1,
      variants,
      uploadExpiresAt: new Date(Date.now() + 3600_000),
    });
    await db.primary
      .insert(messages)
      .values({ conversationId: row.id, senderId: buyerId, type: 'image', mediaId: id });
    expect(await sqlState(db.primary.delete(media).where(eq(media.id, id)))).toBe(
      FOREIGN_KEY_VIOLATION,
    );
  });

  it('has its partitions kept ready by the maintenance helper', async () => {
    expect(MONTHLY_PARTITIONED_TABLES).toContain('messages');
    expect(await ensureMonthlyPartitions(db.primary, 'messages', 3)).toEqual({
      created: 0,
      rowsInDefault: false,
    });
  });
});

describe('chat storage keys', () => {
  it('keeps chat photos out of the public images/ prefix', () => {
    const id = randomUUID();
    expect(imageVariantKeyFor('chat_image', id, 'medium')).toBe(
      `private/chat-images/${id}/medium.webp`,
    );
    expect(imageVariantKeyFor('listing_photo', id, 'medium')).toBe(`images/${id}/medium.webp`);
  });
});

describe('chat outbox events', () => {
  it('records chat.message_created with the conversation as aggregate', async () => {
    const payload = {
      conversationId: randomUUID(),
      messageId: randomUUID(),
      senderId: buyerId,
      recipientId: sellerId,
      type: 'text' as const,
    };
    const id = await enqueueChatEvent(db.primary, ChatOutboxEvent.MessageCreated, payload);
    const [event] = await db.primary.select().from(outboxEvents).where(eq(outboxEvents.id, id));
    expect(event).toMatchObject({
      aggregateType: 'conversation',
      aggregateId: payload.conversationId,
      eventType: 'chat.message_created',
      payload,
    });
  });
});
