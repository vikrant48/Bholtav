import type { ChatMessage, ChatSystem, Conversation, ConversationUser } from '@bholtav/api-client';
import type { Translate } from '@bholtav/i18n';
import type { SupportedLanguage } from '@bholtav/validation';
import type { I18n } from '@/lib/i18n/i18n-context';
import { localeOf } from '@/lib/sell/format';

type T = I18n['t'];

/** The other member's name; a deleted account has none (shown as "Deleted user"). */
export function userName(user: ConversationUser, t: T): string {
  return user.displayName ?? t('chat.deleted_user');
}

/**
 * A system notice in the UI language: `chat.system.<code>`, or a generic text for codes this
 * version of the app does not know yet.
 */
export function systemText(
  system: ChatSystem,
  t: T,
  translateCode: Translate,
  known: (key: string) => boolean,
): string {
  const key = `chat.system.${system.code}`;
  return known(key) ? translateCode(key, system.params) : t('chat.system.unknown');
}

/** The order a system message is about (`order.*` codes carry `{ orderId }`), or null. */
export function systemOrderId(system: ChatSystem): string | null {
  if (!system.code.startsWith('order.')) return null;
  const orderId = system.params.orderId;
  return typeof orderId === 'string' && orderId !== '' ? orderId : null;
}

/**
 * The last-message line of a chat list row: the text, or "Photo" / "Offer" / "Update about this
 * item"; the viewer's own messages start with "You: ".
 */
export function lastMessageText(conversation: Conversation, viewerId: string | null, t: T): string {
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
  return last.senderId !== null && last.senderId === viewerId
    ? t('chat.preview.you', { text })
    : text;
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** "10:30 am" in the UI language (device time zone). */
export function clockTime(iso: string, language: SupportedLanguage): string {
  return new Intl.DateTimeFormat(localeOf(language), { hour: 'numeric', minute: '2-digit' }).format(
    new Date(iso),
  );
}

/** The time of a chat list row: the clock time today, otherwise the date ("20 Dec"). */
export function listTime(
  iso: string,
  language: SupportedLanguage,
  now: number = Date.now(),
): string {
  const date = new Date(iso);
  const today = new Date(now);
  if (sameDay(date, today)) return clockTime(iso, language);
  return new Intl.DateTimeFormat(localeOf(language), {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
  }).format(date);
}

/** A day separator: "Today", "Yesterday" or the date ("Mon, 14 Dec 2026"). */
export function dayLabel(
  iso: string,
  language: SupportedLanguage,
  t: T,
  now: number = Date.now(),
): string {
  const date = new Date(iso);
  const today = new Date(now);
  if (sameDay(date, today)) return t('chat.day.today');
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (sameDay(date, yesterday)) return t('chat.day.yesterday');
  return new Intl.DateTimeFormat(localeOf(language), {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

/** The other member has read this message (their read time is at or after it). */
export function isReadByOther(message: ChatMessage, otherLastReadAt: string | null): boolean {
  return otherLastReadAt !== null && Date.parse(message.createdAt) <= Date.parse(otherLastReadAt);
}

/** A row of the chat screen's message list. */
export type ChatRow =
  | { kind: 'message'; key: string; message: ChatMessage }
  | { kind: 'day'; key: string; iso: string };

/**
 * Messages (newest first, as loaded) with a day separator after the oldest message of each day,
 * for a list drawn bottom-up (newest at the bottom).
 */
export function chatRows(messages: readonly ChatMessage[]): ChatRow[] {
  const rows: ChatRow[] = [];
  messages.forEach((message, index) => {
    rows.push({ kind: 'message', key: message.id, message });
    const older = messages[index + 1];
    if (older === undefined || !sameDay(new Date(older.createdAt), new Date(message.createdAt))) {
      rows.push({ kind: 'day', key: `day-${message.id}`, iso: message.createdAt });
    }
  });
  return rows;
}
