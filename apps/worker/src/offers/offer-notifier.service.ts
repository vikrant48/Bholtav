import { Injectable } from '@nestjs/common';
import type { Negotiation, StoredSystemMessageData, Tx } from '@bholtav/db';
import type {
  ChatMessageEvent,
  ChatSystemCode,
  MarketplaceSettings,
  OfferUpdatedEvent,
} from '@bholtav/validation';
import { ChatEmitter } from '../chat/chat-emitter.js';
import { systemChatMessage } from '../chat/chat-system-messages.service.js';
import { negotiationView } from './negotiation-view.js';
import { OffersRepository } from './offers.repository.js';

/** A saved chat message for both members of its conversation. */
export interface ChatBroadcast {
  readonly userIds: readonly string[];
  readonly event: ChatMessageEvent;
}

/** One member's view of a changed negotiation. */
export interface OfferUpdate {
  readonly userId: string;
  readonly event: OfferUpdatedEvent;
}

/** What to broadcast once the transaction of a change has committed. */
export interface OfferBroadcast {
  readonly messages: readonly ChatBroadcast[];
  readonly updates: readonly OfferUpdate[];
}

export const EMPTY_BROADCAST: OfferBroadcast = { messages: [], updates: [] };

/**
 * Builds and sends the live events of the offers jobs: system notices in chats (`chat:message`)
 * and every member's own view of a changed negotiation (`offer:updated`). Views are built inside the
 * transaction (the state just written), events are sent only after the commit: members only ever
 * see saved state. Best effort, like chat: apps refetch on reconnect.
 */
@Injectable()
export class OfferNotifier {
  constructor(
    private readonly repository: OffersRepository,
    private readonly emitter: ChatEmitter,
  ) {}

  /**
   * Saves a system notice into a negotiation's (or an order's, Step 17: params `{ orderId }`)
   * conversation; returns its broadcast.
   */
  async systemMessage(
    tx: Tx,
    negotiation: Pick<Negotiation, 'conversationId' | 'buyerId' | 'sellerId'>,
    code: ChatSystemCode,
    params: StoredSystemMessageData['params'] = {},
  ): Promise<ChatBroadcast> {
    const data: StoredSystemMessageData = { code, params };
    const saved = await this.repository.insertSystemMessage(tx, negotiation.conversationId, data);
    return {
      userIds: [negotiation.buyerId, negotiation.sellerId],
      event: {
        conversationId: saved.conversationId,
        message: systemChatMessage(
          { ...saved, buyerId: negotiation.buyerId, sellerId: negotiation.sellerId },
          data,
        ),
      },
    };
  }

  /**
   * The buyer's and the seller's views of these negotiations, from the rows as they are now in the
   * transaction (each negotiation once).
   */
  async updates(
    tx: Tx,
    rows: readonly Negotiation[],
    settings: MarketplaceSettings,
    now: Date,
  ): Promise<OfferUpdate[]> {
    const unique = [...new Map(rows.map((row) => [row.id, row])).values()];
    const context = await this.repository.viewContext(tx, unique);
    return unique.flatMap((negotiation): OfferUpdate[] => {
      const listingStatus = context.listingStatus.get(negotiation.listingId);
      if (listingStatus === undefined) return [];
      const input = {
        negotiation,
        offers: context.offersByNegotiation.get(negotiation.id) ?? [],
        reservation: context.reservationByNegotiation.get(negotiation.id) ?? null,
        listingStatus,
        reservedBuyerId: context.reservedBuyer.get(negotiation.listingId) ?? null,
        settings,
        now,
      };
      return [
        {
          userId: negotiation.buyerId,
          event: {
            conversationId: negotiation.conversationId,
            negotiation: negotiationView(input, 'buyer'),
          },
        },
        {
          userId: negotiation.sellerId,
          event: {
            conversationId: negotiation.conversationId,
            negotiation: negotiationView(input, 'seller'),
          },
        },
      ];
    });
  }

  /** Sends a committed change: notices first, then the updated cards. Never throws. */
  send(broadcast: OfferBroadcast): void {
    for (const message of broadcast.messages) {
      this.emitter.message(message.userIds, message.event);
    }
    for (const update of broadcast.updates) {
      this.emitter.offerUpdated(update.userId, update.event);
    }
  }
}
