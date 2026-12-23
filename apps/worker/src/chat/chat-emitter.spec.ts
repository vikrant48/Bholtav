import { randomUUID } from 'node:crypto';
import type { Env } from '../config/env.js';
import { ChatEmitter, type PublishClient } from './chat-emitter.js';

const env = { REDIS_URL: 'redis://localhost:6379', REDIS_KEY_PREFIX: 'unit:' } as Env;

function event() {
  const conversationId = randomUUID();
  return {
    conversationId,
    message: {
      id: randomUUID(),
      conversationId,
      senderId: null,
      type: 'system' as const,
      text: null,
      image: null,
      offer: null,
      system: { code: 'listing.sold', params: {} },
      createdAt: new Date().toISOString(),
    },
  };
}

describe('ChatEmitter', () => {
  it('publishes on the realtime adapter channels of the shared key', () => {
    const publish = vi.fn(() => Promise.resolve(1));
    const emitter = new ChatEmitter(env, { publish } satisfies PublishClient);
    const userId = randomUUID();

    emitter.message([userId], event());
    emitter.message([userId, randomUUID()], event());

    // One room: the room's channel. Several rooms: the namespace channel.
    expect(publish.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      `unit:socket.io#/#user:${userId}#`,
      'unit:socket.io#/#',
    ]);
  });

  it('never throws or leaves a rejected promise when Redis fails', async () => {
    const publish = vi.fn(() => Promise.reject(new Error('Connection is closed.')));
    const emitter = new ChatEmitter(env, { publish });
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      expect(() => {
        emitter.message([randomUUID()], event());
      }).not.toThrow();
      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('sends offer:updated to the one user whose view it is', () => {
    const publish = vi.fn(() => Promise.resolve(1));
    const emitter = new ChatEmitter(env, { publish } satisfies PublishClient);
    const userId = randomUUID();
    // Only the routing matters here; the payload is the API's / worker's per-member view.
    emitter.offerUpdated(userId, {
      conversationId: randomUUID(),
    } as unknown as Parameters<ChatEmitter['offerUpdated']>[1]);
    expect(publish.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      `unit:socket.io#/#user:${userId}#`,
    ]);
  });

  it('sends nothing without recipients', () => {
    const publish = vi.fn(() => Promise.resolve(1));
    new ChatEmitter(env, { publish }).message([], event());
    expect(publish).not.toHaveBeenCalled();
  });
});
