import { MESSAGE_TYPES } from '@bholtav/shared-types';
import { z } from 'zod';
import {
  NEGOTIATION_STATUSES,
  OFFER_ACTIONS,
  PROPOSAL_KINDS,
  PROPOSAL_STATUSES,
} from './bargaining.js';
import { PUBLIC_LISTING_STATUSES } from './listings.js';
import { ValidationMessage } from './messages.js';
import { cursorPageSchema, cursorSchema } from './pagination.js';

/*
 * Chat (Step 14): one conversation per listing and buyer, between the buyer and the seller. Every
 * endpoint is under `/v1/conversations` and answers only the two members (anyone else gets
 * `chat.conversation_not_found`).
 *
 * The API saves a message first, then broadcasts it to both members through the realtime service
 * (event contract in chat-events.ts). Clients that were offline fetch what they missed with
 * `GET …/messages?after=<newest createdAt they have>`.
 *
 * Never in any chat payload (brief §5): phone numbers, exact location, the hidden minimum price.
 * Until a deal is accepted, text with contact details is refused (`findContactDetails`).
 */

/** Longest text message (characters, after trimming). */
export const MAX_MESSAGE_LENGTH = 2000;
/** Characters of a text message kept as the conversation's last-message preview. */
export const MESSAGE_PREVIEW_LENGTH = 120;
/** Messages / conversations per page when the client does not ask for a size. */
export const CHAT_PAGE_SIZE = 30;
/** Largest page a client may ask for. */
export const MAX_CHAT_PAGE_SIZE = 100;
/** Lifetime of the signed links to chat photos (they are made again for every response). */
export const CHAT_IMAGE_URL_TTL_SECONDS = 3600;

/** Error codes of the chat endpoints (besides validation errors). */
export const ChatErrorCode = {
  /** No such conversation, or the caller is not one of its two members. */
  ConversationNotFound: 'chat.conversation_not_found',
  /** The text shares a phone number, UPI ID or email address before a deal was accepted. */
  ContactDetailsBlocked: 'chat.contact_details_blocked',
  /** A seller cannot start a chat about their own listing. */
  OwnListing: 'chat.own_listing',
  /** The listing cannot get new chats (not active or reserved). */
  ListingUnavailable: 'chat.listing_unavailable',
  /** The photo is not a ready chat photo of the sender (or is already used in a message). */
  MediaNotReady: 'chat.media_not_ready',
} as const;
export type ChatErrorCode = (typeof ChatErrorCode)[keyof typeof ChatErrorCode];

/**
 * System message codes (`ChatMessage.system.code`); clients show `chat.system.<code>`.
 *
 * Offers (Step 15): `offer.accepted` (a deal: the listing is reserved for the buyer),
 * `offer.declined` (the same text whether the seller declined or it was declined automatically),
 * `offer.expired`, `offer.withdrawn`, `offer.listing_available` (to backup buyers: the reservation
 * ended and the item is available again), `offer.reservation_expired`,
 * `offer.reservation_cancelled`.
 *
 * Orders (Step 17, params `{ orderId }`: clients link to the order screen): `order.created_meetup`,
 * `order.created_secure_pay`, `order.paid`, `order.handed_over`, `order.marked_completed`,
 * `order.completed`, `order.disputed`, `order.refunded`, `order.cancelled`.
 */
export const CHAT_SYSTEM_CODES = [
  'listing.sold',
  'listing.reserved',
  'listing.archived',
  'offer.accepted',
  'offer.declined',
  'offer.expired',
  'offer.withdrawn',
  'offer.listing_available',
  'offer.reservation_expired',
  'offer.reservation_cancelled',
  'order.created_meetup',
  'order.created_secure_pay',
  'order.paid',
  'order.handed_over',
  'order.marked_completed',
  'order.completed',
  'order.disputed',
  'order.refunded',
  'order.cancelled',
] as const;
export type ChatSystemCode = (typeof CHAT_SYSTEM_CODES)[number];

/** States of an offer card (the status of that proposal or counter, `PROPOSAL_STATUSES`). */
export const CHAT_OFFER_STATUSES = PROPOSAL_STATUSES;
export type ChatOfferStatus = (typeof CHAT_OFFER_STATUSES)[number];

/** The listing of a conversation: a public status, or `unavailable` for anything else. */
export const CHAT_LISTING_STATUSES = [...PUBLIC_LISTING_STATUSES, 'unavailable'] as const;
export type ChatListingStatus = (typeof CHAT_LISTING_STATUSES)[number];

export const CHAT_ROLES = ['buyer', 'seller'] as const;
export type ChatRole = (typeof CHAT_ROLES)[number];

const timestampSchema = z.iso.datetime({ offset: true });

export const messageTypeSchema = z.enum(MESSAGE_TYPES).meta({ id: 'MessageType' });

/** The text of a message as typed: trimmed, 1..MAX_MESSAGE_LENGTH characters. */
export const messageTextSchema = z
  .string({ error: ValidationMessage.ChatTextRequired })
  .trim()
  .min(1, { error: ValidationMessage.ChatTextRequired })
  .max(MAX_MESSAGE_LENGTH, { error: ValidationMessage.ChatTextTooLong });

/**
 * POST /v1/conversations/{id}/messages (with an `Idempotency-Key` header). A text, or a photo
 * uploaded first with purpose `chat_image`. The server also refuses text with contact details
 * while no deal is accepted (`chat.contact_details_blocked`).
 */
export const sendMessageSchema = z
  .discriminatedUnion(
    'type',
    [
      z.strictObject({ type: z.literal('text'), text: messageTextSchema }),
      z.strictObject({
        type: z.literal('image'),
        mediaId: z.uuid({ error: ValidationMessage.Invalid }),
      }),
    ],
    { error: ValidationMessage.Invalid },
  )
  .meta({ id: 'SendMessageRequest' });
export type SendMessageRequest = z.output<typeof sendMessageSchema>;

/** POST /v1/conversations: start (or reopen) the caller's chat about a listing, as its buyer. */
export const startConversationSchema = z
  .strictObject(
    { listingId: z.uuid({ error: ValidationMessage.Invalid }) },
    { error: ValidationMessage.Invalid },
  )
  .meta({ id: 'StartConversationRequest' });
export type StartConversationRequest = z.output<typeof startConversationSchema>;

/** A chat photo: short-lived signed links (CHAT_IMAGE_URL_TTL_SECONDS), never cache them. */
export const chatImageSchema = z
  .object({
    /** Medium size (about 800 px), signed. */
    url: z.url(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    /** Thumbnail, signed. */
    thumbUrl: z.url(),
  })
  .meta({ id: 'ChatImage' });
export type ChatImage = z.output<typeof chatImageSchema>;

/**
 * An offer card (Step 15): one proposal or counter, with its LIVE state read from the offers tables
 * when the message is returned or broadcast, for the viewer (each member gets their own view).
 * Amounts in paise. Clients update cards from `offer:updated` events (chat-events.ts).
 */
export const chatOfferSchema = z
  .object({
    negotiationId: z.uuid(),
    offerId: z.uuid(),
    /** The buyer proposal number it belongs to. */
    round: z.number().int().min(1),
    /** The most buyer proposals a negotiation can have. */
    maxRounds: z.number().int().min(1),
    kind: z.enum(PROPOSAL_KINDS),
    /** buyer_range: the buyer's range. */
    minPaise: z.number().int().positive().nullable(),
    maxPaise: z.number().int().positive().nullable(),
    /** seller_counter: the seller's price. */
    pricePaise: z.number().int().positive().nullable(),
    /** buyer_range: the buyer's optional note. */
    message: z.string().nullable(),
    /** This offer's status. A proposal declined automatically is just `declined`. */
    status: z.enum(CHAT_OFFER_STATUSES),
    /** Set when accepted: the agreed price. */
    acceptedPricePaise: z.number().int().positive().nullable(),
    /** Seller only: declined automatically (below the hidden minimum). Always false for buyers. */
    declinedAutomatically: z.boolean(),
    /** The negotiation's current status. */
    negotiationStatus: z.enum(NEGOTIATION_STATUSES),
    /** Deadline while pending; null otherwise. */
    expiresAt: z.iso.datetime({ offset: true }).nullable(),
    /** A backup offer: the listing is reserved for another buyer. */
    isBackup: z.boolean(),
    /** What the viewer can do on this card now (only on the pending offer; empty otherwise). */
    allowedActions: z.array(z.enum(OFFER_ACTIONS)),
  })
  .meta({ id: 'ChatOffer' });
export type ChatOffer = z.output<typeof chatOfferSchema>;

/** A system notice: a code the clients translate (`chat.system.<code>`) and its values. */
export const chatSystemSchema = z
  .object({
    /** One of CHAT_SYSTEM_CODES today; clients show a generic text for codes they do not know. */
    code: z.string().regex(/^[a-z_]+(\.[a-z_]+)+$/),
    params: z.record(z.string(), z.union([z.string(), z.number()])),
  })
  .meta({ id: 'ChatSystem' });
export type ChatSystem = z.output<typeof chatSystemSchema>;

/** Which content field each message type fills (the others are null). */
const CONTENT_FIELD = {
  text: 'text',
  image: 'image',
  offer: 'offer',
  system: 'system',
} as const satisfies Record<(typeof MESSAGE_TYPES)[number], string>;

/** One message. Exactly the content field of its type is set; system messages have no sender. */
export const messageSchema = z
  .object({
    id: z.uuid(),
    conversationId: z.uuid(),
    /** Null for system messages. */
    senderId: z.uuid().nullable(),
    type: messageTypeSchema,
    text: z.string().nullable(),
    image: chatImageSchema.nullable(),
    offer: chatOfferSchema.nullable(),
    system: chatSystemSchema.nullable(),
    createdAt: timestampSchema,
  })
  .superRefine((message, ctx) => {
    for (const field of Object.values(CONTENT_FIELD)) {
      const expected = CONTENT_FIELD[message.type] === field;
      if ((message[field] !== null) !== expected) {
        ctx.addIssue({ code: 'custom', message: ValidationMessage.Invalid, path: [field] });
      }
    }
    if ((message.type === 'system') !== (message.senderId === null)) {
      ctx.addIssue({ code: 'custom', message: ValidationMessage.Invalid, path: ['senderId'] });
    }
  })
  .meta({ id: 'ChatMessage' });
export type ChatMessage = z.output<typeof messageSchema>;

/** The listing a conversation is about. For `unavailable` listings only id, title and status. */
export const conversationListingSchema = z
  .object({
    id: z.uuid(),
    title: z.string(),
    pricePaise: z.number().int().nullable(),
    status: z.enum(CHAT_LISTING_STATUSES),
    /** Thumbnail of the cover photo (public CDN). */
    coverThumbUrl: z.url().nullable(),
  })
  .meta({ id: 'ConversationListing' });
export type ConversationListing = z.output<typeof conversationListingSchema>;

/** The other member, public profile only (never a phone number or email). */
export const conversationUserSchema = z
  .object({
    id: z.uuid(),
    /** Null when the account was deleted (clients show `chat.deleted_user`). */
    displayName: z.string().nullable(),
    avatarUrl: z.url().nullable(),
  })
  .meta({ id: 'ConversationUser' });
export type ConversationUser = z.output<typeof conversationUserSchema>;

export const conversationSchema = z
  .object({
    id: z.uuid(),
    /** The caller's side of the conversation. */
    role: z.enum(CHAT_ROLES),
    listing: conversationListingSchema,
    otherUser: conversationUserSchema,
    /** Null until the first message. */
    lastMessage: z
      .object({
        type: messageTypeSchema,
        /** Text messages only: the first MESSAGE_PREVIEW_LENGTH characters. */
        preview: z.string().nullable(),
        senderId: z.uuid().nullable(),
        createdAt: timestampSchema,
      })
      .nullable(),
    /** Messages from the other member the caller has not read. */
    unreadCount: z.number().int().nonnegative(),
    /** The other member has read every message up to this time (read receipts). */
    otherLastReadAt: timestampSchema.nullable(),
    /** A deal was accepted: contact details may be shared. */
    dealAccepted: z.boolean(),
    /**
     * One member blocked the other (either direction, Step 19): no new messages, offers or orders.
     * Clients show "You can't contact this user" and disable the composer; never who blocked whom.
     */
    blocked: z.boolean(),
    createdAt: timestampSchema,
  })
  .meta({ id: 'Conversation' });
export type Conversation = z.output<typeof conversationSchema>;

/** GET /v1/conversations: conversations with at least one message, newest message first. */
export const conversationsPageSchema = cursorPageSchema(conversationSchema).meta({
  id: 'ConversationsPage',
});
export type ConversationsPage = z.output<typeof conversationsPageSchema>;

/**
 * GET /v1/conversations/{id}/messages: newest first (`cursor` pages to older messages), or with
 * `after`: the messages newer than that time, oldest first (at most `limit`; ask again with the
 * newest one's `createdAt` while `nextCursor` is not null).
 */
export const messagesPageSchema = cursorPageSchema(messageSchema).meta({ id: 'MessagesPage' });
export type MessagesPage = z.output<typeof messagesPageSchema>;

const chatPageLimitSchema = z
  .string({ error: ValidationMessage.PageLimitInvalid })
  .max(10, { error: ValidationMessage.PageLimitInvalid, abort: true })
  .regex(/^\d+$/, { error: ValidationMessage.PageLimitInvalid })
  .transform(Number)
  .pipe(
    z
      .number()
      .int()
      .min(1, { error: ValidationMessage.PageLimitOutOfRange })
      .max(MAX_CHAT_PAGE_SIZE, { error: ValidationMessage.PageLimitOutOfRange }),
  )
  .default(CHAT_PAGE_SIZE);

/** GET /v1/conversations query. */
export const conversationsQuerySchema = z.object(
  { cursor: cursorSchema.optional(), limit: chatPageLimitSchema },
  { error: ValidationMessage.Invalid },
);
export type ConversationsQuery = z.output<typeof conversationsQuerySchema>;

/** GET /v1/conversations/{id}/messages query: `cursor` or `after`, not both. */
export const messagesQuerySchema = z
  .object(
    {
      cursor: cursorSchema.optional(),
      limit: chatPageLimitSchema,
      /** Resync after a reconnect: messages created after this time, oldest first. */
      after: z.iso.datetime({ offset: true, error: ValidationMessage.Invalid }).optional(),
    },
    { error: ValidationMessage.Invalid },
  )
  .refine((query) => query.cursor === undefined || query.after === undefined, {
    error: ValidationMessage.Invalid,
    path: ['after'],
  });
export type MessagesQuery = z.output<typeof messagesQuerySchema>;

/** POST /v1/conversations/{id}/read: the caller has seen every message up to this one. */
export const markReadSchema = z
  .strictObject(
    { lastReadMessageId: z.uuid({ error: ValidationMessage.Invalid }) },
    { error: ValidationMessage.Invalid },
  )
  .meta({ id: 'MarkChatReadRequest' });
export type MarkReadRequest = z.output<typeof markReadSchema>;

/** GET /v1/conversations/unread-count: unread messages over all the caller's conversations. */
export const chatUnreadSchema = z
  .object({ unreadCount: z.number().int().nonnegative() })
  .meta({ id: 'ChatUnreadCount' });
export type ChatUnread = z.output<typeof chatUnreadSchema>;

/**
 * The preview kept for a text message: the first MESSAGE_PREVIEW_LENGTH characters (code points,
 * as PostgreSQL counts them), whitespace runs shown as one space.
 */
export function messagePreview(text: string): string {
  return Array.from(text.replace(/\s+/g, ' ').trim())
    .slice(0, MESSAGE_PREVIEW_LENGTH)
    .join('')
    .trimEnd();
}
