import type * as SavedListingViewModule from '../listings/saved-listing.view.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Conversation as ConversationRow, Media as MediaRow, Tx } from '@bholtav/db';
import { ChatErrorCode, UserBlockedCode } from '@bholtav/validation';
import { lockActiveUser } from '../common/active-user.js';
import type { Env } from '../config/env.js';
import { IdempotencyRepository } from '../idempotency/idempotency.repository.js';
import type { StorageService } from '../media/storage.service.js';
import type { BlocksService } from '../moderation/blocks.service.js';
import type { NewAccountLimitsService } from '../moderation/new-account-limits.service.js';
import type { OfferViewsService } from '../offers/offer-views.service.js';
import type { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import type { ChatBroadcaster } from './chat-broadcaster.js';
import type { ChatRepository, ConversationRecord, MessageRecord } from './chat.repository.js';
import { ChatService } from './chat.service.js';

vi.mock('../common/active-user.js', () => ({ lockActiveUser: vi.fn() }));
vi.mock('../listings/saved-listing.view.js', async (importOriginal) => ({
  ...(await importOriginal<typeof SavedListingViewModule>()),
  coverPhotosOf: vi.fn().mockResolvedValue(new Map()),
}));

const BUYER = '0193f1a2-0000-7000-8000-000000000b01';
const SELLER = '0193f1a2-0000-7000-8000-0000000000aa';
const STRANGER = '0193f1a2-0000-7000-8000-000000000b99';
const LISTING = '0193f1a2-0000-7000-8000-000000000001';
const CONVERSATION = '0193f1a2-0000-7000-8000-0000000000c1';
const MESSAGE = '0193f1a2-0000-7000-8000-0000000000d1';
const MEDIA = '0193f1a2-0000-7000-8000-0000000000e1';
const KEY = '5b0c1d0e-1111-4222-8333-944455556666';
const tx = {} as unknown as Tx;

const conversation: ConversationRow = {
  id: CONVERSATION,
  listingId: LISTING,
  buyerId: BUYER,
  sellerId: SELLER,
  createdAt: new Date('2026-12-20T10:00:00.000Z'),
  updatedAt: new Date('2026-12-20T10:00:00.000Z'),
  lastMessageAt: null,
  lastMessageId: null,
  lastMessageSenderId: null,
  lastMessageType: null,
  lastMessagePreview: null,
  buyerLastReadAt: null,
  sellerLastReadAt: null,
  buyerUnreadCount: 0,
  sellerUnreadCount: 0,
  dealAcceptedAt: null,
};

const record: ConversationRecord = {
  row: conversation,
  lastMessageAtExact: null,
  buyerLastReadAtExact: null,
  sellerLastReadAtExact: null,
  listingTitle: 'Teak dining table',
  listingPricePaise: 1_200_000,
  listingStatus: 'active',
  sellerStatus: 'active',
};

function messageRecord(
  overrides: Partial<MessageRecord['row']> = {},
  exact?: string,
): MessageRecord {
  return {
    row: {
      id: MESSAGE,
      conversationId: CONVERSATION,
      senderId: BUYER,
      type: 'text',
      body: 'Is it available?',
      mediaId: null,
      data: null,
      createdAt: new Date('2026-12-20T10:05:00.000Z'),
      ...overrides,
    },
    createdAtExact: exact ?? '2026-12-20T10:05:00.000123Z',
  };
}

const readyPhoto = {
  id: MEDIA,
  ownerId: BUYER,
  purpose: 'chat_image',
  status: 'ready',
  variants: {
    thumb: { key: 'private/chat-images/m/thumb.webp', width: 160, height: 120 },
    medium: { key: 'private/chat-images/m/medium.webp', width: 800, height: 600 },
    large: { key: 'private/chat-images/m/large.webp', width: 1600, height: 1200 },
  },
} as unknown as MediaRow;

function setup(
  state: {
    locked?: ConversationRow | undefined;
    claim?: Awaited<ReturnType<IdempotencyRepository['claim']>>;
    photo?: MediaRow | undefined;
    photoUsed?: boolean;
    readExact?: { buyer: string | null; seller: string | null };
    message?: MessageRecord | undefined;
    /** Either member blocked the other (Step 19). */
    blocked?: boolean;
  } = {},
) {
  const repository = {
    primary: { transaction: (run: (t: Tx) => Promise<unknown>) => run(tx) },
    replica: {},
    findForMember: vi.fn().mockResolvedValue(record),
    lockForMember: vi.fn().mockResolvedValue(
      'locked' in state && state.locked === undefined
        ? undefined
        : {
            row: state.locked ?? conversation,
            buyerLastReadAtExact: state.readExact?.buyer ?? null,
            sellerLastReadAtExact: state.readExact?.seller ?? null,
          },
    ),
    findIdByListingAndBuyer: vi.fn().mockResolvedValue(undefined),
    findStartableListing: vi.fn(),
    insertConversation: vi.fn().mockResolvedValue(CONVERSATION),
    members: vi.fn().mockResolvedValue(new Map()),
    lockMedia: vi.fn().mockResolvedValue('photo' in state ? state.photo : readyPhoto),
    isMediaInMessage: vi.fn().mockResolvedValue(state.photoUsed ?? false),
    insertMessage: vi
      .fn()
      .mockImplementation((_tx: Tx, values: Record<string, unknown>) =>
        Promise.resolve(messageRecord(values)),
      ),
    applyMemberMessage: vi.fn().mockResolvedValue(undefined),
    findMessage: vi.fn().mockResolvedValue('message' in state ? state.message : messageRecord()),
    mediaByIds: vi.fn().mockResolvedValue(new Map([[MEDIA, readyPhoto]])),
    markRead: vi.fn().mockResolvedValue(undefined),
    pageForRole: vi.fn().mockResolvedValue([]),
    messagesPage: vi.fn().mockResolvedValue([]),
    messagesSince: vi.fn().mockResolvedValue([]),
  };
  const idempotency = {
    claim: vi.fn().mockResolvedValue(state.claim ?? { kind: 'new' }),
    complete: vi.fn().mockResolvedValue(undefined),
  };
  const storage = {
    presignDownload: vi
      .fn()
      .mockImplementation((key: string) =>
        Promise.resolve(`https://s3.test/${key}?X-Amz-Signature=sig`),
      ),
  };
  const broadcaster = { message: vi.fn(), read: vi.fn() };
  const limiter = { consume: vi.fn().mockResolvedValue(undefined) };
  const offerViews = { chatOffers: vi.fn().mockResolvedValue(new Map()) };
  const blocks = {
    assertCanContact: vi.fn(() =>
      state.blocked === true
        ? Promise.reject(new ForbiddenException(UserBlockedCode))
        : Promise.resolve(),
    ),
    blockSet: vi.fn(() => Promise.resolve(new Set(state.blocked === true ? [BUYER, SELLER] : []))),
  };
  const newAccountLimits = { assert: vi.fn().mockResolvedValue(undefined) };
  const service = new ChatService(
    repository as unknown as ChatRepository,
    // A real instance (the class has no dependencies) with its two methods mocked.
    Object.assign(new IdempotencyRepository(), idempotency),
    storage as unknown as StorageService,
    broadcaster as unknown as ChatBroadcaster,
    limiter as unknown as RateLimiter,
    { MEDIA_PUBLIC_BASE_URL: 'https://cdn.example.test/media' } as Env,
    offerViews as unknown as OfferViewsService,
    blocks as unknown as BlocksService,
    newAccountLimits as unknown as NewAccountLimitsService,
  );
  return {
    service,
    repository,
    idempotency,
    storage,
    broadcaster,
    limiter,
    offerViews,
    blocks,
    newAccountLimits,
  };
}

beforeEach(() => {
  vi.mocked(lockActiveUser).mockResolvedValue(true);
});

describe('ChatService.send', () => {
  it('saves a text, updates the conversation, records the key and broadcasts to both members', async () => {
    const { service, repository, idempotency, broadcaster, limiter } = setup();
    const message = await service.send(
      BUYER,
      CONVERSATION,
      { type: 'text', text: 'Is it available?' },
      KEY,
    );
    expect(limiter.consume).toHaveBeenCalledWith('user:chat-send', BUYER, expect.anything());
    expect(repository.insertMessage).toHaveBeenCalledWith(tx, {
      conversationId: CONVERSATION,
      senderId: BUYER,
      type: 'text',
      body: 'Is it available?',
      mediaId: null,
    });
    expect(repository.applyMemberMessage).toHaveBeenCalledWith(
      tx,
      expect.anything(),
      'seller',
      'Is it available?',
      {
        conversationId: CONVERSATION,
        messageId: MESSAGE,
        senderId: BUYER,
        recipientId: SELLER,
        type: 'text',
      },
    );
    expect(idempotency.complete).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ userId: BUYER, scope: 'chat.send_message', key: KEY }),
      201,
      { messageId: MESSAGE },
    );
    expect(message).toMatchObject({ id: MESSAGE, type: 'text', text: 'Is it available?' });
    expect(broadcaster.message).toHaveBeenCalledWith([BUYER, SELLER], {
      conversationId: CONVERSATION,
      message,
    });
  });

  it.each(['Call me on 98765 43210', 'pay to ravi@okicici', 'नौ आठ सात छह पांच चार तीन दो एक शून्य'])(
    'refuses contact details before a deal: %s',
    async (text) => {
      const { service, repository, idempotency, broadcaster } = setup();
      await expect(service.send(BUYER, CONVERSATION, { type: 'text', text }, KEY)).rejects.toEqual(
        new BadRequestException(ChatErrorCode.ContactDetailsBlocked),
      );
      expect(repository.insertMessage).not.toHaveBeenCalled();
      expect(idempotency.complete).not.toHaveBeenCalled();
      expect(broadcaster.message).not.toHaveBeenCalled();
    },
  );

  it('allows contact details once a deal is accepted', async () => {
    const { service, repository } = setup({
      locked: { ...conversation, dealAcceptedAt: new Date('2026-12-21T10:00:00.000Z') },
    });
    await service.send(SELLER, CONVERSATION, { type: 'text', text: 'Call me on 9876543210' }, KEY);
    expect(repository.insertMessage).toHaveBeenCalled();
  });

  it('does not flag prices and models', async () => {
    const { service, repository } = setup();
    await service.send(
      BUYER,
      CONVERSATION,
      { type: 'text', text: 'Would you take ₹12,500 for the 2022 model with 128 GB?' },
      KEY,
    );
    expect(repository.insertMessage).toHaveBeenCalled();
  });

  it('answers 404 to a non-member (the conversation lock finds nothing)', async () => {
    const { service, repository } = setup({ locked: undefined });
    await expect(
      service.send(STRANGER, CONVERSATION, { type: 'text', text: 'hi' }, KEY),
    ).rejects.toEqual(new NotFoundException(ChatErrorCode.ConversationNotFound));
    expect(repository.insertMessage).not.toHaveBeenCalled();
  });

  it('replays an earlier send with the same key without saving or broadcasting again', async () => {
    const { service, repository, broadcaster } = setup({
      claim: { kind: 'replay', status: 201, body: { messageId: MESSAGE } },
    });
    const message = await service.send(BUYER, CONVERSATION, { type: 'text', text: 'hi' }, KEY);
    expect(message.id).toBe(MESSAGE);
    expect(repository.insertMessage).not.toHaveBeenCalled();
    expect(broadcaster.message).not.toHaveBeenCalled();
  });

  it('refuses a key reused for another message', async () => {
    const { service } = setup({ claim: { kind: 'mismatch' } });
    await expect(
      service.send(BUYER, CONVERSATION, { type: 'text', text: 'hi' }, KEY),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('refuses an account that is no longer active', async () => {
    vi.mocked(lockActiveUser).mockResolvedValue(false);
    const { service } = setup();
    await expect(
      service.send(BUYER, CONVERSATION, { type: 'text', text: 'hi' }, KEY),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('refuses a message once either member blocked the other (Step 19)', async () => {
    const { service, repository, broadcaster } = setup({ blocked: true });
    await expect(
      service.send(BUYER, CONVERSATION, { type: 'text', text: 'hi' }, KEY),
    ).rejects.toEqual(new ForbiddenException(UserBlockedCode));
    expect(repository.insertMessage).not.toHaveBeenCalled();
    expect(broadcaster.message).not.toHaveBeenCalled();
  });

  it('sends a ready chat photo of the sender with signed links', async () => {
    const { service, repository, storage } = setup();
    repository.insertMessage.mockResolvedValue(
      messageRecord({ type: 'image', body: null, mediaId: MEDIA }),
    );
    const message = await service.send(BUYER, CONVERSATION, { type: 'image', mediaId: MEDIA }, KEY);
    expect(repository.insertMessage).toHaveBeenCalledWith(tx, {
      conversationId: CONVERSATION,
      senderId: BUYER,
      type: 'image',
      body: null,
      mediaId: MEDIA,
    });
    expect(storage.presignDownload).toHaveBeenCalledWith('private/chat-images/m/medium.webp', 3600);
    expect(message.image).toEqual({
      url: 'https://s3.test/private/chat-images/m/medium.webp?X-Amz-Signature=sig',
      width: 800,
      height: 600,
      thumbUrl: 'https://s3.test/private/chat-images/m/thumb.webp?X-Amz-Signature=sig',
    });
  });

  it.each([
    ['missing', { photo: undefined }],
    ["someone else's", { photo: { ...readyPhoto, ownerId: SELLER } }],
    ['a listing photo', { photo: { ...readyPhoto, purpose: 'listing_photo' as const } }],
    ['still processing', { photo: { ...readyPhoto, status: 'processing' as const } }],
    ['already sent', { photoUsed: true }],
  ])('refuses a photo that is %s', async (_name, state) => {
    const { service, repository } = setup(state);
    await expect(
      service.send(BUYER, CONVERSATION, { type: 'image', mediaId: MEDIA }, KEY),
    ).rejects.toEqual(new ConflictException(ChatErrorCode.MediaNotReady));
    expect(repository.insertMessage).not.toHaveBeenCalled();
  });
});

describe('ChatService.markRead', () => {
  it('moves the read time forward, recounts unread and sends a receipt to the other member', async () => {
    const { service, repository, broadcaster, limiter } = setup({
      message: messageRecord({ senderId: BUYER }),
    });
    await service.markRead(SELLER, CONVERSATION, MESSAGE);
    expect(limiter.consume).toHaveBeenCalledWith('user:chat-read', SELLER, expect.anything());
    expect(repository.markRead).toHaveBeenCalledWith(
      tx,
      conversation,
      'seller',
      BUYER,
      '2026-12-20T10:05:00.000123Z',
    );
    expect(broadcaster.read).toHaveBeenCalledWith(BUYER, {
      conversationId: CONVERSATION,
      readerId: SELLER,
      readAt: '2026-12-20T10:05:00.000Z',
    });
  });

  it('never moves the read time back (and sends no receipt)', async () => {
    const { service, repository, broadcaster } = setup({
      readExact: { buyer: null, seller: '2026-12-20T11:00:00.000000Z' },
    });
    await service.markRead(SELLER, CONVERSATION, MESSAGE);
    expect(repository.markRead).toHaveBeenCalledWith(
      tx,
      conversation,
      'seller',
      BUYER,
      '2026-12-20T11:00:00.000000Z',
    );
    expect(broadcaster.read).not.toHaveBeenCalled();
  });

  it('refuses a message of another conversation', async () => {
    const { service, repository } = setup({ message: undefined });
    await expect(service.markRead(SELLER, CONVERSATION, MESSAGE)).rejects.toMatchObject({
      status: 400,
    });
    expect(repository.markRead).not.toHaveBeenCalled();
  });

  it('answers 404 to a non-member', async () => {
    const { service } = setup({ locked: undefined });
    await expect(service.markRead(STRANGER, CONVERSATION, MESSAGE)).rejects.toEqual(
      new NotFoundException(ChatErrorCode.ConversationNotFound),
    );
  });
});

describe('ChatService.start', () => {
  const live = { sellerId: SELLER, status: 'active' as const, sellerStatus: 'active' as const };

  it('returns an existing conversation without counting against the limit', async () => {
    const { service, repository, limiter } = setup();
    repository.findIdByListingAndBuyer.mockResolvedValue(CONVERSATION);
    const result = await service.start(BUYER, LISTING);
    expect(result.created).toBe(false);
    expect(result.conversation.id).toBe(CONVERSATION);
    expect(limiter.consume).not.toHaveBeenCalled();
    expect(repository.insertConversation).not.toHaveBeenCalled();
  });

  it('creates a conversation about a live listing, with the caller as buyer', async () => {
    const { service, repository, limiter } = setup();
    repository.findStartableListing.mockResolvedValue(live);
    const result = await service.start(BUYER, LISTING);
    expect(limiter.consume).toHaveBeenCalledWith('user:chat-start', BUYER, expect.anything());
    expect(repository.insertConversation).toHaveBeenCalledWith(tx, {
      listingId: LISTING,
      buyerId: BUYER,
      sellerId: SELLER,
    });
    expect(result).toMatchObject({ created: true, conversation: { role: 'buyer' } });
  });

  it('applies the new-account chat limit to a new conversation (Step 19)', async () => {
    const { service, repository, newAccountLimits } = setup();
    repository.findStartableListing.mockResolvedValue(live);
    await service.start(BUYER, LISTING);
    expect(newAccountLimits.assert).toHaveBeenCalledWith(tx, BUYER, 'conversation');
  });

  it('refuses a new conversation when either user blocked the other (Step 19)', async () => {
    const { service, repository, blocks } = setup({ blocked: true });
    repository.findStartableListing.mockResolvedValue(live);
    await expect(service.start(BUYER, LISTING)).rejects.toEqual(
      new ForbiddenException(UserBlockedCode),
    );
    expect(blocks.assertCanContact).toHaveBeenCalledWith(tx, BUYER, SELLER);
    expect(repository.insertConversation).not.toHaveBeenCalled();
  });

  it('shows an existing conversation as blocked, without saying who blocked whom', async () => {
    const { service, repository } = setup({ blocked: true });
    repository.findIdByListingAndBuyer.mockResolvedValue(CONVERSATION);
    const result = await service.start(BUYER, LISTING);
    expect(result.conversation.blocked).toBe(true);
  });

  it("refuses the caller's own listing", async () => {
    const { service, repository } = setup();
    repository.findStartableListing.mockResolvedValue({ ...live, sellerId: BUYER });
    await expect(service.start(BUYER, LISTING)).rejects.toEqual(
      new ConflictException(ChatErrorCode.OwnListing),
    );
  });

  it.each([
    ['missing', undefined, NotFoundException],
    ['a draft', { ...live, status: 'draft' as const }, NotFoundException],
    ['of a suspended seller', { ...live, sellerStatus: 'suspended' as const }, NotFoundException],
    ['sold', { ...live, status: 'sold' as const }, ConflictException],
  ])('refuses a listing that is %s', async (_name, listing, type) => {
    const { service, repository } = setup();
    repository.findStartableListing.mockResolvedValue(listing);
    const error = await service.start(BUYER, LISTING).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(type);
    expect(error).toMatchObject({ message: ChatErrorCode.ListingUnavailable });
    expect(repository.insertConversation).not.toHaveBeenCalled();
  });
});

describe('ChatService reads', () => {
  it('answers 404 for a conversation the caller is not a member of', async () => {
    const { service, repository } = setup();
    repository.findForMember.mockResolvedValue(undefined);
    await expect(service.get(STRANGER, CONVERSATION)).rejects.toEqual(
      new NotFoundException(ChatErrorCode.ConversationNotFound),
    );
    await expect(service.messages(STRANGER, CONVERSATION, { limit: 30 })).rejects.toEqual(
      new NotFoundException(ChatErrorCode.ConversationNotFound),
    );
  });

  it('rejects a malformed cursor', async () => {
    const { service } = setup();
    await expect(service.list(BUYER, { cursor: 'bad', limit: 30 })).rejects.toMatchObject({
      status: 400,
    });
  });

  it('merges the buyer and seller sides, newest message first', async () => {
    const { service, repository } = setup();
    const at = (id: string, exact: string): ConversationRecord => ({
      ...record,
      lastMessageAtExact: exact,
      row: {
        ...conversation,
        id,
        lastMessageAt: new Date(exact),
        lastMessageId: MESSAGE,
        lastMessageType: 'text',
      },
    });
    const a = at('0193f1a2-0000-7000-8000-0000000000a1', '2026-12-20T10:00:00.000001Z');
    const b = at('0193f1a2-0000-7000-8000-0000000000a2', '2026-12-20T10:00:00.000003Z');
    const c = at('0193f1a2-0000-7000-8000-0000000000a3', '2026-12-20T10:00:00.000002Z');
    repository.pageForRole.mockImplementation((_user: string, role: string) =>
      Promise.resolve(role === 'buyer' ? [b, a] : [c]),
    );
    const page = await service.list(BUYER, { limit: 2 });
    expect(page.items.map((item) => item.id)).toEqual([b.row.id, c.row.id]);
    expect(page.nextCursor).not.toBeNull();
  });

  it('resyncs with `after`: oldest first, from the given time', async () => {
    const { service, repository } = setup();
    repository.messagesSince.mockResolvedValue([messageRecord()]);
    const page = await service.messages(BUYER, CONVERSATION, {
      limit: 30,
      after: '2026-12-20T10:04:00.000Z',
    });
    expect(repository.messagesSince).toHaveBeenCalledWith(
      conversation,
      '2026-12-20T10:04:00.000Z',
      31,
    );
    expect(page).toMatchObject({ items: [{ id: MESSAGE }], nextCursor: null });
  });
});
