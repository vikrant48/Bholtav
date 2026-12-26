import { listingSlug } from '@bholtav/validation';
import { router } from 'expo-router';

/** Opens a listing's product page (`/item/<title-slug>-<id>`). */
export function openListing(listing: { id: string; title: string }): void {
  router.push({
    pathname: '/item/[slug]',
    params: { slug: `${listingSlug(listing.title)}-${listing.id}` },
  });
}

/** Opens a chat (`/chats/<conversation id>`). */
export function openChat(conversationId: string): void {
  router.push({ pathname: '/chats/[id]', params: { id: conversationId } });
}

/**
 * Opens an order (`/orders/<id>`). With `pay`, the order screen starts the Secure Pay checkout
 * at once (right after Buy now).
 */
export function openOrder(orderId: string, options: { pay?: boolean } = {}): void {
  router.push({
    pathname: '/orders/[id]',
    params: options.pay === true ? { id: orderId, pay: '1' } : { id: orderId },
  });
}

/** Opens a user's public profile (`/user/<id>`). */
export function openProfile(userId: string): void {
  router.push({ pathname: '/user/[id]', params: { id: userId } });
}

/** Opens My listings (`/my-listings`). */
export function openMyListings(): void {
  router.push('/my-listings');
}

/** Opens Secure Pay setup for sellers (`/payout`, the website's `/settings/secure-pay`). */
export function openPayout(): void {
  router.push('/payout');
}

/**
 * Opens "Forgot password?" (`/forgot-password`), with the email filled in when it is known.
 * Works signed out (email sign-in) and signed in (Change password).
 */
export function openForgotPassword(email?: string | null): void {
  const known = email?.trim() ?? '';
  router.push(
    known === '' ? '/forgot-password' : { pathname: '/forgot-password', params: { email: known } },
  );
}

/** Opens the Search tab with these search parameters. */
export function openSearch(params: Record<string, string>): void {
  router.navigate({ pathname: '/search', params });
}

/** Back, or Home when there is nothing to go back to (opened from a link). */
export function goBack(): void {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}
