import { describe, expect, it } from '@jest/globals';
import type { MessagePages } from '@/lib/chat/cache';
import { conversation, OTHER_ID, textMessage, VIEWER_ID } from '@/test-utils/chat-fixtures';
import {
  chatOffer,
  COUNTER_OFFER_ID,
  counterOffer,
  negotiation,
  offerMessage,
  offerView,
} from '@/test-utils/offer-fixtures';
import {
  currentNegotiationId,
  messagesWithNegotiation,
  offerWithNegotiation,
  openOfferCounts,
  withDealAccepted,
} from './cache';

const CHAT = conversation(1);
const LISTING_ID = CHAT.listing.id;

describe('offer cache updates', () => {
  it('gives the countered offer its new status and moves the actions to the counter', () => {
    const live = negotiation(CHAT.id, LISTING_ID, {
      role: 'buyer',
      status: 'awaiting_buyer',
      expiresAt: '2099-01-02T00:00:00.000Z',
      offers: [
        offerView({ status: 'countered' }),
        offerView({
          id: COUNTER_OFFER_ID,
          kind: 'seller_counter',
          minPaise: null,
          maxPaise: null,
          pricePaise: 3_300_000,
        }),
      ],
      allowedActions: ['accept', 'counter', 'withdraw'],
    });
    const first = offerWithNegotiation(chatOffer({ allowedActions: ['withdraw'] }), live);
    expect(first).toMatchObject({
      status: 'countered',
      negotiationStatus: 'awaiting_buyer',
      expiresAt: null,
      allowedActions: [],
    });
    const counter = offerWithNegotiation(counterOffer(), live);
    expect(counter).toMatchObject({
      status: 'pending',
      expiresAt: '2099-01-02T00:00:00.000Z',
      allowedActions: ['accept', 'counter', 'withdraw'],
    });
  });

  it('shows the agreed price once accepted', () => {
    const live = negotiation(CHAT.id, LISTING_ID, {
      status: 'accepted',
      expiresAt: null,
      agreedPricePaise: 3_000_000,
      offers: [offerView({ status: 'accepted', acceptedPricePaise: 3_000_000 })],
    });
    expect(offerWithNegotiation(chatOffer({ allowedActions: ['accept'] }), live)).toMatchObject({
      status: 'accepted',
      acceptedPricePaise: 3_000_000,
      negotiationStatus: 'accepted',
      allowedActions: [],
    });
  });

  it('marks "declined automatically" only when the seller view says so', () => {
    const declined = {
      status: 'declined' as const,
      expiresAt: null,
      closedReason: 'declined' as const,
    };
    const offers = [offerView({ status: 'declined' })];
    const seller = negotiation(CHAT.id, LISTING_ID, {
      ...declined,
      offers,
      declinedAutomatically: true,
    });
    const buyer = negotiation(CHAT.id, LISTING_ID, { ...declined, offers, role: 'buyer' });
    expect(offerWithNegotiation(chatOffer(), seller).declinedAutomatically).toBe(true);
    expect(offerWithNegotiation(chatOffer(), buyer)).toMatchObject({
      status: 'declined',
      declinedAutomatically: false,
    });
  });

  it('carries the backup flag', () => {
    const live = negotiation(CHAT.id, LISTING_ID, {
      isBackup: true,
      allowedActions: ['counter', 'decline'],
    });
    expect(offerWithNegotiation(chatOffer(), live)).toMatchObject({
      isBackup: true,
      allowedActions: ['counter', 'decline'],
    });
  });

  it('leaves cards of other negotiations alone', () => {
    const other = chatOffer({ negotiationId: CHAT.id });
    expect(offerWithNegotiation(other, negotiation(CHAT.id, LISTING_ID))).toBe(other);
  });

  it('updates every loaded card of the negotiation, and nothing when none is loaded', () => {
    const card = offerMessage(5, CHAT.id, chatOffer({ allowedActions: ['accept'] }), OTHER_ID);
    const text = textMessage(4, { conversationId: CHAT.id, senderId: VIEWER_ID });
    const data: MessagePages = {
      pages: [{ items: [card, text], nextCursor: null }],
      pageParams: [null],
    };
    const live = negotiation(CHAT.id, LISTING_ID, {
      status: 'withdrawn',
      expiresAt: null,
      offers: [offerView({ status: 'withdrawn' })],
    });
    const updated = messagesWithNegotiation(data, live);
    expect(updated?.pages[0]?.items[0]?.offer).toMatchObject({
      status: 'withdrawn',
      allowedActions: [],
    });
    expect(updated?.pages[0]?.items[1]).toBe(text);

    const textOnly: MessagePages = {
      pages: [{ items: [text], nextCursor: null }],
      pageParams: [null],
    };
    expect(messagesWithNegotiation(textOnly, live)).toBe(textOnly);
    expect(messagesWithNegotiation(undefined, live)).toBeUndefined();
  });

  it('finds the chat’s current negotiation from the newest card', () => {
    const older = offerMessage(2, CHAT.id, chatOffer({ negotiationId: CHAT.id }), OTHER_ID);
    const newer = offerMessage(5, CHAT.id, chatOffer(), OTHER_ID);
    const text = textMessage(6, { conversationId: CHAT.id });
    expect(currentNegotiationId([text, newer, older])).toBe(newer.offer?.negotiationId);
    expect(currentNegotiationId([text])).toBeNull();
  });

  it('marks the deal accepted and counts open offers per listing', () => {
    expect(withDealAccepted(CHAT).dealAccepted).toBe(true);
    const accepted = { ...CHAT, dealAccepted: true };
    expect(withDealAccepted(accepted)).toBe(accepted);
    const counts = openOfferCounts([
      { listingId: 'a', status: 'awaiting_seller' },
      { listingId: 'a', status: 'awaiting_buyer' },
      { listingId: 'b', status: 'awaiting_seller' },
      { listingId: 'b', status: 'declined' },
      { listingId: 'c', status: 'accepted' },
    ]);
    expect([...counts]).toEqual([
      ['a', 2],
      ['b', 1],
    ]);
  });
});
