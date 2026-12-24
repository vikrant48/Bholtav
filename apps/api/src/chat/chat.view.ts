import { type Media as MediaRow, type Message as MessageRow, publicMediaUrl } from '@bholtav/db';
import {
  type ChatImage,
  type ChatMessage,
  type ChatOffer,
  type ChatRole,
  chatSystemSchema,
  type Conversation,
  type ConversationListing,
} from '@bholtav/validation';
import { isPublicListing } from '../listings/saved-listing.view.js';
import type { ConversationRecord, MemberRecord } from './chat.repository.js';

/*
 * Views of chat rows (Step 14), built field by field. Never a phone number, an email, the exact
 * location or the hidden minimum price: the other member is a display name and an avatar only,
 * the listing is what its public page shows.
 */

/** The caller's side of the conversation (the caller must be a member). */
export function roleOf(row: { readonly buyerId: string }, userId: string): ChatRole {
  return row.buyerId === userId ? 'buyer' : 'seller';
}

/** The other member's user ID. */
export function otherMemberOf(
  row: { readonly buyerId: string; readonly sellerId: string },
  userId: string,
): string {
  return row.buyerId === userId ? row.sellerId : row.buyerId;
}

function toConversationListing(
  record: ConversationRecord,
  cover: MediaRow | undefined,
  publicBaseUrl: string,
): ConversationListing {
  const title = record.listingTitle;
  const price = record.listingPricePaise;
  if (
    !isPublicListing({ status: record.listingStatus, sellerStatus: record.sellerStatus }) ||
    title === null ||
    price === null
  ) {
    return {
      id: record.row.listingId,
      title: title ?? '',
      pricePaise: null,
      status: 'unavailable',
      coverThumbUrl: null,
    };
  }
  const thumb = cover?.status === 'ready' ? cover.variants?.thumb : undefined;
  return {
    id: record.row.listingId,
    title,
    pricePaise: price,
    status: record.listingStatus as Exclude<ConversationListing['status'], 'unavailable'>,
    coverThumbUrl: thumb === undefined ? null : publicMediaUrl(publicBaseUrl, thumb.key),
  };
}

/** A conversation as the caller sees it. */
export function toConversation(
  record: ConversationRecord,
  userId: string,
  other: MemberRecord | undefined,
  cover: MediaRow | undefined,
  publicBaseUrl: string,
  /** Either member blocked the other (Step 19): never says who. */
  blocked = false,
): Conversation {
  const { row } = record;
  const role = roleOf(row, userId);
  const deleted = other === undefined || other.status === 'deleted';
  const avatar = deleted ? null : other.avatar;
  return {
    id: row.id,
    role,
    listing: toConversationListing(record, cover, publicBaseUrl),
    otherUser: {
      id: otherMemberOf(row, userId),
      // Null for a deleted account: clients show their own "deleted user" text.
      displayName: deleted ? null : other.displayName,
      avatarUrl:
        avatar?.status === 'ready' && avatar.variants !== null
          ? publicMediaUrl(publicBaseUrl, avatar.variants.thumb.key)
          : null,
    },
    // Times of messages and read receipts are exact (microseconds), like the messages' `createdAt`.
    lastMessage:
      record.lastMessageAtExact === null || row.lastMessageType === null
        ? null
        : {
            type: row.lastMessageType,
            preview: row.lastMessagePreview,
            senderId: row.lastMessageSenderId,
            createdAt: record.lastMessageAtExact,
          },
    unreadCount: role === 'buyer' ? row.buyerUnreadCount : row.sellerUnreadCount,
    otherLastReadAt: role === 'buyer' ? record.sellerLastReadAtExact : record.buyerLastReadAtExact,
    dealAccepted: row.dealAcceptedAt !== null,
    blocked,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Signed links to a chat photo's sizes (made by the service for the members only). */
export interface SignedChatImage {
  readonly url: string;
  readonly thumbUrl: string;
}

/**
 * A message as the members see it, or undefined when it cannot be shown: a photo that is no longer
 * available (e.g. removed with its sender's account), an offer card whose live state could not be
 * read (`offer`, built for the viewer by OfferViewsService, Step 15) or stored data that does not
 * match its type (left out rather than failing the whole page).
 */
export function toChatMessage(
  row: MessageRow,
  image: { readonly media: MediaRow; readonly signed: SignedChatImage } | undefined,
  offer?: ChatOffer,
  createdAtExact?: string,
): ChatMessage | undefined {
  const base = {
    id: row.id,
    conversationId: row.conversationId,
    senderId: row.senderId,
    type: row.type,
    text: null,
    image: null,
    offer: null,
    system: null,
    // The exact time (microseconds) when known: clients resync with `after=<createdAt>`, and a
    // time rounded to the millisecond would return their newest message again.
    createdAt: createdAtExact ?? row.createdAt.toISOString(),
  };
  switch (row.type) {
    case 'text':
      return row.body === null ? undefined : { ...base, text: row.body };
    case 'image': {
      const medium = image?.media.variants?.medium;
      if (image === undefined || image.media.status !== 'ready' || medium === undefined) {
        return undefined;
      }
      const chatImage: ChatImage = {
        url: image.signed.url,
        width: medium.width,
        height: medium.height,
        thumbUrl: image.signed.thumbUrl,
      };
      return { ...base, image: chatImage };
    }
    case 'offer':
      return offer === undefined ? undefined : { ...base, offer };
    case 'system': {
      const system = chatSystemSchema.safeParse(row.data);
      return system.success ? { ...base, system: system.data } : undefined;
    }
  }
}
