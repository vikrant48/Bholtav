import type { PublicListing } from '@bholtav/api-client';
import { listingPath } from '@bholtav/validation';
import { Platform, Share } from 'react-native';

/** Buttons of the product page. */
export type ProductAction = 'make_offer' | 'buy_now' | 'chat' | 'save' | 'share' | 'report';

/** Actions that need a signed-in buyer. */
export const SIGNED_IN_ACTIONS: ReadonlySet<ProductAction> = new Set([
  'make_offer',
  'buy_now',
  'chat',
  'save',
  'report',
]);

export interface ProductActionState {
  /** The viewer is the seller: buyer actions are replaced by a link to "My listings". */
  own: boolean;
  /** Status notice above the buttons. */
  notice: 'product.own_listing' | 'product.reserved' | 'product.sold' | null;
  /** Buttons shown (in order) and whether each is enabled. */
  primary: { action: 'make_offer' | 'buy_now'; enabled: boolean }[];
  secondary: { action: 'chat' | 'save' | 'share' | 'report'; enabled: boolean }[];
}

/**
 * Which product page buttons show and work (brief §2 and decisions §8.4):
 * - own listing: only Share, with "This is your listing" and a link to My listings;
 * - reserved: Buy now is off for everyone except the reserved buyer (it completes their purchase);
 *   offers stay possible as backup offers;
 * - sold: Make offer, Buy now and Chat are off.
 */
export function productActionState(
  listing: Pick<PublicListing, 'status' | 'seller'>,
  viewerId: string | null,
  /** The listing is reserved for the viewer (from GET /v1/listings/{id}/purchase-options). */
  reservedForYou = false,
): ProductActionState {
  if (viewerId !== null && listing.seller.id === viewerId) {
    return {
      own: true,
      notice: 'product.own_listing',
      primary: [],
      secondary: [{ action: 'share', enabled: true }],
    };
  }
  const sold = listing.status === 'sold';
  const reserved = listing.status === 'reserved';
  return {
    own: false,
    notice: sold ? 'product.sold' : reserved ? 'product.reserved' : null,
    primary: [
      { action: 'make_offer', enabled: !sold },
      { action: 'buy_now', enabled: !sold && (!reserved || reservedForYou) },
    ],
    secondary: [
      { action: 'chat', enabled: !sold },
      { action: 'save', enabled: true },
      { action: 'share', enabled: true },
      { action: 'report', enabled: true },
    ],
  };
}

/** The public web address of a listing (the website's product page). */
export function listingShareUrl(siteUrl: string, listing: { id: string; title: string }): string {
  return new URL(listingPath(listing), siteUrl).toString();
}

/**
 * Opens the system share sheet with the listing's link. iOS takes the link separately; Android
 * shares one text, so the link goes at its end.
 */
export async function shareListing(options: { text: string; url: string }): Promise<void> {
  const { text, url } = options;
  await Share.share(
    Platform.OS === 'ios' ? { message: text, url } : { message: `${text}\n${url}` },
  );
}
