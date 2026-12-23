// Integration test: needs the PostgreSQL and Redis from docker-compose.yml.
import { randomUUID } from 'node:crypto';
import {
  and,
  conversations,
  eq,
  idempotencyKeys,
  media,
  mediaUploadKey,
  messages,
  type NewMedia,
  outboxEvents,
  privateImageVariantKey,
} from '@bholtav/db';
import {
  type AuthSession,
  CHAT_IMAGE_URL_TTL_SECONDS,
  ChatErrorCode,
  type ChatMessage,
  type ChatUnread,
  type Conversation,
  type ConversationsPage,
  type Media,
  type MessagesPage,
  socketIoRedisKey,
  ValidationMessage,
} from '@bholtav/validation';
import { Redis } from 'ioredis';
import { authHeader, MeHarness } from './support/me-harness.js';

const harness = new MeHarness('chat-test', '83400');
let buyer: AuthSession;
let seller: AuthSession;
let stranger: AuthSession;
/** Receives what the API publishes for the realtime service. */
let subscriber: Redis;
const published: { channel: string; payload: Buffer }[] = [];

beforeAll(async () => {
  await harness.start();
  buyer = await harness.signIn();
  seller = await harness.signIn();
  stranger = await harness.signIn();
  for (const session of [buyer, seller, stranger]) {
    const response = await harness.app.inject({
      method: 'PUT',
      url: '/v1/me/profile',
      headers: authHeader(session),
      payload: {
        displayName: `User ${session.user.id.slice(-4)}`,
        defaultLocation: null,
        defaultLocality: null,
        preferredLanguage: 'en',
      },
    });
    expect(response.statusCode, response.body).toBe(200);
  }
  subscriber = new Redis(harness.env.REDIS_URL);
  subscriber.on('pmessageBuffer', (_pattern: Buffer, channel: Buffer, payload: Buffer) => {
    published.push({ channel: channel.toString(), payload });
  });
  await subscriber.psubscribe(`${socketIoRedisKey(harness.env.REDIS_KEY_PREFIX)}#*`);
});

afterAll(async () => {
  await subscriber.quit();
  await harness.stop();
});

const start = (session: AuthSession, listingId: string) =>
  harness.app.inject({
    method: 'POST',
    url: '/v1/conversations',
    headers: authHeader(session),
    payload: { listingId },
  });

const send = (
  session: AuthSession,
  conversationId: string,
  payload: Record<string, unknown>,
  key: string | null = randomUUID(),
) =>
  harness.app.inject({
    method: 'POST',
    url: `/v1/conversations/${conversationId}/messages`,
    headers: { ...authHeader(session), ...(key === null ? {} : { 'idempotency-key': key }) },
    payload,
  });

async function get<T>(session: AuthSession, url: string): Promise<T> {
  const response = await harness.app.inject({ method: 'GET', url, headers: authHeader(session) });
  expect(response.statusCode, response.body).toBe(200);
  expect(response.headers['cache-control']).toBe('private, no-store');
  return response.json<T>();
}

async function openChat(): Promise<Conversation> {
  const listing = await harness.listing(seller.user.id, { title: 'Pixel 7 phone' });
  const response = await start(buyer, listing.id);
  expect(response.statusCode, response.body).toBe(201);
  return response.json<Conversation>();
}

/** A processed chat photo of the owner, as the worker leaves it (private sizes). */
async function chatPhoto(ownerId: string): Promise<string> {
  const id = randomUUID();
  const row: NewMedia = {
    id,
    ownerId,
    purpose: 'chat_image',
    status: 'ready',
    contentType: 'image/jpeg',
    byteSize: 1000,
    storageKey: mediaUploadKey(id),
    width: 800,
    height: 600,
    variants: {
      thumb: { key: privateImageVariantKey(id, 'thumb'), width: 200, height: 150 },
      medium: { key: privateImageVariantKey(id, 'medium'), width: 600, height: 450 },
      large: { key: privateImageVariantKey(id, 'large'), width: 800, height: 600 },
    },
    uploadExpiresAt: new Date(Date.now() + 3600_000),
    processedAt: new Date(),
  };
  await harness.db.primary.insert(media).values(row);
  return id;
}

async function waitForPublished(predicate: (payload: Buffer) => boolean): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (published.some((entry) => predicate(entry.payload))) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('nothing published');
}

describe('/v1/conversations', () => {
  it('needs a signed-in user', async () => {
    const response = await harness.app.inject({ method: 'GET', url: '/v1/conversations' });
    expect(response.statusCode).toBe(401);
  });

  it('starts a chat once per listing and buyer, and does not list it before a message', async () => {
    const listing = await harness.listing(seller.user.id);
    const first = await start(buyer, listing.id);
    expect(first.statusCode, first.body).toBe(201);
    const conversation = first.json<Conversation>();
    expect(conversation).toMatchObject({
      role: 'buyer',
      listing: { id: listing.id, status: 'active', pricePaise: 1_500_000 },
      otherUser: { id: seller.user.id },
      lastMessage: null,
      unreadCount: 0,
      dealAccepted: false,
    });
    // No private field names (the listing title itself may say "phone").
    expect(JSON.stringify(conversation)).not.toMatch(
      /"[^"]*(phone|email|minPrice|location)[^"]*":/i,
    );

    const again = await start(buyer, listing.id);
    expect(again.statusCode).toBe(200);
    expect(again.json<Conversation>().id).toBe(conversation.id);

    const page = await get<ConversationsPage>(buyer, '/v1/conversations');
    expect(page.items.some((item) => item.id === conversation.id)).toBe(false);
  });

  it('refuses own, closed and missing listings', async () => {
    const own = await harness.listing(buyer.user.id);
    const ownResponse = await start(buyer, own.id);
    expect(ownResponse.statusCode).toBe(409);
    expect(ownResponse.json()).toMatchObject({ message: ChatErrorCode.OwnListing });

    const sold = await harness.listing(seller.user.id, { status: 'sold' });
    const soldResponse = await start(buyer, sold.id);
    expect(soldResponse.statusCode).toBe(409);
    expect(soldResponse.json()).toMatchObject({ message: ChatErrorCode.ListingUnavailable });

    const archived = await harness.listing(seller.user.id, { status: 'archived' });
    const archivedResponse = await start(buyer, archived.id);
    expect(archivedResponse.statusCode).toBe(404);
    expect(archivedResponse.json()).toMatchObject({ message: ChatErrorCode.ListingUnavailable });

    const missing = await start(buyer, '0193f1a2-0000-7000-8000-00000000dead');
    expect(missing.statusCode).toBe(404);
  });

  it('sends, lists, counts unread and marks read (with a receipt for the other member)', async () => {
    const conversation = await openChat();
    const sent = await send(buyer, conversation.id, { type: 'text', text: '  Is it available?  ' });
    expect(sent.statusCode, sent.body).toBe(201);
    expect(sent.headers['cache-control']).toBe('private, no-store');
    const message = sent.json<ChatMessage>();
    expect(message).toMatchObject({
      conversationId: conversation.id,
      senderId: buyer.user.id,
      type: 'text',
      text: 'Is it available?',
      image: null,
    });

    // Broadcast to both members' rooms through the realtime service's Redis adapter.
    await waitForPublished(
      (payload) =>
        payload.includes(message.id) &&
        payload.includes(`user:${buyer.user.id}`) &&
        payload.includes(`user:${seller.user.id}`),
    );

    // The outbox event for push notifications (Step 16).
    const [event] = await harness.db.primary
      .select()
      .from(outboxEvents)
      .where(
        and(
          eq(outboxEvents.eventType, 'chat.message_created'),
          eq(outboxEvents.aggregateId, conversation.id),
        ),
      );
    expect(event?.payload).toEqual({
      conversationId: conversation.id,
      messageId: message.id,
      senderId: buyer.user.id,
      recipientId: seller.user.id,
      type: 'text',
    });

    const sellerList = await get<ConversationsPage>(seller, '/v1/conversations');
    const item = sellerList.items.find((entry) => entry.id === conversation.id);
    expect(item).toMatchObject({
      role: 'seller',
      otherUser: { id: buyer.user.id },
      lastMessage: { type: 'text', preview: 'Is it available?', senderId: buyer.user.id },
      unreadCount: 1,
      otherLastReadAt: null,
    });
    expect((await get<ChatUnread>(seller, '/v1/conversations/unread-count')).unreadCount).toBe(1);
    expect((await get<ChatUnread>(buyer, '/v1/conversations/unread-count')).unreadCount).toBe(0);

    const read = await harness.app.inject({
      method: 'POST',
      url: `/v1/conversations/${conversation.id}/read`,
      headers: authHeader(seller),
      payload: { lastReadMessageId: message.id },
    });
    expect(read.statusCode, read.body).toBe(204);
    expect((await get<ChatUnread>(seller, '/v1/conversations/unread-count')).unreadCount).toBe(0);
    const buyerView = await get<Conversation>(buyer, `/v1/conversations/${conversation.id}`);
    expect(buyerView.otherLastReadAt).toBe(message.createdAt);
    await waitForPublished(
      (payload) => payload.includes('chat:read') && payload.includes(`user:${buyer.user.id}`),
    );

    const history = await get<MessagesPage>(buyer, `/v1/conversations/${conversation.id}/messages`);
    expect(history.items.map((entry) => entry.id)).toEqual([message.id]);
  });

  it('refuses phone numbers and UPI IDs before a deal, and saves nothing', async () => {
    const conversation = await openChat();
    for (const text of [
      'Call me on 98765 43210',
      'pay on ravi@okicici',
      'नौ आठ सात छह पांच चार तीन दो एक शून्य',
    ]) {
      const response = await send(buyer, conversation.id, { type: 'text', text });
      expect(response.statusCode, text).toBe(400);
      expect(response.json()).toMatchObject({ message: ChatErrorCode.ContactDetailsBlocked });
    }
    const rows = await harness.db.primary
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conversation.id));
    expect(rows).toEqual([]);

    // Prices and models are fine.
    const price = await send(buyer, conversation.id, {
      type: 'text',
      text: 'Would you take ₹12,500 for the 2022 model with 128 GB?',
    });
    expect(price.statusCode).toBe(201);

    // After a deal is accepted (Step 15 sets this), contact details may be shared.
    await harness.db.primary
      .update(conversations)
      .set({ dealAcceptedAt: new Date() })
      .where(eq(conversations.id, conversation.id));
    const phone = await send(seller, conversation.id, {
      type: 'text',
      text: 'Call me: 9876543210',
    });
    expect(phone.statusCode).toBe(201);
    expect(
      (await get<Conversation>(seller, `/v1/conversations/${conversation.id}`)).dealAccepted,
    ).toBe(true);
  });

  it('answers 404 to anyone but the two members', async () => {
    const conversation = await openChat();
    const sent = (
      await send(buyer, conversation.id, { type: 'text', text: 'Hello' })
    ).json<ChatMessage>();
    const notFound = { message: ChatErrorCode.ConversationNotFound };
    for (const response of [
      await harness.app.inject({
        method: 'GET',
        url: `/v1/conversations/${conversation.id}`,
        headers: authHeader(stranger),
      }),
      await harness.app.inject({
        method: 'GET',
        url: `/v1/conversations/${conversation.id}/messages`,
        headers: authHeader(stranger),
      }),
      await send(stranger, conversation.id, { type: 'text', text: 'Hi' }),
      await harness.app.inject({
        method: 'POST',
        url: `/v1/conversations/${conversation.id}/read`,
        headers: authHeader(stranger),
        payload: { lastReadMessageId: sent.id },
      }),
    ]) {
      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject(notFound);
    }
    const list = await get<ConversationsPage>(stranger, '/v1/conversations');
    expect(list.items.some((item) => item.id === conversation.id)).toBe(false);
  });

  it('is idempotent per Idempotency-Key, which is required', async () => {
    const conversation = await openChat();
    const missing = await send(buyer, conversation.id, { type: 'text', text: 'Hi' }, null);
    expect(missing.statusCode).toBe(400);
    expect(missing.json()).toMatchObject({
      issues: [{ path: ['idempotency-key'], message: ValidationMessage.Invalid }],
    });

    const key = randomUUID();
    const first = await send(buyer, conversation.id, { type: 'text', text: 'Hi' }, key);
    const retry = await send(buyer, conversation.id, { type: 'text', text: 'Hi' }, key);
    expect(first.statusCode).toBe(201);
    expect(retry.statusCode).toBe(201);
    expect(retry.json<ChatMessage>().id).toBe(first.json<ChatMessage>().id);
    const rows = await harness.db.primary
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conversation.id));
    expect(rows).toHaveLength(1);
    const seller1 = await get<Conversation>(seller, `/v1/conversations/${conversation.id}`);
    expect(seller1.unreadCount).toBe(1);

    const reused = await send(buyer, conversation.id, { type: 'text', text: 'Other' }, key);
    expect(reused.statusCode).toBe(422);

    const [stored] = await harness.db.primary
      .select()
      .from(idempotencyKeys)
      .where(and(eq(idempotencyKeys.userId, buyer.user.id), eq(idempotencyKeys.key, key)));
    expect(stored).toMatchObject({
      scope: 'chat.send_message',
      status: 'completed',
      responseStatus: 201,
    });
  });

  it('keeps chat photos private: signed links for the members only', async () => {
    const conversation = await openChat();
    const photoId = await chatPhoto(buyer.user.id);
    const sent = await send(buyer, conversation.id, { type: 'image', mediaId: photoId });
    expect(sent.statusCode, sent.body).toBe(201);
    const message = sent.json<ChatMessage>();
    expect(message.type).toBe('image');
    expect(message.image?.url).toContain(`private/chat-images/${photoId}/medium.webp`);
    expect(message.image?.url).toContain('X-Amz-Signature=');
    expect(message.image?.thumbUrl).toContain('X-Amz-Signature=');
    // Never the public CDN link of the object (locally the CDN base is the bucket itself, so only
    // the signature tells them apart): the link expires after an hour.
    expect(message.image?.url).not.toBe(
      `${harness.env.MEDIA_PUBLIC_BASE_URL}/private/chat-images/${photoId}/medium.webp`,
    );
    expect(message.image?.url).toContain(`X-Amz-Expires=${String(CHAT_IMAGE_URL_TTL_SECONDS)}`);

    const sellerPage = await get<MessagesPage>(
      seller,
      `/v1/conversations/${conversation.id}/messages`,
    );
    expect(sellerPage.items[0]?.image?.url).toContain('X-Amz-Signature=');

    // The owner's media view links signed URLs too, never the public CDN; others get 404.
    const own = await get<Media>(buyer, `/v1/media/${photoId}`);
    expect(own.image?.variants.medium.url).toContain('X-Amz-Signature=');
    const foreign = await harness.app.inject({
      method: 'GET',
      url: `/v1/media/${photoId}`,
      headers: authHeader(stranger),
    });
    expect(foreign.statusCode).toBe(404);

    // The same photo cannot be sent twice, nor someone else's, nor deleted once sent.
    const twice = await send(buyer, conversation.id, { type: 'image', mediaId: photoId });
    expect(twice.statusCode).toBe(409);
    expect(twice.json()).toMatchObject({ message: ChatErrorCode.MediaNotReady });
    const foreignPhoto = await send(seller, conversation.id, { type: 'image', mediaId: photoId });
    expect(foreignPhoto.statusCode).toBe(409);
    const deleted = await harness.app.inject({
      method: 'DELETE',
      url: `/v1/media/${photoId}`,
      headers: authHeader(buyer),
    });
    expect(deleted.statusCode).toBe(409);

    const list = await get<ConversationsPage>(seller, '/v1/conversations');
    expect(list.items.find((item) => item.id === conversation.id)?.lastMessage).toMatchObject({
      type: 'image',
      preview: null,
    });
  });

  it('pages messages newest first and resyncs with `after`, oldest first', async () => {
    const conversation = await openChat();
    const sent: ChatMessage[] = [];
    for (const text of ['one', 'two', 'three']) {
      const response = await send(text === 'two' ? seller : buyer, conversation.id, {
        type: 'text',
        text,
      });
      sent.push(response.json<ChatMessage>());
    }
    const url = `/v1/conversations/${conversation.id}/messages`;
    const first = await get<MessagesPage>(buyer, `${url}?limit=2`);
    expect(first.items.map((item) => item.text)).toEqual(['three', 'two']);
    expect(first.nextCursor).not.toBeNull();
    const second = await get<MessagesPage>(
      buyer,
      `${url}?limit=2&cursor=${String(first.nextCursor)}`,
    );
    expect(second.items.map((item) => item.text)).toEqual(['one']);
    expect(second.nextCursor).toBeNull();

    const after = encodeURIComponent(sent[0]?.createdAt ?? '');
    const resync = await get<MessagesPage>(buyer, `${url}?after=${after}`);
    expect(resync.items.map((item) => item.text)).toEqual(['two', 'three']);

    const both = await harness.app.inject({
      method: 'GET',
      url: `${url}?after=${after}&cursor=${String(first.nextCursor)}`,
      headers: authHeader(buyer),
    });
    expect(both.statusCode).toBe(400);

    // The buyer reads up to "two": "three" is the buyer's own, so nothing stays unread.
    const read = await harness.app.inject({
      method: 'POST',
      url: `/v1/conversations/${conversation.id}/read`,
      headers: authHeader(buyer),
      payload: { lastReadMessageId: sent[1]?.id },
    });
    expect(read.statusCode).toBe(204);
    expect(
      (await get<Conversation>(buyer, `/v1/conversations/${conversation.id}`)).unreadCount,
    ).toBe(0);
    // Reading an older message does not move the read time back.
    await harness.app.inject({
      method: 'POST',
      url: `/v1/conversations/${conversation.id}/read`,
      headers: authHeader(buyer),
      payload: { lastReadMessageId: sent[0]?.id },
    });
    const sellerView = await get<Conversation>(seller, `/v1/conversations/${conversation.id}`);
    expect(sellerView.otherLastReadAt).toBe(sent[1]?.createdAt);
  });

  it('lists chats of both sides, newest message first, with a cursor', async () => {
    const reader = await harness.signIn();
    const own = await harness.listing(reader.user.id);
    const ids: string[] = [];
    // As buyer of a seller's listing.
    const asBuyer = await start(reader, (await harness.listing(seller.user.id)).id);
    ids.push(asBuyer.json<Conversation>().id);
    await send(reader, ids[0] ?? '', { type: 'text', text: 'first' });
    // As seller: another user writes about the reader's listing.
    const other = await start(buyer, own.id);
    ids.push(other.json<Conversation>().id);
    await send(buyer, ids[1] ?? '', { type: 'text', text: 'second' });

    const first = await get<ConversationsPage>(reader, '/v1/conversations?limit=1');
    expect(first.items.map((item) => [item.id, item.role])).toEqual([[ids[1], 'seller']]);
    const second = await get<ConversationsPage>(
      reader,
      `/v1/conversations?limit=1&cursor=${String(first.nextCursor)}`,
    );
    expect(second.items.map((item) => [item.id, item.role])).toEqual([[ids[0], 'buyer']]);
    expect(second.nextCursor).toBeNull();
  });

  it('shows a listing that went away as unavailable, and keeps the chat', async () => {
    const listing = await harness.listing(seller.user.id, { title: 'Old sofa' });
    const conversation = (await start(buyer, listing.id)).json<Conversation>();
    await send(buyer, conversation.id, { type: 'text', text: 'Still there?' });
    await harness.setStatus(listing.id, { status: 'archived' });
    const view = await get<Conversation>(buyer, `/v1/conversations/${conversation.id}`);
    expect(view.listing).toEqual({
      id: listing.id,
      title: 'Old sofa',
      pricePaise: null,
      status: 'unavailable',
      coverThumbUrl: null,
    });
    // Reopening from the listing still finds the chat.
    const again = await start(buyer, listing.id);
    expect(again.statusCode).toBe(200);
  });
});
