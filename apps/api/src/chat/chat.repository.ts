import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  type Conversation as ConversationRow,
  conversations,
  type Database,
  desc,
  enqueueChatEvent,
  eq,
  gte,
  inArray,
  isNotNull,
  type Listing,
  listings,
  media,
  type Media as MediaRow,
  type Message as MessageRow,
  messages,
  type NewMessage,
  profiles,
  type SQL,
  sql,
  type Tx,
  type User,
  users,
} from '@bholtav/db';
import type { ChatMessageCreatedPayload } from '@bholtav/db';
import type { ChatRole } from '@bholtav/validation';
import { DATABASE } from '../database/database.module.js';
import { afterKeyset, exactTimestamp, type TimeKeyset } from '../common/keyset.js';

/** A conversation with what its view needs from the listing. */
export interface ConversationRecord {
  readonly row: ConversationRow;
  /** `last_message_at` with microseconds, for the list cursor (null before the first message). */
  readonly lastMessageAtExact: string | null;
  /** The members' read times with microseconds (shown as the other member's read receipt). */
  readonly buyerLastReadAtExact: string | null;
  readonly sellerLastReadAtExact: string | null;
  readonly listingTitle: string | null;
  readonly listingPricePaise: number | null;
  readonly listingStatus: Listing['status'];
  readonly sellerStatus: User['status'];
}

/** A conversation row locked for an update, with its read times at full precision. */
export interface LockedConversation {
  readonly row: ConversationRow;
  readonly buyerLastReadAtExact: string | null;
  readonly sellerLastReadAtExact: string | null;
}

/** The public face of a member (the other side of a conversation). */
export interface MemberRecord {
  readonly id: string;
  readonly status: User['status'];
  readonly displayName: string | null;
  readonly avatar: MediaRow | null;
}

/** What starting a conversation needs to know about the listing. */
export interface StartableListing {
  readonly sellerId: string;
  readonly status: Listing['status'];
  readonly sellerStatus: User['status'];
}

/** A message with its exact creation time (for cursors and read receipts). */
export interface MessageRecord {
  readonly row: MessageRow;
  readonly createdAtExact: string;
}

/** `exactTimestamp` of a nullable column (NULL stays NULL). */
function exactTimestampOrNull(column: Parameters<typeof exactTimestamp>[0]): SQL<string | null> {
  return sql<string | null>`${exactTimestamp(column)}`;
}

const conversationColumns = {
  row: conversations,
  lastMessageAtExact: exactTimestampOrNull(conversations.lastMessageAt),
  buyerLastReadAtExact: exactTimestampOrNull(conversations.buyerLastReadAt),
  sellerLastReadAtExact: exactTimestampOrNull(conversations.sellerLastReadAt),
  listingTitle: listings.title,
  listingPricePaise: listings.pricePaise,
  listingStatus: listings.status,
  sellerStatus: users.status,
};

/** `user` is a member of the conversation. */
function isMember(userId: string): SQL {
  return sql`(${conversations.buyerId} = ${userId}::uuid OR ${conversations.sellerId} = ${userId}::uuid)`;
}

/**
 * Chat (Step 14): conversations and their messages (partitioned by month). Every read of a
 * conversation is scoped to its two members; every read of messages is bounded below by the
 * conversation's creation time, so PostgreSQL skips older partitions.
 *
 * Reads use the primary: a client that just got a realtime event (sent after the commit) fetches
 * right away, and a lagging replica would miss the message or show it unread again.
 */
@Injectable()
export class ChatRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  get replica(): Database['replica'] {
    return this.database.replica;
  }

  // ---- Conversations ---------------------------------------------------------------------------

  /** The conversation if `userId` is one of its members. */
  async findForMember(
    conversationId: string,
    userId: string,
    executor: Database['primary'] | Tx = this.database.primary,
  ): Promise<ConversationRecord | undefined> {
    const [record] = await executor
      .select(conversationColumns)
      .from(conversations)
      .innerJoin(listings, eq(listings.id, conversations.listingId))
      .innerJoin(users, eq(users.id, conversations.sellerId))
      .where(and(eq(conversations.id, conversationId), isMember(userId)));
    return record;
  }

  /** Locks the conversation row (only if `userId` is a member): sends and reads serialise on it. */
  async lockForMember(
    tx: Tx,
    conversationId: string,
    userId: string,
  ): Promise<LockedConversation | undefined> {
    const [row] = await tx
      .select({
        row: conversations,
        buyerLastReadAtExact: exactTimestampOrNull(conversations.buyerLastReadAt),
        sellerLastReadAtExact: exactTimestampOrNull(conversations.sellerLastReadAt),
      })
      .from(conversations)
      .where(and(eq(conversations.id, conversationId), isMember(userId)))
      .for('update');
    return row;
  }

  /** The buyer's conversation about the listing, if there is one. */
  async findIdByListingAndBuyer(
    executor: Database['primary'] | Tx,
    listingId: string,
    buyerId: string,
  ): Promise<string | undefined> {
    const [row] = await executor
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.listingId, listingId), eq(conversations.buyerId, buyerId)));
    return row?.id;
  }

  async findStartableListing(tx: Tx, listingId: string): Promise<StartableListing | undefined> {
    const [row] = await tx
      .select({ sellerId: listings.sellerId, status: listings.status, sellerStatus: users.status })
      .from(listings)
      .innerJoin(users, eq(users.id, listings.sellerId))
      .where(eq(listings.id, listingId))
      // Orders the insert against a concurrent status change of the listing.
      .for('share', { of: listings });
    return row;
  }

  /** Creates the conversation; undefined if the buyer already has one about the listing. */
  async insertConversation(
    tx: Tx,
    values: { listingId: string; buyerId: string; sellerId: string },
  ): Promise<string | undefined> {
    const [row] = await tx
      .insert(conversations)
      .values(values)
      .onConflictDoNothing({ target: [conversations.listingId, conversations.buyerId] })
      .returning({ id: conversations.id });
    return row?.id;
  }

  /**
   * One side of the user's chat list (as buyer or as seller): conversations with at least one
   * message, newest message first, after the keyset position. Each side has its own index.
   */
  async pageForRole(
    userId: string,
    role: ChatRole,
    after: TimeKeyset | null,
    limit: number,
  ): Promise<ConversationRecord[]> {
    const memberColumn = role === 'buyer' ? conversations.buyerId : conversations.sellerId;
    const conditions = [
      eq(memberColumn, userId),
      isNotNull(conversations.lastMessageAt),
      after === null
        ? undefined
        : afterKeyset(conversations.lastMessageAt, conversations.id, after),
    ].filter((condition) => condition !== undefined);
    return this.database.primary
      .select(conversationColumns)
      .from(conversations)
      .innerJoin(listings, eq(listings.id, conversations.listingId))
      .innerJoin(users, eq(users.id, conversations.sellerId))
      .where(and(...conditions))
      .orderBy(desc(conversations.lastMessageAt), desc(conversations.id))
      .limit(limit);
  }

  /** Unread messages over all of the user's conversations. */
  async unreadCount(userId: string): Promise<number> {
    const result = await this.database.primary.execute<{ total: string | number | null }>(sql`
      SELECT
        COALESCE((SELECT sum(${conversations.buyerUnreadCount}) FROM ${conversations}
                  WHERE ${conversations.buyerId} = ${userId}::uuid), 0)
        + COALESCE((SELECT sum(${conversations.sellerUnreadCount}) FROM ${conversations}
                  WHERE ${conversations.sellerId} = ${userId}::uuid), 0) AS total`);
    return Number(result.rows[0]?.total ?? 0);
  }

  /** Public profile of these users (display name and avatar; nothing else). */
  async members(userIds: readonly string[]): Promise<Map<string, MemberRecord>> {
    if (userIds.length === 0) return new Map();
    const rows = await this.database.primary
      .select({
        id: users.id,
        status: users.status,
        displayName: profiles.displayName,
        avatar: media,
      })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .leftJoin(media, eq(media.id, profiles.avatarMediaId))
      .where(inArray(users.id, [...new Set(userIds)]));
    return new Map(rows.map((row) => [row.id, row]));
  }

  // ---- Sending ---------------------------------------------------------------------------------

  /** Locks a media item for use in a message (two sends of one photo serialise on it). */
  async lockMedia(tx: Tx, mediaId: string): Promise<MediaRow | undefined> {
    const [row] = await tx.select().from(media).where(eq(media.id, mediaId)).for('update');
    return row;
  }

  /** Whether a message already uses this media item. */
  async isMediaInMessage(tx: Tx, mediaId: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.mediaId, mediaId))
      .limit(1);
    return row !== undefined;
  }

  /**
   * Inserts a message. `created_at` is the clock time of the insert (not the transaction start):
   * the conversation row is locked first, so messages of one conversation get increasing times in
   * commit order, and a client resyncing with `after` cannot miss one.
   */
  async insertMessage(
    tx: Tx,
    values: Omit<NewMessage, 'id' | 'createdAt'>,
  ): Promise<MessageRecord> {
    const [inserted] = await tx
      .insert(messages)
      .values({ ...values, createdAt: sql`clock_timestamp()` })
      .returning({
        id: messages.id,
        conversationId: messages.conversationId,
        senderId: messages.senderId,
        type: messages.type,
        body: messages.body,
        mediaId: messages.mediaId,
        data: messages.data,
        createdAt: messages.createdAt,
        createdAtExact: exactTimestamp(messages.createdAt),
      });
    if (inserted === undefined) throw new Error('message insert returned no row');
    const { createdAtExact, ...row } = inserted;
    return { row, createdAtExact };
  }

  /**
   * After a member's message: the conversation's newest message and one more unread for the
   * recipient. Also records the outbox event (Step 16 pushes it to the recipient).
   */
  async applyMemberMessage(
    tx: Tx,
    message: MessageRecord,
    recipientRole: ChatRole,
    preview: string | null,
    event: ChatMessageCreatedPayload,
  ): Promise<void> {
    const unread =
      recipientRole === 'buyer'
        ? { buyerUnreadCount: sql`${conversations.buyerUnreadCount} + 1` }
        : { sellerUnreadCount: sql`${conversations.sellerUnreadCount} + 1` };
    await tx
      .update(conversations)
      .set({
        lastMessageAt: sql`${message.createdAtExact}::timestamptz`,
        lastMessageId: message.row.id,
        lastMessageSenderId: message.row.senderId,
        lastMessageType: message.row.type,
        lastMessagePreview: preview,
        ...unread,
      })
      .where(eq(conversations.id, message.row.conversationId));
    await enqueueChatEvent(tx, 'chat.message_created', event);
  }

  // ---- Reading ---------------------------------------------------------------------------------

  /** Messages newest first, after the keyset position (older messages). */
  async messagesPage(
    conversation: Pick<ConversationRow, 'id' | 'createdAt'>,
    after: TimeKeyset | null,
    limit: number,
  ): Promise<MessageRecord[]> {
    const conditions = [
      eq(messages.conversationId, conversation.id),
      gte(messages.createdAt, conversation.createdAt),
      after === null ? undefined : afterKeyset(messages.createdAt, messages.id, after),
    ].filter((condition) => condition !== undefined);
    return this.database.primary
      .select({ row: messages, createdAtExact: exactTimestamp(messages.createdAt) })
      .from(messages)
      .where(and(...conditions))
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(limit);
  }

  /**
   * Messages created after `since` (an ISO time, compared with all its fractional digits: messages
   * carry their exact `createdAt`), oldest first (resync after a reconnect).
   */
  async messagesSince(
    conversation: Pick<ConversationRow, 'id' | 'createdAt'>,
    since: string,
    limit: number,
  ): Promise<MessageRecord[]> {
    return this.database.primary
      .select({ row: messages, createdAtExact: exactTimestamp(messages.createdAt) })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversation.id),
          gte(messages.createdAt, conversation.createdAt),
          sql`${messages.createdAt} > ${since}::timestamptz`,
        ),
      )
      .orderBy(asc(messages.createdAt), asc(messages.id))
      .limit(limit);
  }

  /** One message of the conversation. */
  async findMessage(
    executor: Database['primary'] | Tx,
    conversation: Pick<ConversationRow, 'id' | 'createdAt'>,
    messageId: string,
  ): Promise<MessageRecord | undefined> {
    const [row] = await executor
      .select({ row: messages, createdAtExact: exactTimestamp(messages.createdAt) })
      .from(messages)
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.conversationId, conversation.id),
          gte(messages.createdAt, conversation.createdAt),
        ),
      );
    return row;
  }

  /** Media items of image messages, by ID. */
  async mediaByIds(ids: readonly string[]): Promise<Map<string, MediaRow>> {
    if (ids.length === 0) return new Map();
    const rows = await this.database.primary
      .select()
      .from(media)
      .where(inArray(media.id, [...new Set(ids)]));
    return new Map(rows.map((row) => [row.id, row]));
  }

  /**
   * The member has read up to `readAtExact` (already at least their previous read time). Their
   * unread count becomes the number of the other member's messages after it (exact, even when
   * newer messages arrived meanwhile).
   */
  async markRead(
    tx: Tx,
    conversation: Pick<ConversationRow, 'id'>,
    readerRole: ChatRole,
    otherId: string,
    readAtExact: string,
  ): Promise<void> {
    const unread = sql<number>`(
      SELECT count(*)::int FROM ${messages}
      WHERE ${messages.conversationId} = ${conversation.id}::uuid
        AND ${messages.createdAt} > ${readAtExact}::timestamptz
        AND ${messages.senderId} = ${otherId}::uuid)`;
    const readAt = sql`${readAtExact}::timestamptz`;
    await tx
      .update(conversations)
      .set(
        readerRole === 'buyer'
          ? { buyerLastReadAt: readAt, buyerUnreadCount: unread }
          : { sellerLastReadAt: readAt, sellerUnreadCount: unread },
      )
      .where(eq(conversations.id, conversation.id));
  }
}
