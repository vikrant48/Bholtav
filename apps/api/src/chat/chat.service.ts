import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Media as MediaRow, Message as MessageRow, Tx } from '@bholtav/db';
import {
  AuthErrorCode,
  CHAT_IMAGE_URL_TTL_SECONDS,
  ChatErrorCode,
  type ChatMessage,
  type ChatUnread,
  type Conversation,
  type ConversationsPage,
  type ConversationsQuery,
  findContactDetails,
  type MessagesPage,
  type MessagesQuery,
  messagePreview,
  type SendMessageRequest,
  ValidationMessage,
} from '@bholtav/validation';
import { lockActiveUser } from '../common/active-user.js';
import { type TimeKeyset, timeKeysetCursor } from '../common/keyset.js';
import { createValidationException } from '../common/validation-exception.js';
import { ENV, type Env } from '../config/env.js';
import { hashRequest, IDEMPOTENCY_KEY_REUSED } from '../idempotency/idempotency.js';
import { IdempotencyRepository } from '../idempotency/idempotency.repository.js';
import { coverPhotosOf, isPublicListing } from '../listings/saved-listing.view.js';
import { StorageService } from '../media/storage.service.js';
import { BlocksService } from '../moderation/blocks.service.js';
import { NewAccountLimitsService } from '../moderation/new-account-limits.service.js';
import { OfferViewsService } from '../offers/offer-views.service.js';
import { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import { ChatBroadcaster } from './chat-broadcaster.js';
import {
  CHAT_READ_LIMIT,
  CHAT_SEND_LIMIT,
  CHAT_STARTABLE_STATUSES,
  CHAT_START_LIMIT,
  SEND_MESSAGE_KEY_TTL_SECONDS,
  SEND_MESSAGE_SCOPE,
} from './chat.constants.js';
import { type ConversationRecord, ChatRepository, type MessageRecord } from './chat.repository.js';
import {
  otherMemberOf,
  roleOf,
  type SignedChatImage,
  toChatMessage,
  toConversation,
} from './chat.view.js';

/** Result of starting a conversation. */
export interface StartedConversation {
  readonly conversation: Conversation;
  /** False when the buyer already had a conversation about the listing. */
  readonly created: boolean;
}

/** What the idempotency key stores for a sent message (the view is rebuilt on a replay). */
interface StoredSendResponse {
  readonly messageId: string;
}

function isStoredSendResponse(value: unknown): value is StoredSendResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { messageId?: unknown }).messageId === 'string'
  );
}

function decodeCursor(cursor: string | undefined): TimeKeyset | null {
  if (cursor === undefined) return null;
  const after = timeKeysetCursor.decode(cursor);
  if (after === null) {
    throw createValidationException([
      { message: ValidationMessage.CursorInvalid, path: ['cursor'] },
    ]);
  }
  return after;
}

/**
 * Chat (brief §2 "Chat", Step 14): one conversation per listing and buyer, between the buyer and
 * the seller. Only the two members can read or write a conversation; for anyone else it does not
 * exist (404 `chat.conversation_not_found`).
 *
 * A message is saved first (one transaction: message, conversation summary and unread count,
 * outbox event, idempotency key), then broadcast to both members through the realtime service.
 *
 * Anti-scam (brief §5): until a deal is accepted (`deal_accepted_at`, set from Step 15), text with
 * a phone number, UPI ID or email address is refused and nothing is saved.
 *
 * Chat photos are private: their links are signed for each response (CHAT_IMAGE_URL_TTL_SECONDS)
 * and only ever given to the members.
 */
@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly repository: ChatRepository,
    private readonly idempotency: IdempotencyRepository,
    private readonly storage: StorageService,
    private readonly broadcaster: ChatBroadcaster,
    private readonly limiter: RateLimiter,
    @Inject(ENV) private readonly env: Env,
    private readonly offerViews: OfferViewsService,
    private readonly blocks: BlocksService,
    private readonly newAccountLimits: NewAccountLimitsService,
  ) {}

  // ---- Conversations ---------------------------------------------------------------------------

  /**
   * Opens the caller's conversation about a listing as its buyer, creating it on first use. A new
   * conversation needs a live listing (active or reserved) of an active seller, and not the
   * caller's own; an existing one is returned whatever the listing's state.
   */
  async start(userId: string, listingId: string): Promise<StartedConversation> {
    const existing = await this.repository.findIdByListingAndBuyer(
      this.repository.primary,
      listingId,
      userId,
    );
    if (existing !== undefined) {
      return { conversation: await this.get(userId, existing), created: false };
    }
    await this.limiter.consume('user:chat-start', userId, CHAT_START_LIMIT);
    const { id, created } = await this.repository.primary.transaction(async (tx) => {
      if (!(await lockActiveUser(tx, userId, 'key share'))) {
        throw new UnauthorizedException(AuthErrorCode.Unauthenticated);
      }
      const listing = await this.repository.findStartableListing(tx, listingId);
      if (listing === undefined || !isPublicListing(listing)) {
        throw new NotFoundException(ChatErrorCode.ListingUnavailable);
      }
      if (listing.sellerId === userId) throw new ConflictException(ChatErrorCode.OwnListing);
      if (!(CHAT_STARTABLE_STATUSES as readonly string[]).includes(listing.status)) {
        throw new ConflictException(ChatErrorCode.ListingUnavailable);
      }
      // Step 19: no new chat between users when either blocked the other, and new accounts start
      // a few chats per day.
      await this.blocks.assertCanContact(tx, userId, listing.sellerId);
      await this.newAccountLimits.assert(tx, userId, 'conversation');
      const inserted = await this.repository.insertConversation(tx, {
        listingId,
        buyerId: userId,
        sellerId: listing.sellerId,
      });
      if (inserted !== undefined) return { id: inserted, created: true };
      // A concurrent request created it first.
      const current = await this.repository.findIdByListingAndBuyer(tx, listingId, userId);
      if (current === undefined) throw new Error('conversation vanished');
      return { id: current, created: false };
    });
    return { conversation: await this.get(userId, id), created };
  }

  /** One conversation of the caller. */
  async get(userId: string, conversationId: string): Promise<Conversation> {
    const record = await this.repository.findForMember(conversationId, userId);
    if (record === undefined) throw new NotFoundException(ChatErrorCode.ConversationNotFound);
    const [conversation] = await this.toConversations(userId, [record]);
    if (conversation === undefined) throw new Error('conversation view missing');
    return conversation;
  }

  /**
   * The caller's conversations with at least one message, newest message first. The buyer side and
   * the seller side are read separately (each from its own index) and merged.
   */
  async list(userId: string, query: ConversationsQuery): Promise<ConversationsPage> {
    const after = decodeCursor(query.cursor);
    const [asBuyer, asSeller] = await Promise.all([
      this.repository.pageForRole(userId, 'buyer', after, query.limit + 1),
      this.repository.pageForRole(userId, 'seller', after, query.limit + 1),
    ]);
    const merged = [...asBuyer, ...asSeller].sort((a, b) => {
      const at = a.lastMessageAtExact ?? '';
      const bt = b.lastMessageAtExact ?? '';
      if (at !== bt) return at < bt ? 1 : -1;
      return a.row.id < b.row.id ? 1 : a.row.id > b.row.id ? -1 : 0;
    });
    const page = merged.slice(0, query.limit);
    const lastAt = page.at(-1)?.lastMessageAtExact ?? null;
    const lastId = page.at(-1)?.row.id;
    return {
      items: await this.toConversations(userId, page),
      nextCursor:
        merged.length > query.limit && lastAt !== null && lastId !== undefined
          ? timeKeysetCursor.encode({ t: lastAt, id: lastId })
          : null,
    };
  }

  async unreadCount(userId: string): Promise<ChatUnread> {
    return { unreadCount: await this.repository.unreadCount(userId) };
  }

  // ---- Messages --------------------------------------------------------------------------------

  /**
   * Messages of a conversation: newest first (`cursor` pages to older ones), or with `after` the
   * messages created after that time, oldest first (resync after a reconnect).
   */
  async messages(
    userId: string,
    conversationId: string,
    query: MessagesQuery,
  ): Promise<MessagesPage> {
    const record = await this.repository.findForMember(conversationId, userId);
    if (record === undefined) throw new NotFoundException(ChatErrorCode.ConversationNotFound);
    const conversation = record.row;
    let rows: MessageRecord[];
    if (query.after === undefined) {
      rows = await this.repository.messagesPage(
        conversation,
        decodeCursor(query.cursor),
        query.limit + 1,
      );
    } else {
      rows = await this.repository.messagesSince(conversation, query.after, query.limit + 1);
    }
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: await this.views(userId, page),
      nextCursor:
        rows.length > query.limit && last !== undefined
          ? timeKeysetCursor.encode({ t: last.createdAtExact, id: last.row.id })
          : null,
    };
  }

  /**
   * Sends a message (idempotent per `Idempotency-Key`: a retry gets the message the first request
   * saved). Text with contact details is refused before a deal is accepted; a photo must be a
   * processed chat photo of the sender that no other message uses.
   */
  async send(
    userId: string,
    conversationId: string,
    input: SendMessageRequest,
    idempotencyKey: string,
  ): Promise<ChatMessage> {
    await this.limiter.consume('user:chat-send', userId, CHAT_SEND_LIMIT);
    const keyInput = {
      userId,
      scope: SEND_MESSAGE_SCOPE,
      key: idempotencyKey,
      requestHash: hashRequest('POST', `/v1/conversations/${conversationId}/messages`, input),
      ttlSeconds: SEND_MESSAGE_KEY_TTL_SECONDS,
    };
    const outcome = await this.repository.primary.transaction(async (tx) => {
      if (!(await lockActiveUser(tx, userId, 'key share'))) {
        throw new UnauthorizedException(AuthErrorCode.Unauthenticated);
      }
      const claim = await this.idempotency.claim(tx, keyInput);
      if (claim.kind === 'mismatch') throw new UnprocessableEntityException(IDEMPOTENCY_KEY_REUSED);

      const locked = await this.repository.lockForMember(tx, conversationId, userId);
      if (locked === undefined) throw new NotFoundException(ChatErrorCode.ConversationNotFound);
      const conversation = locked.row;

      if (claim.kind === 'replay') {
        if (!isStoredSendResponse(claim.body)) throw new Error('stored send response is invalid');
        const saved = await this.repository.findMessage(tx, conversation, claim.body.messageId);
        if (saved === undefined) throw new NotFoundException(ChatErrorCode.ConversationNotFound);
        return { message: saved, members: null };
      }

      // Step 19: a block in either direction ends the conversation for both members.
      await this.blocks.assertCanContact(tx, conversation.buyerId, conversation.sellerId);
      const content = await this.content(tx, userId, conversation.dealAcceptedAt, input);
      const recipientId = otherMemberOf(conversation, userId);
      const message = await this.repository.insertMessage(tx, {
        conversationId,
        senderId: userId,
        ...content,
      });
      await this.repository.applyMemberMessage(
        tx,
        message,
        roleOf(conversation, recipientId),
        input.type === 'text' ? messagePreview(input.text) : null,
        {
          conversationId,
          messageId: message.row.id,
          senderId: userId,
          recipientId,
          type: message.row.type,
        },
      );
      await this.idempotency.complete(tx, keyInput, 201, {
        messageId: message.row.id,
      } satisfies StoredSendResponse);
      return { message, members: [userId, recipientId] };
    });

    // A text or photo looks the same to both members (only offer cards are per viewer).
    const [view] = await this.views(userId, [outcome.message]);
    if (view === undefined) throw new Error('sent message has no view');
    // A replay was broadcast by the first request.
    if (outcome.members !== null) {
      this.broadcaster.message(outcome.members, { conversationId, message: view });
    }
    return view;
  }

  /**
   * The caller has read the conversation up to this message: their read time moves forward (never
   * back), their unread count is recounted, and the other member gets a read receipt.
   */
  async markRead(userId: string, conversationId: string, lastReadMessageId: string): Promise<void> {
    await this.limiter.consume('user:chat-read', userId, CHAT_READ_LIMIT);
    const receipt = await this.repository.primary.transaction(async (tx) => {
      const locked = await this.repository.lockForMember(tx, conversationId, userId);
      if (locked === undefined) throw new NotFoundException(ChatErrorCode.ConversationNotFound);
      const conversation = locked.row;
      const message = await this.repository.findMessage(tx, conversation, lastReadMessageId);
      if (message === undefined) {
        throw createValidationException([
          { message: ValidationMessage.Invalid, path: ['lastReadMessageId'] },
        ]);
      }
      const role = roleOf(conversation, userId);
      const otherId = otherMemberOf(conversation, userId);
      const previous =
        role === 'buyer' ? locked.buyerLastReadAtExact : locked.sellerLastReadAtExact;
      // Exact timestamps have one fixed format, so text order is time order.
      const advanced = previous === null || message.createdAtExact > previous;
      const readAtExact = advanced ? message.createdAtExact : previous;
      await this.repository.markRead(tx, conversation, role, otherId, readAtExact);
      return advanced ? { otherId, readAt: message.row.createdAt } : null;
    });
    if (receipt !== null) {
      this.broadcaster.read(receipt.otherId, {
        conversationId,
        readerId: userId,
        readAt: receipt.readAt.toISOString(),
      });
    }
  }

  // ---- Internals -------------------------------------------------------------------------------

  /** The stored content of a new message, after the checks of its type. */
  private async content(
    tx: Tx,
    userId: string,
    dealAcceptedAt: Date | null,
    input: SendMessageRequest,
  ): Promise<Pick<MessageRow, 'type' | 'body' | 'mediaId'>> {
    if (input.type === 'text') {
      if (dealAcceptedAt === null && findContactDetails(input.text).length > 0) {
        throw new BadRequestException(ChatErrorCode.ContactDetailsBlocked);
      }
      return { type: 'text', body: input.text, mediaId: null };
    }
    const photo = await this.repository.lockMedia(tx, input.mediaId);
    if (
      photo?.ownerId !== userId ||
      photo.purpose !== 'chat_image' ||
      photo.status !== 'ready' ||
      (await this.repository.isMediaInMessage(tx, photo.id))
    ) {
      throw new ConflictException(ChatErrorCode.MediaNotReady);
    }
    return { type: 'image', body: null, mediaId: photo.id };
  }

  private async toConversations(
    userId: string,
    records: readonly ConversationRecord[],
  ): Promise<Conversation[]> {
    if (records.length === 0) return [];
    const [members, covers, blocked] = await Promise.all([
      this.repository.members(records.map((record) => otherMemberOf(record.row, userId))),
      coverPhotosOf(
        this.repository.replica,
        records
          .filter((record) =>
            isPublicListing({ status: record.listingStatus, sellerStatus: record.sellerStatus }),
          )
          .map((record) => record.row.listingId),
      ),
      this.blocks.blockSet(userId),
    ]);
    return records.map((record) => {
      const otherId = otherMemberOf(record.row, userId);
      return toConversation(
        record,
        userId,
        members.get(otherId),
        covers.get(record.row.listingId),
        this.env.MEDIA_PUBLIC_BASE_URL,
        blocked.has(otherId),
      );
    });
  }

  /**
   * Message views for `viewerId` (a member of their conversations), with freshly signed links for
   * photos and the live state of offer cards as this member sees it. Messages that cannot be shown
   * are left out. Also used by the offers service for the cards and notices it writes.
   */
  async views(viewerId: string, records: readonly MessageRecord[]): Promise<ChatMessage[]> {
    const rows = records.map((record) => record.row);
    const mediaIds = rows.flatMap((row) => (row.mediaId === null ? [] : [row.mediaId]));
    const [mediaRows, offerCards] = await Promise.all([
      this.repository.mediaByIds(mediaIds),
      this.offerViews.chatOffers(viewerId, rows),
    ]);
    const signed = new Map<string, SignedChatImage>();
    await Promise.all(
      [...mediaRows.values()].map(async (row) => {
        const urls = await this.signChatImage(row);
        if (urls !== undefined) signed.set(row.id, urls);
      }),
    );
    return records.flatMap(({ row, createdAtExact }) => {
      const media = row.mediaId === null ? undefined : mediaRows.get(row.mediaId);
      const urls = row.mediaId === null ? undefined : signed.get(row.mediaId);
      const view = toChatMessage(
        row,
        media === undefined || urls === undefined ? undefined : { media, signed: urls },
        offerCards.get(row.id),
        createdAtExact,
      );
      if (view === undefined && row.type !== 'image') {
        this.logger.warn(`Message ${row.id} (${row.type}) has invalid content; left out`);
      }
      return view === undefined ? [] : [view];
    });
  }

  /** Signed links to a ready chat photo (medium and thumbnail). */
  private async signChatImage(row: MediaRow): Promise<SignedChatImage | undefined> {
    if (row.purpose !== 'chat_image' || row.status !== 'ready' || row.variants === null) {
      return undefined;
    }
    const [url, thumbUrl] = await Promise.all([
      this.storage.presignDownload(row.variants.medium.key, CHAT_IMAGE_URL_TTL_SECONDS),
      this.storage.presignDownload(row.variants.thumb.key, CHAT_IMAGE_URL_TTL_SECONDS),
    ]);
    return { url, thumbUrl };
  }
}
