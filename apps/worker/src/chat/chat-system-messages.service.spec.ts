import { randomUUID } from 'node:crypto';
import { ListingOutboxEvent, type StoredSystemMessageData, type Tx } from '@bholtav/db';
import { messageSchema } from '@bholtav/validation';
import type { Env } from '../config/env.js';
import type { ChatEmitter } from './chat-emitter.js';
import type {
  ChatSystemMessagesRepository,
  InsertedSystemMessage,
  SystemMessageBatch,
} from './chat-system-messages.repository.js';
import {
  ChatSystemMessagesService,
  LISTING_EVENT_SYSTEM_CODES,
  systemChatMessage,
} from './chat-system-messages.service.js';

const LISTING_ID = randomUUID();

function inserted(): InsertedSystemMessage {
  return {
    messageId: randomUUID(),
    conversationId: randomUUID(),
    buyerId: randomUUID(),
    sellerId: randomUUID(),
    createdAt: new Date('2026-12-23T10:00:00.000Z'),
  };
}

function setup(batches: SystemMessageBatch[], batchSize = 10) {
  const tx = {} as unknown as Tx;
  const insertBatch = vi.fn(
    (_tx: Tx, _listingId: string, _data: StoredSystemMessageData, _after: string | null) => {
      const next = batches.shift();
      if (next === undefined) throw new Error('no more batches');
      return Promise.resolve(next);
    },
  );
  const repository = {
    primary: { transaction: <T>(work: (t: Tx) => Promise<T>) => work(tx) },
    insertBatch,
  };
  const message = vi.fn();
  const service = new ChatSystemMessagesService(
    repository as unknown as ChatSystemMessagesRepository,
    { message } as unknown as ChatEmitter,
    { CHAT_SYSTEM_MESSAGE_BATCH_SIZE: batchSize } as Env,
  );
  return { service, insertBatch, message };
}

describe('ChatSystemMessagesService', () => {
  it('maps sold and archived listings to their notices', () => {
    expect(LISTING_EVENT_SYSTEM_CODES[ListingOutboxEvent.Sold]).toBe('listing.sold');
    expect(LISTING_EVENT_SYSTEM_CODES[ListingOutboxEvent.Archived]).toBe('listing.archived');
    expect(LISTING_EVENT_SYSTEM_CODES[ListingOutboxEvent.Updated]).toBeUndefined();
  });

  it('posts batch after batch and broadcasts each notice to both members after the commit', async () => {
    const first = [inserted(), inserted()];
    const second = [inserted()];
    const { service, insertBatch, message } = setup(
      [
        { scanned: 10, lastConversationId: 'c10', inserted: first },
        { scanned: 3, lastConversationId: 'c13', inserted: second },
      ],
      10,
    );

    await expect(service.handleListingEvent(ListingOutboxEvent.Sold, LISTING_ID)).resolves.toBe(3);

    expect(insertBatch.mock.calls.map((call) => [call[1], call[2], call[3]])).toEqual([
      [LISTING_ID, { code: 'listing.sold', params: {} }, null],
      [LISTING_ID, { code: 'listing.sold', params: {} }, 'c10'],
    ]);
    expect(message).toHaveBeenCalledTimes(3);
    const [members, event] = message.mock.calls[0] as [string[], { conversationId: string }];
    expect(members).toEqual([first[0]?.buyerId, first[0]?.sellerId]);
    expect(event.conversationId).toBe(first[0]?.conversationId);
  });

  it('stops after an empty listing', async () => {
    const { service, message } = setup([{ scanned: 0, lastConversationId: null, inserted: [] }]);
    await expect(service.handleListingEvent(ListingOutboxEvent.Archived, LISTING_ID)).resolves.toBe(
      0,
    );
    expect(message).not.toHaveBeenCalled();
  });

  it('refuses events without a notice', async () => {
    const { service } = setup([]);
    await expect(
      service.handleListingEvent(ListingOutboxEvent.Updated, LISTING_ID),
    ).rejects.toThrow(/No chat system message/);
  });

  it('broadcasts a valid ChatMessage without any personal data', () => {
    const message = systemChatMessage(inserted(), { code: 'listing.sold', params: {} });
    expect(messageSchema.safeParse(message).success).toBe(true);
    expect(message).toMatchObject({
      senderId: null,
      type: 'system',
      text: null,
      image: null,
      offer: null,
      system: { code: 'listing.sold', params: {} },
      createdAt: '2026-12-23T10:00:00.000Z',
    });
  });
});
