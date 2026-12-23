import type { ChatMessage, ChatOffer, Conversation } from '@bholtav/api-client';
import type { NegotiationView } from '@bholtav/validation';
import type { ConversationPages, MessagePages } from '@/lib/chat/cache';

/*
 * Pure updates of cached chat data from a negotiation as the viewer sees it: the answer of the
 * viewer's own action, or an `offer:updated` event. Offer cards show the LIVE state of their offer.
 */

/**
 * An offer card with the negotiation's current state. Only the pending offer has a deadline and
 * actions; "declined automatically" is on the declined buyer range only (and the server sends it
 * to the seller only).
 */
export function offerWithNegotiation(offer: ChatOffer, negotiation: NegotiationView): ChatOffer {
  if (offer.negotiationId !== negotiation.id) return offer;
  const live = negotiation.offers.find((item) => item.id === offer.offerId);
  const status = live?.status ?? offer.status;
  const pending = status === 'pending';
  return {
    ...offer,
    maxRounds: negotiation.maxProposals,
    status,
    acceptedPricePaise: live?.acceptedPricePaise ?? offer.acceptedPricePaise,
    declinedAutomatically:
      negotiation.declinedAutomatically && offer.kind === 'buyer_range' && status === 'declined',
    negotiationStatus: negotiation.status,
    expiresAt: pending ? (negotiation.expiresAt ?? live?.expiresAt ?? null) : null,
    isBackup: negotiation.isBackup,
    allowedActions: pending ? negotiation.allowedActions : [],
  };
}

/** Every loaded offer card of the negotiation, updated. Unchanged data is returned as is. */
export function messagesWithNegotiation(
  data: MessagePages | undefined,
  negotiation: NegotiationView,
): MessagePages | undefined {
  if (data === undefined) return undefined;
  const isCard = (message: ChatMessage): boolean =>
    message.offer !== null && message.offer.negotiationId === negotiation.id;
  if (!data.pages.some((page) => page.items.some(isCard))) return data;
  const pages = data.pages.map((page) => ({
    ...page,
    items: page.items.map((message): ChatMessage => {
      if (message.offer === null || message.offer.negotiationId !== negotiation.id) return message;
      return { ...message, offer: offerWithNegotiation(message.offer, negotiation) };
    }),
  }));
  return { ...data, pages };
}

/** The newest offer card's negotiation in the loaded messages (the chat's current one). */
export function currentNegotiationId(messages: readonly ChatMessage[]): string | null {
  // Messages are newest first.
  return messages.find((message) => message.offer !== null)?.offer?.negotiationId ?? null;
}

/** A conversation after an accepted deal: contact details may be shared from now on. */
export function withDealAccepted(conversation: Conversation): Conversation {
  return conversation.dealAccepted ? conversation : { ...conversation, dealAccepted: true };
}

export function listWithDealAccepted(
  data: ConversationPages | undefined,
  conversationId: string,
): ConversationPages | undefined {
  if (data === undefined) return undefined;
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      items: page.items.map((item) => (item.id === conversationId ? withDealAccepted(item) : item)),
    })),
  };
}

/** Open offers per listing (seller's "My listings"), from the seller's open negotiations. */
export function openOfferCounts(
  negotiations: readonly Pick<NegotiationView, 'listingId' | 'status'>[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const negotiation of negotiations) {
    if (negotiation.status !== 'awaiting_seller' && negotiation.status !== 'awaiting_buyer')
      continue;
    counts.set(negotiation.listingId, (counts.get(negotiation.listingId) ?? 0) + 1);
  }
  return counts;
}
