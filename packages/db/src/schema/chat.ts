import type { MessageType } from '@bholtav/shared-types';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditTimestamps, timestamptz, uuidV7PrimaryKey } from './columns.js';
import { listings } from './listings.js';
import { media } from './media.js';
import { users } from './users.js';

/** Longest preview of a text message kept on its conversation (MESSAGE_PREVIEW_LENGTH). */
const PREVIEW_LENGTH = 120;
/** Longest text message (MAX_MESSAGE_LENGTH in @bholtav/validation). */
const MESSAGE_LENGTH = 2000;

/**
 * A chat between one buyer and the seller about one listing (Step 14). One per listing and buyer;
 * only the buyer starts it. Messages live in `messages`.
 *
 * The conversation keeps what the chat list needs, so listing a user's chats never reads
 * `messages`: the newest message (`last_message_*`, a preview for text messages only) and, per
 * member, the time they last read up to and their unread count. Both are written in the
 * transaction that inserts a message (the row is locked, so counts stay exact).
 *
 * `deal_accepted_at` is set when an offer is accepted (Step 15). Until then, sharing phone numbers
 * and UPI IDs is refused (brief §5, anti-scam).
 *
 * `seller_id` must be the listing's seller (trigger `conversations_check_seller`, migration 0013).
 */
export const conversations = pgTable(
  'conversations',
  {
    id: uuidV7PrimaryKey(),
    listingId: uuid('listing_id')
      .notNull()
      .references(() => listings.id, { onDelete: 'cascade' }),
    buyerId: uuid('buyer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    ...auditTimestamps(),
    /** The newest message (null until the first message: such conversations are not listed). */
    lastMessageAt: timestamptz('last_message_at'),
    lastMessageId: uuid('last_message_id'),
    /** Null for system messages. */
    lastMessageSenderId: uuid('last_message_sender_id'),
    lastMessageType: text('last_message_type').$type<MessageType>(),
    /** Text messages only: their first MESSAGE_PREVIEW_LENGTH characters. Null otherwise. */
    lastMessagePreview: text('last_message_preview'),
    /** Each member read every message up to this time (read receipts). */
    buyerLastReadAt: timestamptz('buyer_last_read_at'),
    sellerLastReadAt: timestamptz('seller_last_read_at'),
    /** Messages from the other member since the member last read the chat. */
    buyerUnreadCount: integer('buyer_unread_count').notNull().default(0),
    sellerUnreadCount: integer('seller_unread_count').notNull().default(0),
    /** When a deal was accepted (Step 15): contact details may be shared from then on. */
    dealAcceptedAt: timestamptz('deal_accepted_at'),
  },
  (t) => [
    unique('conversations_listing_buyer_key').on(t.listingId, t.buyerId),
    // The chat lists of a buyer and of a seller: newest first, keyset paging on
    // (last_message_at, id).
    index('conversations_buyer_last_message_idx').on(
      t.buyerId,
      t.lastMessageAt.desc(),
      t.id.desc(),
    ),
    index('conversations_seller_last_message_idx').on(
      t.sellerId,
      t.lastMessageAt.desc(),
      t.id.desc(),
    ),
    // System messages about a listing go to all of its conversations.
    index('conversations_listing_id_idx').on(t.listingId),
    check('conversations_members_check', sql`${t.buyerId} <> ${t.sellerId}`),
    check(
      'conversations_last_message_check',
      sql`(${t.lastMessageAt} IS NULL) = (${t.lastMessageId} IS NULL)
        AND (${t.lastMessageAt} IS NULL) = (${t.lastMessageType} IS NULL)
        AND (${t.lastMessageType} IS NULL OR ${t.lastMessageType} IN ('text', 'image', 'offer', 'system'))
        AND (${t.lastMessageType} IS DISTINCT FROM 'system' OR ${t.lastMessageSenderId} IS NULL)
        AND (${t.lastMessagePreview} IS NULL OR (${t.lastMessageType} = 'text'
          AND char_length(${t.lastMessagePreview}) BETWEEN 1 AND ${sql.raw(String(PREVIEW_LENGTH))}))`,
    ),
    check(
      'conversations_unread_check',
      sql`${t.buyerUnreadCount} >= 0 AND ${t.sellerUnreadCount} >= 0`,
    ),
  ],
);

export type Conversation = typeof conversations.$inferSelect;
export type NewConversation = typeof conversations.$inferInsert;

/**
 * `data` of an offer card message (Step 15; `offerMessageDataSchema` in @bholtav/validation). The
 * values at the time the offer was made; the live state (status, allowed actions, …) is read from
 * `offers` / `negotiations` when the message is returned (`ChatMessage.offer`). Never the hidden
 * minimum price.
 */
export interface StoredOfferMessageData {
  readonly negotiationId: string;
  readonly offerId: string;
  readonly round: number;
  readonly kind: 'buyer_range' | 'seller_counter';
  /** buyer_range only. */
  readonly minPaise?: number;
  readonly maxPaise?: number;
  /** seller_counter only. */
  readonly pricePaise?: number;
  /** buyer_range only, optional. */
  readonly message?: string;
}

/** `data` of a system message: a code the clients translate (`chat.system.<code>`) + values. */
export interface StoredSystemMessageData {
  readonly code: string;
  readonly params: Readonly<Record<string, string | number>>;
}

/**
 * The messages of a conversation (Step 14). Append-only: the API never edits a message.
 *
 * - text: `body` (1–2000 characters, trimmed).
 * - image: `media_id`, a ready `chat_image` media of the sender (private files, signed links).
 * - offer: `data` (`StoredOfferMessageData`), written by the offers service (Step 15).
 * - system: `data` (`StoredSystemMessageData`), written by the worker; no sender.
 *
 * Partitioned by month on `created_at` like notifications (brief §4): the migration creates the
 * table with `PARTITION BY RANGE (created_at)`, a default partition and monthly partitions; the
 * worker's maintenance job creates upcoming months (MONTHLY_PARTITIONED_TABLES). Reads always
 * filter on `created_at` (at least the conversation's `created_at`) so old partitions can be
 * pruned. The primary key includes the partition key, so `id` alone is not unique in the database
 * (it is a UUID v7, unique in practice).
 */
export const messages = pgTable(
  'messages',
  {
    id: uuid('id')
      .notNull()
      .default(sql`uuid_generate_v7()`),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    /** Null for system messages. */
    senderId: uuid('sender_id').references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').$type<MessageType>().notNull(),
    body: text('body'),
    mediaId: uuid('media_id').references(() => media.id, { onDelete: 'restrict' }),
    data: jsonb('data').$type<StoredOfferMessageData | StoredSystemMessageData>(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    // The partition key must be part of the primary key.
    primaryKey({ name: 'messages_pkey', columns: [t.id, t.createdAt] }),
    // A conversation's messages: newest first, keyset paging on (created_at, id).
    index('messages_conversation_created_at_idx').on(
      t.conversationId,
      t.createdAt.desc(),
      t.id.desc(),
    ),
    // "Is this photo already used in a message?"
    index('messages_media_id_idx')
      .on(t.mediaId)
      .where(sql`${t.mediaId} IS NOT NULL`),
    check('messages_type_check', sql`${t.type} IN ('text', 'image', 'offer', 'system')`),
    check(
      'messages_content_check',
      sql`CASE ${t.type}
        WHEN 'text' THEN ${t.body} IS NOT NULL AND ${t.mediaId} IS NULL AND ${t.data} IS NULL
          AND char_length(${t.body}) BETWEEN 1 AND ${sql.raw(String(MESSAGE_LENGTH))}
          AND ${t.body} = btrim(${t.body})
        WHEN 'image' THEN ${t.mediaId} IS NOT NULL AND ${t.body} IS NULL AND ${t.data} IS NULL
        ELSE ${t.data} IS NOT NULL AND jsonb_typeof(${t.data}) = 'object'
          AND ${t.body} IS NULL AND ${t.mediaId} IS NULL
      END`,
    ),
    check('messages_sender_check', sql`(${t.type} = 'system') = (${t.senderId} IS NULL)`),
  ],
);

export type Message = typeof messages.$inferSelect;
export type NewMessage = typeof messages.$inferInsert;
