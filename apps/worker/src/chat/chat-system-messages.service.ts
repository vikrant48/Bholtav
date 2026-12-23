import { Inject, Injectable, Logger } from '@nestjs/common';
import { ListingOutboxEvent, type StoredSystemMessageData } from '@bholtav/db';
import type { ChatMessage, ChatSystemCode } from '@bholtav/validation';
import { ENV, type Env } from '../config/env.js';
import { ChatEmitter } from './chat-emitter.js';
import {
  ChatSystemMessagesRepository,
  type InsertedSystemMessage,
  type SystemMessageBatch,
} from './chat-system-messages.repository.js';

/** The system message each listing event posts into the listing's chats. */
export const LISTING_EVENT_SYSTEM_CODES: Readonly<Partial<Record<string, ChatSystemCode>>> = {
  [ListingOutboxEvent.Sold]: 'listing.sold',
  [ListingOutboxEvent.Archived]: 'listing.archived',
  // Step 15: deals, expiries and reservations post their own `offer.*` notices, in the
  // transaction of the change (API offers service, worker offers jobs).
};

/** The `chat:message` payload of a saved system message (the same shape the API returns). */
export function systemChatMessage(
  message: InsertedSystemMessage,
  data: StoredSystemMessageData,
): ChatMessage {
  return {
    id: message.messageId,
    conversationId: message.conversationId,
    senderId: null,
    type: 'system',
    text: null,
    image: null,
    offer: null,
    system: { code: data.code, params: { ...data.params } },
    createdAt: message.createdAt.toISOString(),
  };
}

/**
 * Posts system notices into chats (Step 14): when a listing is sold or removed, both members of
 * every chat about it see "This item has been sold." / "The seller removed this listing."
 * Conversations are handled in batches (one transaction each); each saved notice is then
 * broadcast to the two members. Safe to run twice for the same event.
 */
@Injectable()
export class ChatSystemMessagesService {
  private readonly logger = new Logger('ChatSystemMessages');

  constructor(
    private readonly repository: ChatSystemMessagesRepository,
    private readonly emitter: ChatEmitter,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Handles a listing outbox event. Returns how many notices were posted. */
  async handleListingEvent(eventType: string, listingId: string): Promise<number> {
    const code = LISTING_EVENT_SYSTEM_CODES[eventType];
    if (code === undefined) throw new Error(`No chat system message for ${eventType}`);
    return this.post(listingId, { code, params: {} });
  }

  async post(listingId: string, data: StoredSystemMessageData): Promise<number> {
    const batchSize = this.env.CHAT_SYSTEM_MESSAGE_BATCH_SIZE;
    let afterId: string | null = null;
    let posted = 0;
    for (;;) {
      const after: string | null = afterId;
      const batch: SystemMessageBatch = await this.repository.primary.transaction((tx) =>
        this.repository.insertBatch(tx, listingId, data, after, batchSize),
      );
      // After the commit: members only ever see saved messages.
      for (const message of batch.inserted) {
        this.emitter.message([message.buyerId, message.sellerId], {
          conversationId: message.conversationId,
          message: systemChatMessage(message, data),
        });
      }
      posted += batch.inserted.length;
      if (batch.scanned < batchSize || batch.lastConversationId === null) break;
      afterId = batch.lastConversationId;
    }
    if (posted > 0) {
      this.logger.log(`Listing ${listingId}: ${data.code} posted in ${String(posted)} chat(s)`);
    }
    return posted;
  }
}
