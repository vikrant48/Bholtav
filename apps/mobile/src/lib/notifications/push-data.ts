import {
  CHAT_MESSAGE_PUSH_TYPE,
  PAYOUT_SETTINGS_PATH,
  type PushData,
  pushDataSchema,
} from '@bholtav/validation';
import type { Href } from 'expo-router';
import { z } from 'zod';

/*
 * Push payloads (`PushData`, written by the worker). A tap is acted on only after the payload
 * passes the shared schema, and only for in-app paths the app knows; anything else is ignored.
 */

const uuidSchema = z.uuid();
const ITEM_SLUG = /^[^/]+$/;

/** The payload of a push, or null when it is not a valid Bhavbol push. */
export function parsePushData(raw: unknown): PushData | null {
  const parsed = pushDataSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/**
 * The screen a push opens: chats, orders, product pages, Alerts, saved searches, My listings or
 * Secure Pay setup (the website path `/settings/secure-pay` is the app's `/payout`); else null.
 */
export function pushHref(data: PushData): Href | null {
  const [path] = data.url.split(/[?#]/);
  if (path === undefined) return null;
  if (path === '/alerts') return '/alerts';
  if (path === '/saved-searches') return '/saved-searches';
  if (path === '/my-listings') return '/my-listings';
  if (path === PAYOUT_SETTINGS_PATH) return '/payout';
  const parts = path.split('/');
  if (parts.length !== 3) return null;
  const [, section, rawSegment = ''] = parts;
  const segment = decodeSegment(rawSegment);
  if (segment === null || segment === '') return null;
  if (section === 'chats' && uuidSchema.safeParse(segment).success) {
    return { pathname: '/chats/[id]', params: { id: segment } };
  }
  if (section === 'orders' && uuidSchema.safeParse(segment).success) {
    return { pathname: '/orders/[id]', params: { id: segment } };
  }
  if (section === 'item' && ITEM_SLUG.test(segment)) {
    return { pathname: '/item/[slug]', params: { slug: segment } };
  }
  return null;
}

/**
 * Handles a notification tap: validates the payload and opens its screen. Returns the payload
 * acted on, or null when it was ignored.
 */
export function handlePushTap(raw: unknown, navigate: (href: Href) => void): PushData | null {
  const data = parsePushData(raw);
  if (data === null) return null;
  const href = pushHref(data);
  if (href === null) return null;
  navigate(href);
  return data;
}

/**
 * Whether a push arriving while the app is open shows a banner: always, except a chat message
 * for the chat that is on screen (it is already visible there).
 */
export function shouldShowInForeground(
  raw: unknown,
  isConversationActive: (conversationId: string) => boolean,
): boolean {
  const data = parsePushData(raw);
  if (data?.type !== CHAT_MESSAGE_PUSH_TYPE || data.conversationId === undefined) return true;
  return !isConversationActive(data.conversationId);
}
