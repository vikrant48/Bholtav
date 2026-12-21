import { describe, expect, it } from '@jest/globals';
import { publicListing, SELLER_ID } from '@/test-utils/buy-fixtures';
import { uuid } from '@/test-utils/sell-fixtures';
import { listingShareUrl, productActionState } from './product-actions';

const BUYER_ID = uuid(901);

describe('productActionState', () => {
  it('offers every action on an active listing', () => {
    const state = productActionState(publicListing(), BUYER_ID);
    expect(state.own).toBe(false);
    expect(state.notice).toBeNull();
    expect(state.primary.every((action) => action.enabled)).toBe(true);
    expect(state.secondary.map((action) => action.action)).toEqual([
      'chat',
      'save',
      'share',
      'report',
    ]);
  });

  it('keeps offers but turns Buy now off while reserved', () => {
    const state = productActionState(publicListing({ status: 'reserved' }), BUYER_ID);
    expect(state.notice).toBe('product.reserved');
    expect(state.primary).toEqual([
      { action: 'make_offer', enabled: true },
      { action: 'buy_now', enabled: false },
    ]);
  });

  it('turns offers, Buy now and Chat off once sold', () => {
    const state = productActionState(publicListing({ status: 'sold' }), BUYER_ID);
    expect(state.notice).toBe('product.sold');
    expect(state.primary.every((action) => !action.enabled)).toBe(true);
    expect(state.secondary.find((action) => action.action === 'chat')?.enabled).toBe(false);
    expect(state.secondary.find((action) => action.action === 'share')?.enabled).toBe(true);
  });

  it('replaces buyer actions on the seller’s own listing', () => {
    const state = productActionState(publicListing(), SELLER_ID);
    expect(state).toEqual({
      own: true,
      notice: 'product.own_listing',
      primary: [],
      secondary: [{ action: 'share', enabled: true }],
    });
  });

  it('treats a signed-out viewer as a buyer', () => {
    expect(productActionState(publicListing(), null).own).toBe(false);
  });
});

describe('listingShareUrl', () => {
  it('links to the website’s product page', () => {
    const listing = publicListing();
    expect(listingShareUrl('https://bholtav.test', listing)).toBe(
      `https://bholtav.test/item/iphone-13-128-gb-${listing.id}`,
    );
  });
});
