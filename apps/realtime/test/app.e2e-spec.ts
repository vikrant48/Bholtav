// Integration test: needs the Redis and PostgreSQL from docker-compose.yml (or REDIS_URL /
// TEST_DATABASE_URL pointing at them). Covers sign-in on connect, user rooms, typing events and
// delivery of events emitted through Redis by the API / worker (Step 14).
import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  categories,
  conversations,
  createDatabase,
  type Database,
  listings,
  users,
} from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import type { HealthResponse } from '@bholtav/shared-types';
import {
  type ChatMessageEvent,
  type ChatServerToClientEvents,
  type ChatTypingEvent,
  type RealtimeAck,
  RealtimeErrorCode,
  socketIoRedisKey,
  userRoom,
} from '@bholtav/validation';
import { Emitter } from '@socket.io/redis-emitter';
import { Redis } from 'ioredis';
import { io, type Socket } from 'socket.io-client';
import { createApp } from '../src/app.factory.js';
import { loadEnv } from '../src/config/env.js';
import type { PongPayload } from '../src/events/events.gateway.js';
import { signTestToken, TEST_JWT_SECRET } from './support/tokens.js';

const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
const KEY_PREFIX = `test-${randomBytes(6).toString('hex')}:`;

let database: TestDatabase;
let db: Database;
let app: NestFastifyApplication;
let baseUrl: string;
let redis: Redis;
let emitter: Emitter<ChatServerToClientEvents>;
let buyerId: string;
let sellerId: string;
let strangerId: string;
let conversationId: string;
const sockets: Socket[] = [];

let phoneCounter = 0;
async function user(): Promise<string> {
  phoneCounter += 1;
  const [row] = await db.primary
    .insert(users)
    .values({ phone: `+9198000007${String(phoneCounter).padStart(2, '0')}` })
    .returning();
  if (row === undefined) throw new Error('no user');
  return row.id;
}

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = createDatabase({ url: database.url, applicationName: 'bholtav-realtime-test' });
  buyerId = await user();
  sellerId = await user();
  strangerId = await user();
  const [category] = await db.primary
    .insert(categories)
    .values({ slug: 'realtime-test', name: { en: 'Test' }, attributeSchema: [] })
    .returning();
  if (category === undefined) throw new Error('no category');
  const [listing] = await db.primary
    .insert(listings)
    .values({ sellerId, categoryId: category.id, title: 'Teak sofa' })
    .returning();
  if (listing === undefined) throw new Error('no listing');
  const [conversation] = await db.primary
    .insert(conversations)
    .values({ listingId: listing.id, buyerId, sellerId })
    .returning();
  if (conversation === undefined) throw new Error('no conversation');
  conversationId = conversation.id;

  const env = loadEnv({
    NODE_ENV: 'test',
    REDIS_URL,
    REDIS_KEY_PREFIX: KEY_PREFIX,
    JWT_ACCESS_SECRET: TEST_JWT_SECRET,
    DATABASE_URL: database.url,
    TYPING_EVENTS_PER_SECOND: '5',
  });
  app = await createApp(env);
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${String(port)}`;

  redis = new Redis(REDIS_URL);
  emitter = new Emitter<ChatServerToClientEvents>(redis, { key: socketIoRedisKey(KEY_PREFIX) });
});

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.disconnect();
});

afterAll(async () => {
  await app.close();
  const keys = await redis.keys(`${KEY_PREFIX}*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.close();
  await database.drop();
});

/** Opens a socket; resolves once connected, rejects with the `connect_error` code. */
function connect(token: string | undefined): Promise<Socket> {
  const socket = io(baseUrl, {
    transports: ['websocket'],
    forceNew: true,
    reconnection: false,
    auth: token === undefined ? {} : { token },
  });
  sockets.push(socket);
  return new Promise((resolve, reject) => {
    socket.once('connect', () => {
      resolve(socket);
    });
    socket.once('connect_error', (error: Error & { data?: { code?: string } }) => {
      reject(new Error(error.data?.code ?? error.message));
    });
  });
}

async function connectAs(userId: string, sessionId?: string): Promise<Socket> {
  return connect(
    await signTestToken({ userId, ...(sessionId === undefined ? {} : { sessionId }) }),
  );
}

/** Collects the events of one name a socket receives. */
function collect<T>(socket: Socket, event: string): T[] {
  const received: T[] = [];
  socket.on(event, (payload: T) => {
    received.push(payload);
  });
  return received;
}

const settle = (ms = 300) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

async function typing(socket: Socket, payload: unknown): Promise<RealtimeAck> {
  return (await socket.timeout(5000).emitWithAck('chat:typing', payload)) as RealtimeAck;
}

describe('Realtime service (e2e)', () => {
  it('GET /health reports Redis as up', async () => {
    const response = await fetch(`${baseUrl}/health`);

    expect(response.status).toBe(200);
    const body = (await response.json()) as HealthResponse;
    expect(body.status).toBe('ok');
    expect(body.checks.redis?.status).toBe('up');
  });

  it('answers a Socket.IO ping on a signed-in socket', async () => {
    const socket = await connectAs(buyerId);
    const pong = (await socket.timeout(5000).emitWithAck('ping')) as PongPayload;
    expect(Number.isNaN(Date.parse(pong.serverTime))).toBe(false);
  });

  describe('sign-in on connect', () => {
    it('refuses a socket without a token or with an invalid one', async () => {
      await expect(connect(undefined)).rejects.toThrow(RealtimeErrorCode.Unauthenticated);
      await expect(connect('not-a-token')).rejects.toThrow(RealtimeErrorCode.Unauthenticated);
      await expect(
        connect(
          await signTestToken({
            userId: buyerId,
            secret: 'local_only_someone_elses_secret_0123456789abcdef',
          }),
        ),
      ).rejects.toThrow(RealtimeErrorCode.Unauthenticated);
      await expect(
        connect(await signTestToken({ userId: buyerId, expiresInSeconds: -5 })),
      ).rejects.toThrow(RealtimeErrorCode.Unauthenticated);
    });

    it('refuses a token of a signed-out session (the API’s blocklist)', async () => {
      const sessionId = randomUUID();
      await redis.set(`${KEY_PREFIX}revoked-session:${sessionId}`, '1', 'EX', 60);
      await expect(connectAs(buyerId, sessionId)).rejects.toThrow(
        RealtimeErrorCode.Unauthenticated,
      );
    });

    it('closes the socket when its access token expires', async () => {
      const socket = await connect(await signTestToken({ userId: buyerId, expiresInSeconds: 2 }));
      const reason = await new Promise<string>((resolve) => {
        socket.once('disconnect', resolve);
      });
      expect(reason).toBe('io server disconnect');
    });
  });

  describe('user rooms and emitted events', () => {
    it('delivers an event emitted through Redis to that user only', async () => {
      const buyer = await connectAs(buyerId);
      const buyerOtherDevice = await connectAs(buyerId);
      const seller = await connectAs(sellerId);
      const buyerGot = collect<ChatMessageEvent>(buyer, 'chat:message');
      const otherDeviceGot = collect<ChatMessageEvent>(buyerOtherDevice, 'chat:message');
      const sellerGot = collect<ChatMessageEvent>(seller, 'chat:message');

      const event: ChatMessageEvent = {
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
      };
      emitter.to(userRoom(buyerId)).emit('chat:message', event);
      await settle();

      expect(buyerGot).toEqual([event]);
      expect(otherDeviceGot).toEqual([event]);
      expect(sellerGot).toEqual([]);
    });

    it('never lets a client join another room', async () => {
      const stranger = await connectAs(strangerId);
      const got = collect<ChatMessageEvent>(stranger, 'chat:message');
      // There is no join event: an unknown event is ignored and nothing reaches the stranger.
      stranger.emit('join', userRoom(buyerId));
      await settle(100);
      emitter.to(userRoom(buyerId)).emit('chat:read', {
        conversationId,
        readerId: sellerId,
        readAt: new Date().toISOString(),
      });
      await settle();
      expect(got).toEqual([]);
    });
  });

  describe('chat:typing', () => {
    it('reaches only the other member of the conversation', async () => {
      const buyer = await connectAs(buyerId);
      const seller = await connectAs(sellerId);
      const stranger = await connectAs(strangerId);
      const buyerGot = collect<ChatTypingEvent>(buyer, 'chat:typing');
      const sellerGot = collect<ChatTypingEvent>(seller, 'chat:typing');
      const strangerGot = collect<ChatTypingEvent>(stranger, 'chat:typing');

      await expect(typing(buyer, { conversationId, isTyping: true })).resolves.toEqual({
        ok: true,
      });
      await settle();
      expect(sellerGot).toEqual([{ conversationId, userId: buyerId, isTyping: true }]);
      expect(buyerGot).toEqual([]);
      expect(strangerGot).toEqual([]);
    });

    it('refuses non-members, unknown conversations and malformed payloads', async () => {
      const stranger = await connectAs(strangerId);
      const seller = await connectAs(sellerId);
      const sellerGot = collect<ChatTypingEvent>(seller, 'chat:typing');

      await expect(typing(stranger, { conversationId, isTyping: true })).resolves.toEqual({
        error: RealtimeErrorCode.ConversationNotFound,
      });
      await expect(
        typing(stranger, { conversationId: randomUUID(), isTyping: true }),
      ).resolves.toEqual({ error: RealtimeErrorCode.ConversationNotFound });
      await expect(typing(stranger, { conversationId, isTyping: 'yes' })).resolves.toEqual({
        error: RealtimeErrorCode.Invalid,
      });
      await settle();
      expect(sellerGot).toEqual([]);
    });

    it('rate limits a user’s typing events', async () => {
      const seller = await connectAs(sellerId);
      const acks = await Promise.all(
        Array.from({ length: 12 }, () => typing(seller, { conversationId, isTyping: true })),
      );
      expect(acks).toContainEqual({ error: RealtimeErrorCode.RateLimited });
    });

    it('closes the socket of a session signed out after it connected', async () => {
      const sessionId = randomUUID();
      const buyer = await connectAs(buyerId, sessionId);
      await redis.set(`${KEY_PREFIX}revoked-session:${sessionId}`, '1', 'EX', 60);
      const disconnected = new Promise<string>((resolve) => {
        buyer.once('disconnect', resolve);
      });
      await expect(typing(buyer, { conversationId, isTyping: true })).resolves.toEqual({
        error: RealtimeErrorCode.Unauthenticated,
      });
      await expect(disconnected).resolves.toBe('io server disconnect');
    });
  });
});
