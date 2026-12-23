import type {
  Conversation as ConversationRow,
  Media as MediaRow,
  Message as MessageRow,
} from '@bholtav/db';
import { type ChatOffer, conversationSchema, messageSchema } from '@bholtav/validation';
import type { ConversationRecord, MemberRecord } from './chat.repository.js';
import { otherMemberOf, roleOf, toChatMessage, toConversation } from './chat.view.js';

const BUYER = '0193f1a2-0000-7000-8000-000000000b01';
const SELLER = '0193f1a2-0000-7000-8000-0000000000aa';
const LISTING = '0193f1a2-0000-7000-8000-000000000001';
const CONVERSATION = '0193f1a2-0000-7000-8000-0000000000c1';
const MESSAGE = '0193f1a2-0000-7000-8000-0000000000d1';
const MEDIA = '0193f1a2-0000-7000-8000-0000000000e1';
const BASE = 'https://cdn.example.test/media';

const row: ConversationRow = {
  id: CONVERSATION,
  listingId: LISTING,
  buyerId: BUYER,
  sellerId: SELLER,
  createdAt: new Date('2026-12-20T10:00:00.000Z'),
  updatedAt: new Date('2026-12-20T10:05:00.000Z'),
  lastMessageAt: new Date('2026-12-20T10:05:00.000Z'),
  lastMessageId: MESSAGE,
  lastMessageSenderId: BUYER,
  lastMessageType: 'text',
  lastMessagePreview: 'Is it still available?',
  buyerLastReadAt: new Date('2026-12-20T10:05:00.000Z'),
  sellerLastReadAt: null,
  buyerUnreadCount: 0,
  sellerUnreadCount: 3,
  dealAcceptedAt: null,
};

const record: ConversationRecord = {
  row,
  lastMessageAtExact: '2026-12-20T10:05:00.000000Z',
  buyerLastReadAtExact: '2026-12-20T10:05:00.000000Z',
  sellerLastReadAtExact: null,
  listingTitle: 'Teak dining table',
  listingPricePaise: 1_200_000,
  listingStatus: 'active',
  sellerStatus: 'active',
};

const avatar = {
  id: MEDIA,
  status: 'ready',
  variants: {
    thumb: { key: 'images/a/thumb.webp', width: 160, height: 160 },
    medium: { key: 'images/a/medium.webp', width: 800, height: 800 },
    large: { key: 'images/a/large.webp', width: 1600, height: 1600 },
  },
} as unknown as MediaRow;

const sellerMember: MemberRecord = {
  id: SELLER,
  status: 'active',
  displayName: 'Asha',
  avatar,
};

describe('roleOf / otherMemberOf', () => {
  it('tells the side and the other member', () => {
    expect(roleOf(row, BUYER)).toBe('buyer');
    expect(roleOf(row, SELLER)).toBe('seller');
    expect(otherMemberOf(row, BUYER)).toBe(SELLER);
    expect(otherMemberOf(row, SELLER)).toBe(BUYER);
  });
});

describe('toConversation', () => {
  it("shows the buyer the seller, the buyer's unread count and the seller's read time", () => {
    const view = toConversation(record, BUYER, sellerMember, undefined, BASE);
    expect(conversationSchema.parse(view)).toEqual(view);
    expect(view).toMatchObject({
      id: CONVERSATION,
      role: 'buyer',
      listing: { id: LISTING, title: 'Teak dining table', pricePaise: 1_200_000, status: 'active' },
      otherUser: { id: SELLER, displayName: 'Asha', avatarUrl: `${BASE}/images/a/thumb.webp` },
      lastMessage: { type: 'text', preview: 'Is it still available?', senderId: BUYER },
      unreadCount: 0,
      otherLastReadAt: null,
      dealAccepted: false,
    });
  });

  it("shows the seller the buyer's read time and the seller's unread count", () => {
    const buyer: MemberRecord = { id: BUYER, status: 'active', displayName: 'Ravi', avatar: null };
    const view = toConversation(record, SELLER, buyer, undefined, BASE);
    expect(view).toMatchObject({
      role: 'seller',
      otherUser: { id: BUYER, displayName: 'Ravi', avatarUrl: null },
      unreadCount: 3,
      otherLastReadAt: '2026-12-20T10:05:00.000000Z',
    });
  });

  it('hides a deleted account behind a null name', () => {
    const deleted: MemberRecord = { ...sellerMember, status: 'deleted' };
    const view = toConversation(record, BUYER, deleted, undefined, BASE);
    expect(view.otherUser).toEqual({ id: SELLER, displayName: null, avatarUrl: null });
  });

  it('shows a listing buyers can no longer open as unavailable', () => {
    const view = toConversation(
      { ...record, listingStatus: 'archived' },
      BUYER,
      sellerMember,
      avatar,
      BASE,
    );
    expect(view.listing).toEqual({
      id: LISTING,
      title: 'Teak dining table',
      pricePaise: null,
      status: 'unavailable',
      coverThumbUrl: null,
    });
  });

  it('uses the cover thumbnail and has no last message before the first one', () => {
    const empty: ConversationRecord = {
      ...record,
      lastMessageAtExact: null,
      row: {
        ...row,
        lastMessageAt: null,
        lastMessageId: null,
        lastMessageSenderId: null,
        lastMessageType: null,
        lastMessagePreview: null,
      },
    };
    const view = toConversation(empty, BUYER, sellerMember, avatar, BASE);
    expect(view.lastMessage).toBeNull();
    expect(view.listing.coverThumbUrl).toBe(`${BASE}/images/a/thumb.webp`);
  });

  it('never contains private fields', () => {
    const json = JSON.stringify(toConversation(record, BUYER, sellerMember, undefined, BASE));
    expect(json).not.toMatch(/phone|email|minPrice|location/i);
  });
});

describe('toChatMessage', () => {
  const message: MessageRow = {
    id: MESSAGE,
    conversationId: CONVERSATION,
    senderId: BUYER,
    type: 'text',
    body: 'Hello',
    mediaId: null,
    data: null,
    createdAt: new Date('2026-12-20T10:05:00.000Z'),
  };

  it('renders text', () => {
    const view = toChatMessage(message, undefined);
    expect(view).toEqual({
      id: MESSAGE,
      conversationId: CONVERSATION,
      senderId: BUYER,
      type: 'text',
      text: 'Hello',
      image: null,
      offer: null,
      system: null,
      createdAt: '2026-12-20T10:05:00.000Z',
    });
    expect(messageSchema.parse(view)).toEqual(view);
  });

  it('renders a photo with the signed links only', () => {
    const image: MessageRow = { ...message, type: 'image', body: null, mediaId: MEDIA };
    const media = { ...avatar, purpose: 'chat_image' } as MediaRow;
    const view = toChatMessage(image, {
      media,
      signed: {
        url: 'https://s3.test/medium?X-Amz-Signature=a',
        thumbUrl: 'https://s3.test/thumb?X-Amz-Signature=b',
      },
    });
    expect(view?.image).toEqual({
      url: 'https://s3.test/medium?X-Amz-Signature=a',
      width: 800,
      height: 800,
      thumbUrl: 'https://s3.test/thumb?X-Amz-Signature=b',
    });
    expect(messageSchema.safeParse(view).success).toBe(true);
  });

  it('leaves out a photo that is no longer available', () => {
    const image: MessageRow = { ...message, type: 'image', body: null, mediaId: MEDIA };
    expect(toChatMessage(image, undefined)).toBeUndefined();
    const deleted = { ...avatar, status: 'deleted' } as MediaRow;
    expect(
      toChatMessage(image, {
        media: deleted,
        signed: { url: 'https://a.test', thumbUrl: 'https://b.test' },
      }),
    ).toBeUndefined();
  });

  it('renders system notices from their data and offer cards from their live state', () => {
    const system: MessageRow = {
      ...message,
      senderId: null,
      type: 'system',
      body: null,
      data: { code: 'listing.sold', params: {} },
    };
    expect(toChatMessage(system, undefined)?.system).toEqual({ code: 'listing.sold', params: {} });

    const offer: MessageRow = {
      ...message,
      type: 'offer',
      body: null,
      data: {
        negotiationId: '0193f1a2-0000-7000-8000-0000000000f0',
        offerId: '0193f1a2-0000-7000-8000-0000000000f1',
        round: 1,
        kind: 'buyer_range',
        minPaise: 900_000,
        maxPaise: 1_000_000,
      },
    };
    const live: ChatOffer = {
      negotiationId: '0193f1a2-0000-7000-8000-0000000000f0',
      offerId: '0193f1a2-0000-7000-8000-0000000000f1',
      round: 1,
      maxRounds: 3,
      kind: 'buyer_range',
      minPaise: 900_000,
      maxPaise: 1_000_000,
      pricePaise: null,
      message: null,
      status: 'pending',
      acceptedPricePaise: null,
      declinedAutomatically: false,
      negotiationStatus: 'awaiting_seller',
      expiresAt: '2026-12-21T10:05:00.000Z',
      isBackup: false,
      allowedActions: ['withdraw'],
    };
    const view = toChatMessage(offer, undefined, live);
    expect(view?.offer).toEqual(live);
    expect(messageSchema.safeParse(view).success).toBe(true);
    // Without its live state (offer row missing, not readable) the card is left out.
    expect(toChatMessage(offer, undefined)).toBeUndefined();
  });

  it('leaves out stored data that does not match its type', () => {
    const broken: MessageRow = {
      ...message,
      senderId: null,
      type: 'system',
      body: null,
      data: { code: 'NOT A CODE', params: {} },
    };
    expect(toChatMessage(broken, undefined)).toBeUndefined();
  });
});
