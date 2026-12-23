import {
  CHAT_OFFER_STATUSES,
  CHAT_SYSTEM_CODES,
  findContactDetails,
  messagePreview,
  type ChatMessage,
  type ChatOffer,
  type ChatSystem,
  type ChatSystemCode,
  type Conversation,
  type ConversationUser,
  type SupportedLanguage,
} from '@bholtav/validation';
import type { I18nContextValue } from '@/lib/i18n/I18nProvider';
import { formatDate, formatPrice, intlLocale } from '@/lib/sell/format';

type Translate = I18nContextValue['t'];

/** Window event fired after a chat was read here, so the unread badge refreshes at once. */
export const CHATS_CHANGED_EVENT = 'bholtav:chats-changed';

export function announceChatsChanged(): void {
  window.dispatchEvent(new Event(CHATS_CHANGED_EVENT));
}

export function chatPath(conversationId: string): string {
  return `/chats/${conversationId}`;
}

/** The other member's name, or "Deleted user" for a deleted account. */
export function otherUserName(user: ConversationUser, t: Translate): string {
  return user.displayName ?? t('chat.deleted_user');
}

/** Text of a system notice (a generic text for codes this version does not know). */
export function systemText(system: ChatSystem, t: Translate): string {
  const code = CHAT_SYSTEM_CODES.find((known) => known === system.code);
  return code === undefined ? t('chat.system.unknown') : t(systemKey(code));
}

function systemKey(code: ChatSystemCode) {
  return `chat.system.${code}` as const;
}

/** `₹30,000 – ₹35,000` (a buyer's range) or `₹32,000` (one price) of an offer card. */
export function offerAmountText(
  offer: Pick<ChatOffer, 'minPaise' | 'maxPaise' | 'pricePaise'>,
  language: SupportedLanguage,
  t: Translate,
): string | null {
  if (offer.minPaise !== null && offer.maxPaise !== null) {
    return t('chat.offer.range', {
      min: formatPrice(offer.minPaise, language),
      max: formatPrice(offer.maxPaise, language),
    });
  }
  if (offer.pricePaise !== null) {
    return t('chat.offer.price', { price: formatPrice(offer.pricePaise, language) });
  }
  return null;
}

export function offerStatusText(offer: Pick<ChatOffer, 'status'>, t: Translate): string {
  const status = CHAT_OFFER_STATUSES.find((known) => known === offer.status) ?? 'pending';
  return t(`chat.offer.status.${status}`);
}

/** The chat list's preview of the last message, in the UI language. */
export function conversationPreview(
  conversation: Pick<Conversation, 'lastMessage'>,
  myId: string,
  t: Translate,
): string {
  const last = conversation.lastMessage;
  if (last === null) return '';
  let text: string;
  switch (last.type) {
    case 'text':
      text = last.preview ?? '';
      break;
    case 'image':
      text = t('chat.preview.image');
      break;
    case 'offer':
      text = t('chat.preview.offer');
      break;
    case 'system':
      return t('chat.preview.system');
  }
  return last.senderId === myId ? t('chat.preview.you', { text }) : text;
}

function compareMessages(a: ChatMessage, b: ChatMessage): number {
  if (a.createdAt !== b.createdAt) return Date.parse(a.createdAt) - Date.parse(b.createdAt);
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Adds messages to a list (oldest first), once each, in order. */
export function mergeMessages(
  current: readonly ChatMessage[],
  incoming: readonly ChatMessage[],
): ChatMessage[] {
  if (incoming.length === 0) return [...current];
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort(compareMessages);
}

/** True when `a` is later than `b` (ISO times, null = never). */
export function isLater(a: string, b: string | null): boolean {
  return b === null || Date.parse(a) > Date.parse(b);
}

/**
 * A conversation after a live message: new last message (unless an older one arrived late) and,
 * for the other member's text, image or offer, one more unread (system notices are not counted,
 * like on the server; `viewing` = the chat is open, it is marked read there).
 */
export function applyMessage(
  conversation: Conversation,
  message: ChatMessage,
  myId: string,
  viewing = false,
): Conversation {
  const newer =
    conversation.lastMessage === null ||
    isLater(message.createdAt, conversation.lastMessage.createdAt);
  const fromOther = message.senderId !== null && message.senderId !== myId;
  return {
    ...conversation,
    lastMessage: newer
      ? {
          type: message.type,
          preview:
            message.type === 'text' && message.text !== null ? messagePreview(message.text) : null,
          senderId: message.senderId,
          createdAt: message.createdAt,
        }
      : conversation.lastMessage,
    unreadCount: conversation.unreadCount + (fromOther && !viewing ? 1 : 0),
  };
}

/** Newest message first (the chat list's order). */
export function sortConversations(items: readonly Conversation[]): Conversation[] {
  const time = (item: Conversation) =>
    item.lastMessage === null ? 0 : Date.parse(item.lastMessage.createdAt);
  return [...items].sort((a, b) => time(b) - time(a) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

/** Adds or replaces conversations by ID and sorts them. */
export function upsertConversations(
  current: readonly Conversation[],
  incoming: readonly Conversation[],
): Conversation[] {
  const byId = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) byId.set(item.id, item);
  return sortConversations([...byId.values()]);
}

/** The local calendar day of a time, for day separators. */
export function dayKey(iso: string): string {
  const date = new Date(iso);
  return `${String(date.getFullYear())}-${String(date.getMonth() + 1)}-${String(date.getDate())}`;
}

/** "Today", "Yesterday" or a date. */
export function dayLabel(
  iso: string,
  language: SupportedLanguage,
  t: Translate,
  now: Date = new Date(),
): string {
  const key = dayKey(iso);
  if (key === dayKey(now.toISOString())) return t('chat.day.today');
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (key === dayKey(yesterday.toISOString())) return t('chat.day.yesterday');
  return formatDate(iso, language);
}

/** `4:05 pm` in the UI language. */
export function timeOfDay(iso: string, language: SupportedLanguage): string {
  return new Intl.DateTimeFormat(intlLocale(language), {
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

/** The list's time: the time today, else the date. */
export function listTime(iso: string, language: SupportedLanguage, now: Date = new Date()): string {
  return dayKey(iso) === dayKey(now.toISOString())
    ? timeOfDay(iso, language)
    : formatDate(iso, language);
}

/** Read receipt of one of my messages: read once the other member read up to it. */
export function receiptFor(message: ChatMessage, otherLastReadAt: string | null): 'sent' | 'read' {
  return otherLastReadAt !== null && Date.parse(message.createdAt) <= Date.parse(otherLastReadAt)
    ? 'read'
    : 'sent';
}

/**
 * Whether the text must not be sent: contact details (phone, UPI ID, email) before a deal is
 * accepted. The API checks the same rule; this only saves a round trip.
 */
export function blocksContactDetails(text: string, dealAccepted: boolean): boolean {
  return !dealAccepted && findContactDetails(text).length > 0;
}

/** The newest message the other member (or the system) sent: what "read" is marked up to. */
export function newestIncoming(messages: readonly ChatMessage[], myId: string): ChatMessage | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message !== undefined && message.senderId !== myId) return message;
  }
  return null;
}
