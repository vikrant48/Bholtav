import { randomUUID } from 'node:crypto';
import type { ChatMessageCreatedPayload } from '@bholtav/db';
import type { Redis } from 'ioredis';
import type { Env } from '../config/env.js';
import type { QueueService } from '../queue/queue.service.js';
import { ChatPushService } from './chat-push.service.js';
import type { ChatPushContext, NotificationsRepository } from './notifications.repository.js';
import type { PresenceReader } from './push-limits.js';
import type { PushService } from './push.service.js';

const env = { CHAT_PUSH_DELAY_SECONDS: 15 } as Env;

function setup(options: { online?: boolean; context?: ChatPushContext } = {}) {
  const keys = new Map<string, string>();
  const redis = {
    set: vi.fn((key: string, value: string) => {
      if (keys.has(key)) return Promise.resolve(null);
      keys.set(key, value);
      return Promise.resolve('OK');
    }),
    del: vi.fn((key: string) => Promise.resolve(keys.delete(key) ? 1 : 0)),
  };
  const add = vi.fn().mockResolvedValue(undefined);
  const repository = {
    chatPushContext: vi.fn().mockResolvedValue(
      options.context ?? {
        unreadCount: 3,
        senderName: 'Asha',
        latest: { type: 'text', body: 'Is it still available?' },
      },
    ),
  };
  const presence = { isOnline: vi.fn().mockResolvedValue(options.online ?? false) };
  const push = { send: vi.fn().mockResolvedValue({ sent: 1, failed: 0 }) };
  const service = new ChatPushService(
    env,
    redis as unknown as Redis,
    { queue: () => ({ add }) } as unknown as QueueService,
    repository as unknown as NotificationsRepository,
    presence as unknown as PresenceReader,
    push as unknown as PushService,
  );
  return { service, add, push, presence };
}

function message(conversationId: string, recipientId: string): ChatMessageCreatedPayload {
  return {
    conversationId,
    messageId: randomUUID(),
    senderId: randomUUID(),
    recipientId,
    type: 'text',
  };
}

describe('ChatPushService', () => {
  it('batches several messages into one delayed push', async () => {
    const { service, add, push } = setup();
    const conversationId = randomUUID();
    const recipientId = randomUUID();

    expect(await service.onMessageCreated('e1', message(conversationId, recipientId))).toBe(
      'scheduled',
    );
    expect(await service.onMessageCreated('e2', message(conversationId, recipientId))).toBe(
      'batched',
    );
    expect(await service.onMessageCreated('e3', message(conversationId, recipientId))).toBe(
      'batched',
    );
    expect(add).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith(
      'chat-message',
      { recipientId, conversationId },
      expect.objectContaining({ delay: 15_000 }),
    );

    await service.sendBatch({ recipientId, conversationId });
    expect(push.send).toHaveBeenCalledTimes(1);
    expect(push.send).toHaveBeenCalledWith(
      {
        userId: recipientId,
        conversationId,
        content: {
          type: 'chat.message',
          senderName: 'Asha',
          count: 3,
          preview: { kind: 'text', text: 'Is it still available?' },
        },
      },
      {},
    );

    // The batch is closed: the next message opens a new one.
    expect(await service.onMessageCreated('e4', message(conversationId, recipientId))).toBe(
      'scheduled',
    );
  });

  it('sends nothing while the recipient has the app open', async () => {
    const { service, push } = setup({ online: true });
    expect(
      await service.sendBatch({ recipientId: randomUUID(), conversationId: randomUUID() }),
    ).toEqual({ skipped: 'online' });
    expect(push.send).not.toHaveBeenCalled();
  });

  it('sends nothing once the chat was read', async () => {
    const { service, push } = setup({
      context: { unreadCount: 0, senderName: null, latest: null },
    });
    expect(
      await service.sendBatch({ recipientId: randomUUID(), conversationId: randomUUID() }),
    ).toEqual({ skipped: 'read' });
    expect(push.send).not.toHaveBeenCalled();
  });

  it('never pushes system messages', async () => {
    const { service, add } = setup();
    const payload = { ...message(randomUUID(), randomUUID()), type: 'system' as const };
    expect(await service.onMessageCreated('e1', payload)).toBe('skipped');
    expect(add).not.toHaveBeenCalled();
  });
});
