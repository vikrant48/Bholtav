import type { PublicListing } from '@bholtav/validation';

/** The six buttons of a product page, in display order. */
export const PRODUCT_ACTIONS = [
  'make_offer',
  'buy_now',
  'chat',
  'save',
  'share',
  'report',
] as const;
export type ProductAction = (typeof PRODUCT_ACTIONS)[number];

/** Actions that need a signed-in buyer (Share works for everyone). */
export const SIGN_IN_ACTIONS: ReadonlySet<ProductAction> = new Set([
  'make_offer',
  'buy_now',
  'chat',
  'save',
  'report',
]);

export type ProductNotice = 'product.own_listing' | 'product.reserved' | 'product.sold';

export interface ProductActionsView {
  /** The viewer is the seller: buyer actions are replaced by a link to "My listings". */
  readonly own: boolean;
  readonly notice: ProductNotice | null;
  readonly actions: readonly { readonly action: ProductAction; readonly disabled: boolean }[];
}

/**
 * Which buttons a viewer gets (brief §2 buy flow, §8.4):
 * - own listing: no buyer actions, only Share (and the "This is your listing" notice);
 * - sold: Make offer, Buy now and Chat are disabled;
 * - reserved: Buy now is disabled (other buyers' offers are backup offers, Step 15), except for
 *   the buyer it is reserved for, who completes the purchase with it (Step 17).
 */
export function productActionsView(input: {
  readonly status: PublicListing['status'];
  readonly sellerId: string;
  /** The signed-in user (null when signed out or still loading). */
  readonly viewerId: string | null;
  /** The listing is reserved for the viewer (from their offer state). */
  readonly reservedForViewer?: boolean;
}): ProductActionsView {
  if (input.viewerId !== null && input.viewerId === input.sellerId) {
    return {
      own: true,
      notice: 'product.own_listing',
      actions: [{ action: 'share', disabled: false }],
    };
  }
  const disabled = (action: ProductAction): boolean => {
    if (input.status === 'sold') {
      return action === 'make_offer' || action === 'buy_now' || action === 'chat';
    }
    if (input.status === 'reserved')
      return action === 'buy_now' && input.reservedForViewer !== true;
    return false;
  };
  return {
    own: false,
    notice:
      input.status === 'sold'
        ? 'product.sold'
        : input.status === 'reserved'
          ? 'product.reserved'
          : null,
    actions: PRODUCT_ACTIONS.map((action) => ({ action, disabled: disabled(action) })),
  };
}
