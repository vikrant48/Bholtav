import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { MyProfile, PublicListing } from '@bholtav/api-client';
import { findCity } from '@bholtav/validation';
import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { Share } from 'react-native';
import type { LocationChoice } from '@/lib/buy/buyer-location';
import { PUBLIC_LISTING_ID, publicListing, SELLER_ID } from '@/test-utils/buy-fixtures';
import { conversation } from '@/test-utils/chat-fixtures';
import { apiError, fakeApi, type FakeRoute, testSession } from '@/test-utils/fake-api';
import { negotiation, offerState, SETTINGS } from '@/test-utils/offer-fixtures';
import { ORDER_ID, order, purchaseOptions } from '@/test-utils/order-fixtures';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { CATEGORY_ID, categoryDetail } from '@/test-utils/sell-fixtures';
import { ProductScreen, productIdFromSegment } from './product-screen';

jest.mock('react-native-maps', () => ({
  __esModule: true,
  default: () => null,
  Circle: () => null,
}));
jest.mock('expo-video', () => ({ useVideoPlayer: jest.fn(), VideoView: () => null }));

const SITE_URL = 'https://bholtav.test';
const uuidConversation = conversation(1).id;
const SEGMENT = `iphone-13-128-gb-${PUBLIC_LISTING_ID}`;

const profile: MyProfile = {
  displayName: 'Asha',
  avatar: null,
  defaultLocation: null,
  defaultLocality: null,
  preferredLanguage: 'en',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

async function renderProduct(options: {
  listing?: PublicListing;
  route?: FakeRoute;
  segment?: string;
  viewerId?: string;
  buyerLocation?: LocationChoice;
  routes?: Record<string, FakeRoute>;
}) {
  const queries: URLSearchParams[] = [];
  const api = fakeApi({
    'GET /v1/me/profile': () => Response.json(profile),
    [`GET /v1/categories/${CATEGORY_ID}`]: () => Response.json(categoryDetail),
    'GET /v1/settings/marketplace': () => Response.json(SETTINGS),
    [`GET /v1/listings/${PUBLIC_LISTING_ID}/offer-state`]: () => Response.json(offerState()),
    [`GET /v1/listings/${PUBLIC_LISTING_ID}/purchase-options`]: () =>
      Response.json(purchaseOptions()),
    [`GET /v1/listings/${PUBLIC_LISTING_ID}`]:
      options.route ??
      ((_body, request) => {
        queries.push(new URL(request.url).searchParams);
        return Response.json(options.listing ?? publicListing());
      }),
    ...options.routes,
  });
  const services = createTestServices({ fetch: api.fetch });
  await services.manager.setSession(
    testSession(options.viewerId === undefined ? {} : { id: options.viewerId }),
  );
  const callbacks = {
    onBack: jest.fn<() => void>(),
    onManageListing: jest.fn<() => void>(),
    onSignIn: jest.fn<() => void>(),
    onOpenChat: jest.fn<(conversationId: string) => void>(),
    onOpenOrder: jest.fn<(orderId: string, options?: { pay?: boolean }) => void>(),
  };
  let keyCount = 0;
  const newKey = () => {
    keyCount += 1;
    return `offer-key-${String(keyCount)}`;
  };
  await renderApp(
    <ProductScreen
      segment={options.segment ?? SEGMENT}
      siteUrl={SITE_URL}
      newKey={newKey}
      {...callbacks}
    />,
    {
      services,
      ...(options.buyerLocation === undefined ? {} : { buyerLocation: options.buyerLocation }),
    },
  );
  return { api, queries, ...callbacks };
}

describe('productIdFromSegment', () => {
  it('reads "<slug>-<id>" and a bare ID', () => {
    expect(productIdFromSegment(SEGMENT)).toBe(PUBLIC_LISTING_ID);
    expect(productIdFromSegment(PUBLIC_LISTING_ID.toUpperCase())).toBe(PUBLIC_LISTING_ID);
    expect(productIdFromSegment('not-a-listing')).toBeNull();
    expect(productIdFromSegment(undefined)).toBeNull();
  });
});

describe('ProductScreen', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shows the listing: photos, price, details, approximate area and seller', async () => {
    const { queries } = await renderProduct({ buyerLocation: { kind: 'city', slug: 'bengaluru' } });
    expect(await screen.findByText('iPhone 13, 128 GB')).toBeTruthy();
    expect(screen.getByText('₹35,000')).toBeTruthy();
    expect(screen.getByText('Photo 1 of 3')).toBeTruthy();
    expect(await screen.findByText('Apple')).toBeTruthy();
    expect(screen.getByText('4 GB')).toBeTruthy();
    expect(screen.getByText('2023')).toBeTruthy();
    expect(screen.getByText('Upgraded to a new phone')).toBeTruthy();
    expect(screen.getByText(/Koramangala, Bengaluru · 3.2 km from you/)).toBeTruthy();
    expect(screen.getByText(/The exact place is never shown/)).toBeTruthy();
    expect(screen.getByTestId('approx-area-map')).toBeTruthy();
    expect(screen.getByText('Ravi')).toBeTruthy();
    expect(screen.getByText(/Phone verified/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Video of the item' })).toBeTruthy();

    const bengaluru = findCity('bengaluru');
    expect(queries[0]?.get('lat')).toBe(String(bengaluru?.lat));
    expect(queries[0]?.get('lng')).toBe(String(bengaluru?.lng));
  });

  it('reports the listing: a reason is required, then the report is sent', async () => {
    const { api } = await renderProduct({
      routes: {
        'POST /v1/reports': () =>
          Response.json({ id: '01930000-0000-7000-8000-0000000000aa' }, { status: 201 }),
      },
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Report' }));
    const sheet = within(screen.getByTestId('report-sheet'));
    expect(sheet.getByText('Report this item')).toBeTruthy();
    // A user-only reason is not offered for a listing.
    expect(sheet.queryByRole('radio', { name: 'Fake profile' })).toBeNull();

    await fireEvent.press(sheet.getByTestId('report-submit'));
    expect(sheet.getByText('Choose a reason.')).toBeTruthy();
    expect(api.calls('POST /v1/reports')).toHaveLength(0);

    await fireEvent.press(sheet.getByRole('radio', { name: 'Scam or fraud' }));
    await fireEvent.changeText(sheet.getByTestId('report-details'), 'Asks for advance payment');
    await fireEvent.press(sheet.getByTestId('report-submit'));

    expect(await screen.findByText('Thanks for your report')).toBeTruthy();
    expect(api.calls('POST /v1/reports').map((call) => call.body)).toEqual([
      {
        targetType: 'listing',
        listingId: PUBLIC_LISTING_ID,
        reason: 'scam',
        description: 'Asks for advance payment',
      },
    ]);
  });

  it('shows "already reported" as a note, not an error', async () => {
    await renderProduct({
      routes: { 'POST /v1/reports': () => apiError(409, 'report.already_reported') },
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Report' }));
    const sheet = within(screen.getByTestId('report-sheet'));
    await fireEvent.press(sheet.getByRole('radio', { name: 'Already sold' }));
    await fireEvent.press(sheet.getByTestId('report-submit'));
    expect(
      await screen.findByText('You have already reported this. Our team is looking at it.'),
    ).toBeTruthy();
    expect(screen.getByTestId('report-done')).toBeTruthy();
  });

  describe('Buy now', () => {
    async function openBuySheet() {
      const button = await screen.findByRole('button', { name: 'Buy now' });
      await waitFor(async () => {
        await fireEvent.press(button);
        expect(screen.getByTestId('buy-sheet')).toBeTruthy();
      });
      return within(screen.getByTestId('buy-sheet'));
    }

    it('shows the Secure Pay fee breakdown and opens the new order to pay', async () => {
      const { api, onOpenOrder } = await renderProduct({
        routes: {
          'POST /v1/orders': () =>
            Response.json(
              order({ status: 'awaiting_payment', allowedActions: ['pay', 'cancel'] }),
              {
                status: 201,
              },
            ),
        },
      });
      const sheet = await openBuySheet();
      expect(sheet.getByTestId('safety-tips')).toBeTruthy();
      await fireEvent.press(sheet.getByRole('radio', { name: 'Secure Pay' }));
      expect(sheet.getByText('Item ₹35,000 + buyer protection ₹700 = ₹35,700')).toBeTruthy();
      await fireEvent.press(sheet.getByRole('button', { name: 'Continue to pay ₹35,700' }));
      await waitFor(() => {
        expect(onOpenOrder).toHaveBeenCalledWith(ORDER_ID, { pay: true });
      });
      const [create] = api.calls('POST /v1/orders');
      expect(create?.body).toEqual({ listingId: PUBLIC_LISTING_ID, method: 'secure_pay' });
    });

    it('offers only meeting in person when Secure Pay is not available', async () => {
      await renderProduct({
        routes: {
          [`GET /v1/listings/${PUBLIC_LISTING_ID}/purchase-options`]: () =>
            Response.json(
              purchaseOptions({
                securePayAvailable: false,
                buyerFeePaise: 0,
                totalPaise: 3_500_000,
              }),
            ),
        },
      });
      const sheet = await openBuySheet();
      expect(sheet.queryByRole('radio', { name: 'Secure Pay' })).toBeNull();
      expect(sheet.getByText('Secure Pay is not available for this item.')).toBeTruthy();
      expect(sheet.getByRole('button', { name: 'Reserve and meet' })).toBeTruthy();
    });
  });

  describe('offers', () => {
    async function openOfferSheet() {
      const button = await screen.findByRole('button', { name: 'Make an offer' });
      // The offer state loads first.
      await waitFor(async () => {
        await fireEvent.press(button);
        expect(screen.getByTestId('offer-range-sheet')).toBeTruthy();
      });
      return within(screen.getByTestId('offer-range-sheet'));
    }

    it('checks the range live: 40% floor and at most the asking price', async () => {
      const { api } = await renderProduct({});
      const sheet = await openOfferSheet();
      expect(sheet.getByText('At least ₹14,000 (40% of the price)')).toBeTruthy();
      expect(sheet.getByText('At most the asking price, ₹35,000')).toBeTruthy();
      expect(sheet.getByText('You can make up to 3 offers in this negotiation.')).toBeTruthy();

      await fireEvent.changeText(sheet.getByLabelText('Lowest price'), '13999');
      expect(sheet.getByText('Your lowest price is too low for this item.')).toBeTruthy();
      await fireEvent.changeText(sheet.getByLabelText('Highest price'), '36000');
      expect(
        sheet.getByText('Your highest price cannot be more than the asking price.'),
      ).toBeTruthy();
      await fireEvent.press(sheet.getByRole('button', { name: 'Send offer' }));
      expect(api.calls(`POST /v1/listings/${PUBLIC_LISTING_ID}/negotiations`)).toHaveLength(0);

      await fireEvent.changeText(sheet.getByLabelText('Lowest price'), '28000');
      await fireEvent.changeText(sheet.getByLabelText('Highest price'), '32000');
      expect(sheet.getByText('Between ₹28,000 and ₹32,000')).toBeTruthy();
      await fireEvent.changeText(sheet.getByLabelText('Message (optional)'), 'call 98765 43210');
      expect(
        sheet.getByText(
          'For your safety, phone numbers and UPI IDs can be shared after a deal is accepted.',
        ),
      ).toBeTruthy();
    });

    it('sends the range with an Idempotency-Key and opens the chat', async () => {
      const keys: (string | null)[] = [];
      const started = negotiation(uuidConversation, PUBLIC_LISTING_ID, { role: 'buyer' });
      const { api, onOpenChat } = await renderProduct({
        routes: {
          [`POST /v1/listings/${PUBLIC_LISTING_ID}/negotiations`]: (_body, request) => {
            keys.push(request.headers.get('idempotency-key'));
            return Response.json(started, { status: 201 });
          },
        },
      });
      const sheet = await openOfferSheet();
      await fireEvent.changeText(sheet.getByLabelText('Lowest price'), '28,000');
      await fireEvent.changeText(sheet.getByLabelText('Highest price'), '32000');
      await fireEvent.changeText(sheet.getByLabelText('Message (optional)'), ' Can pick up today ');
      await fireEvent.press(sheet.getByRole('button', { name: 'Send offer' }));
      await waitFor(() => {
        expect(onOpenChat).toHaveBeenCalledWith(uuidConversation);
      });
      expect(api.calls(`POST /v1/listings/${PUBLIC_LISTING_ID}/negotiations`)[0]?.body).toEqual({
        minPaise: 2_800_000,
        maxPaise: 3_200_000,
        message: 'Can pick up today',
      });
      expect(keys).toEqual(['offer-key-1']);
      expect(screen.queryByTestId('offer-range-sheet')).toBeNull();
    });

    it('shows the server’s refusal in the sheet', async () => {
      await renderProduct({
        routes: {
          [`POST /v1/listings/${PUBLIC_LISTING_ID}/negotiations`]: () =>
            apiError(409, 'offer.listing_unavailable'),
        },
      });
      const sheet = await openOfferSheet();
      await fireEvent.changeText(sheet.getByLabelText('Lowest price'), '28000');
      await fireEvent.changeText(sheet.getByLabelText('Highest price'), '32000');
      await fireEvent.press(sheet.getByRole('button', { name: 'Send offer' }));
      expect(await sheet.findByText('This item is no longer available.')).toBeTruthy();
    });

    it('opens the chat of an open negotiation with "View offer"', async () => {
      const open = negotiation(uuidConversation, PUBLIC_LISTING_ID, { role: 'buyer' });
      const { onOpenChat } = await renderProduct({
        routes: {
          [`GET /v1/listings/${PUBLIC_LISTING_ID}/offer-state`]: () =>
            Response.json(
              offerState({
                canStart: false,
                reason: 'offer.already_negotiating',
                openNegotiation: open,
              }),
            ),
        },
      });
      await fireEvent.press(await screen.findByRole('button', { name: 'View offer' }));
      expect(onOpenChat).toHaveBeenCalledWith(uuidConversation);
    });

    it('explains the cooldown with the time a new offer is possible', async () => {
      await renderProduct({
        routes: {
          [`GET /v1/listings/${PUBLIC_LISTING_ID}/offer-state`]: () =>
            Response.json(
              offerState({
                canStart: false,
                reason: 'offer.cooldown',
                retryAt: '2026-12-20T16:00:00.000Z',
              }),
            ),
        },
      });
      const button = await screen.findByRole('button', { name: 'Make an offer' });
      await waitFor(async () => {
        await fireEvent.press(button);
        expect(screen.getByText(/You made an offer on this item recently/)).toBeTruthy();
      });
      expect(screen.getByText(/You can make a new offer after/)).toBeTruthy();
      expect(screen.queryByTestId('offer-range-sheet')).toBeNull();
    });

    it('shows the reservation to the reserved buyer, with "Complete purchase"', async () => {
      await renderProduct({
        listing: publicListing({ status: 'reserved' }),
        routes: {
          [`GET /v1/listings/${PUBLIC_LISTING_ID}/offer-state`]: () =>
            Response.json(
              offerState({
                canStart: false,
                reason: 'offer.not_allowed',
                isReserved: true,
                reservedForYou: true,
                reservationExpiresAt: '2099-01-01T00:00:00.000Z',
              }),
            ),
          [`GET /v1/listings/${PUBLIC_LISTING_ID}/purchase-options`]: () =>
            Response.json(purchaseOptions({ reservedForYou: true })),
        },
      });
      expect(await screen.findByText(/Reserved for you until/)).toBeTruthy();
      expect(await screen.findByRole('button', { name: 'Complete purchase' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Make an offer' })).toBeDisabled();
    });

    it('tells other buyers they can still make a backup offer', async () => {
      await renderProduct({
        listing: publicListing({ status: 'reserved' }),
        routes: {
          [`GET /v1/listings/${PUBLIC_LISTING_ID}/offer-state`]: () =>
            Response.json(offerState({ isReserved: true })),
        },
      });
      expect(await screen.findByText('Reserved – you can still make a backup offer.')).toBeTruthy();
      const sheet = await openOfferSheet();
      expect(
        sheet.getByText('This item is reserved. Your offer will be a backup offer.'),
      ).toBeTruthy();
    });

    it('does not ask for the offer state on the seller’s own listing', async () => {
      const { api } = await renderProduct({ viewerId: SELLER_ID });
      expect(await screen.findByText('This is your listing.')).toBeTruthy();
      expect(api.calls(`GET /v1/listings/${PUBLIC_LISTING_ID}/offer-state`)).toHaveLength(0);
    });
  });

  it('opens the chat with the seller', async () => {
    const chat = conversation(1, {
      listing: { ...conversation(1).listing, id: PUBLIC_LISTING_ID },
    });
    const { api, onOpenChat } = await renderProduct({
      routes: { 'POST /v1/conversations': () => Response.json(chat, { status: 201 }) },
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Chat' }));
    await waitFor(() => {
      expect(onOpenChat).toHaveBeenCalledWith(chat.id);
    });
    expect(api.calls('POST /v1/conversations')[0]?.body).toEqual({ listingId: PUBLIC_LISTING_ID });
  });

  it('explains when the chat cannot be opened', async () => {
    const { onOpenChat } = await renderProduct({
      routes: { 'POST /v1/conversations': () => apiError(409, 'chat.listing_unavailable') },
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Chat' }));
    expect(await screen.findByText('This item is no longer available for chat.')).toBeTruthy();
    expect(onOpenChat).not.toHaveBeenCalled();
  });

  it('saves to favourites and removes again', async () => {
    let saved: string[] = [];
    const { api } = await renderProduct({
      routes: {
        'GET /v1/me/favorites/status': () => Response.json({ savedIds: saved }),
        [`PUT /v1/me/favorites/${PUBLIC_LISTING_ID}`]: () => {
          saved = [PUBLIC_LISTING_ID];
          return new Response(null, { status: 204 });
        },
        [`DELETE /v1/me/favorites/${PUBLIC_LISTING_ID}`]: () => {
          saved = [];
          return new Response(null, { status: 204 });
        },
      },
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved to your favourites.')).toBeTruthy();
    expect(api.calls(`PUT /v1/me/favorites/${PUBLIC_LISTING_ID}`)).toHaveLength(1);
    await fireEvent.press(await screen.findByRole('button', { name: 'Saved' }));
    expect(await screen.findByText('Removed from your favourites.')).toBeTruthy();
    expect(api.calls(`DELETE /v1/me/favorites/${PUBLIC_LISTING_ID}`)).toHaveLength(1);
  });

  it('puts the heart back and explains when saving fails', async () => {
    await renderProduct({
      routes: {
        'GET /v1/me/favorites/status': () => Response.json({ savedIds: [] }),
        [`PUT /v1/me/favorites/${PUBLIC_LISTING_ID}`]: () =>
          apiError(409, 'favorite.limit_reached'),
      },
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/You can save up to 500 items/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  });

  it('records a view once, but not of the seller’s own listing', async () => {
    const record = (): Response => new Response(null, { status: 204 });
    const { api } = await renderProduct({ routes: { 'POST /v1/me/recently-viewed': record } });
    await screen.findByText('iPhone 13, 128 GB');
    await waitFor(() => {
      expect(api.calls('POST /v1/me/recently-viewed')).toHaveLength(1);
    });
    expect(api.calls('POST /v1/me/recently-viewed')[0]?.body).toEqual({
      listingId: PUBLIC_LISTING_ID,
    });

    const own = await renderProduct({
      viewerId: SELLER_ID,
      routes: { 'POST /v1/me/recently-viewed': record },
    });
    await screen.findAllByText('This is your listing.');
    expect(own.api.calls('POST /v1/me/recently-viewed')).toHaveLength(0);
  });

  it('shares the website link of the listing', async () => {
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    await renderProduct({});
    await fireEvent.press(await screen.findByRole('button', { name: 'Share' }));
    expect(share).toHaveBeenCalledTimes(1);
    const content = JSON.stringify(share.mock.calls[0]?.[0]);
    expect(content).toContain(`${SITE_URL}/item/iphone-13-128-gb-${PUBLIC_LISTING_ID}`);
    expect(content).toContain('iPhone 13, 128 GB for ₹35,000 on Bholtav');
  });

  it('replaces buyer actions on the seller’s own listing', async () => {
    const { onManageListing } = await renderProduct({ viewerId: SELLER_ID });
    expect(await screen.findByText('This is your listing.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Make an offer' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Chat' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Share' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Manage in My listings' }));
    expect(onManageListing).toHaveBeenCalled();
  });

  it('turns Buy now off while the item is reserved', async () => {
    await renderProduct({ listing: publicListing({ status: 'reserved' }) });
    expect(
      await screen.findByText('Reserved for another buyer right now. You can still make an offer.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Buy now' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Make an offer' })).toBeEnabled();
  });

  it('turns offers, Buy now and Chat off once sold', async () => {
    await renderProduct({ listing: publicListing({ status: 'sold' }) });
    expect(await screen.findByText('This item has been sold.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Make an offer' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Buy now' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Chat' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('says when the listing is not available', async () => {
    const { onBack } = await renderProduct({
      route: () => apiError(404, 'listing.not_found'),
    });
    expect(await screen.findByText('This listing is not available.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('does not ask the API for a link without a listing ID', async () => {
    const { api } = await renderProduct({ segment: 'just-a-title' });
    expect(screen.getByText('This listing is not available.')).toBeTruthy();
    expect(api.requests.filter((request) => request.path.startsWith('/v1/listings'))).toEqual([]);
  });
});
