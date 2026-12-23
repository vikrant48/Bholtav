import { describe, expect, it } from 'vitest';
import { PRODUCT_ACTIONS, productActionsView, SIGN_IN_ACTIONS } from './product-actions';

const SELLER = 'seller-1';

function disabledOf(view: ReturnType<typeof productActionsView>): string[] {
  return view.actions.filter((entry) => entry.disabled).map((entry) => entry.action);
}

describe('productActionsView', () => {
  it('shows all six buttons, enabled, on an active listing', () => {
    const view = productActionsView({ status: 'active', sellerId: SELLER, viewerId: null });
    expect(view.own).toBe(false);
    expect(view.notice).toBeNull();
    expect(view.actions.map((entry) => entry.action)).toEqual([...PRODUCT_ACTIONS]);
    expect(disabledOf(view)).toEqual([]);
  });

  it('disables Buy now while reserved', () => {
    const view = productActionsView({ status: 'reserved', sellerId: SELLER, viewerId: 'buyer' });
    expect(view.notice).toBe('product.reserved');
    expect(disabledOf(view)).toEqual(['buy_now']);
  });

  it('keeps Buy now on for the buyer the listing is reserved for', () => {
    const view = productActionsView({
      status: 'reserved',
      sellerId: SELLER,
      viewerId: 'buyer',
      reservedForViewer: true,
    });
    expect(disabledOf(view)).toEqual([]);
  });

  it('disables Make offer, Buy now and Chat when sold', () => {
    const view = productActionsView({ status: 'sold', sellerId: SELLER, viewerId: 'buyer' });
    expect(view.notice).toBe('product.sold');
    expect(disabledOf(view)).toEqual(['make_offer', 'buy_now', 'chat']);
  });

  it("replaces buyer actions on the seller's own listing", () => {
    const view = productActionsView({ status: 'active', sellerId: SELLER, viewerId: SELLER });
    expect(view.own).toBe(true);
    expect(view.notice).toBe('product.own_listing');
    expect(view.actions).toEqual([{ action: 'share', disabled: false }]);
  });

  it('needs sign-in for everything except Share', () => {
    expect(SIGN_IN_ACTIONS.has('share')).toBe(false);
    expect(
      PRODUCT_ACTIONS.filter((action) => action !== 'share').every((a) => SIGN_IN_ACTIONS.has(a)),
    ).toBe(true);
  });
});
