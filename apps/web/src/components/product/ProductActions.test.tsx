// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError, fakeApi, makeProfile, makeSession, makeUser } from '@/test-utils/fake-api';
import { CONVERSATION_ID, makeConversation } from '@/test-utils/chat';
import { renderWithProviders } from '@/test-utils/render';
import { makeNegotiation, makeOfferState, makeSettings } from '@/test-utils/offers';
import { PUBLIC_LISTING_ID, SELLER_ID } from '@/test-utils/search';
import { ProductActions, type ProductActionsProps } from './ProductActions';

const PATH = `/item/iphone-13-128-gb-${PUBLIC_LISTING_ID}`;
const URL = `https://bholtav.test${PATH}`;

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => window.location.pathname,
}));

function signedOut() {
  return fakeApi({ 'POST /v1/auth/refresh': () => apiError(401, 'auth.refresh_invalid') });
}

function signedIn(routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'POST /v1/auth/refresh': () => Response.json(makeSession()),
    'GET /v1/me/profile': () => Response.json(makeProfile()),
    ...routes,
  });
}

function renderActions(
  fetch: typeof globalThis.fetch,
  listing: Partial<ProductActionsProps['listing']> = {},
) {
  return renderWithProviders(
    <ProductActions
      listing={{
        id: PUBLIC_LISTING_ID,
        title: 'iPhone 13, 128 GB',
        status: 'active',
        sellerId: SELLER_ID,
        ...listing,
      }}
      shareUrl={URL}
      shareText="iPhone 13, 128 GB for ₹35,000 on Bholtav"
    />,
    { fetch },
  );
}

function button(name: string): HTMLButtonElement {
  return screen.getByRole<HTMLButtonElement>('button', { name });
}

beforeEach(() => {
  window.history.replaceState(null, '', PATH);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Reflect.deleteProperty(navigator, 'share');
  Reflect.deleteProperty(navigator, 'clipboard');
});

describe('ProductActions', () => {
  it('shows the six buttons and sends signed-out buyers to sign-in and back', async () => {
    const api = signedOut();
    renderActions(api.fetch);
    for (const name of ['Make an offer', 'Buy now', 'Chat', 'Save', 'Share', 'Report']) {
      expect(button(name).disabled).toBe(false);
    }
    await waitFor(() => {
      expect(api.callsTo('POST', '/v1/auth/refresh')).toHaveLength(1);
    });
    fireEvent.click(button('Make an offer'));
    expect(router.push).toHaveBeenCalledWith(`/login?next=${encodeURIComponent(PATH)}`);
    fireEvent.click(button('Save'));
    expect(router.push).toHaveBeenCalledTimes(2);
  });

  it('reports the listing: a reason first, then it is sent and the buyer is thanked', async () => {
    const api = signedIn({
      'POST /v1/reports': () =>
        Response.json({ id: '0193b3a0-7c1e-7d2a-9f00-00000000d001' }, { status: 201 }),
    });
    const { auth } = renderActions(api.fetch);
    await waitFor(() => {
      expect(auth().status).toBe('signed-in');
    });
    fireEvent.click(button('Report'));
    const dialog = screen.getByRole('dialog', { name: 'Report this item' });
    // No reason yet: refused before calling the API.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send report' }));
    expect(within(dialog).getByRole('alert').textContent).toBe('Choose a reason.');
    expect(api.callsTo('POST', '/v1/reports')).toHaveLength(0);
    // User reasons are not offered for a listing.
    expect(within(dialog).queryByRole('radio', { name: 'Fake profile' })).toBeNull();

    fireEvent.click(within(dialog).getByRole('radio', { name: 'Scam or fraud' }));
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Details (optional)' }), {
      target: { value: '  Asked me to pay in advance  ' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send report' }));
    expect(await screen.findByRole('dialog', { name: 'Thanks for your report' })).toBeTruthy();
    expect(api.callsTo('POST', '/v1/reports')[0]?.body).toEqual({
      targetType: 'listing',
      listingId: PUBLIC_LISTING_ID,
      reason: 'scam',
      description: 'Asked me to pay in advance',
    });
  });

  it('shows an open report on the same listing as an info, not an error', async () => {
    const api = signedIn({
      'POST /v1/reports': () => apiError(409, 'report.already_reported'),
    });
    const { auth } = renderActions(api.fetch);
    await waitFor(() => {
      expect(auth().status).toBe('signed-in');
    });
    fireEvent.click(button('Report'));
    fireEvent.click(screen.getByRole('radio', { name: 'Already sold' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(
      await screen.findByText('You have already reported this. Our team is looking at it.'),
    ).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('opens the chat with the seller', async () => {
    const api = signedIn({
      'POST /v1/conversations': () =>
        Response.json(makeConversation({ id: CONVERSATION_ID }), { status: 201 }),
    });
    const { auth } = renderActions(api.fetch);
    await waitFor(() => {
      expect(auth().status).toBe('signed-in');
    });
    fireEvent.click(button('Chat'));
    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith(`/chats/${CONVERSATION_ID}`);
    });
    expect(api.callsTo('POST', '/v1/conversations')[0]?.body).toEqual({
      listingId: PUBLIC_LISTING_ID,
    });
  });

  it('explains why a chat cannot be started', async () => {
    const api = signedIn({
      'POST /v1/conversations': () => apiError(409, 'chat.listing_unavailable'),
    });
    const { auth } = renderActions(api.fetch);
    await waitFor(() => {
      expect(auth().status).toBe('signed-in');
    });
    fireEvent.click(button('Chat'));
    expect(await screen.findByText('This item is no longer available for chat.')).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    expect(button('Chat').disabled).toBe(false);
  });

  it("replaces the buyer buttons on the seller's own listing", async () => {
    renderActions(signedIn().fetch, { sellerId: makeUser().id });
    expect(await screen.findByText('This is your listing.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Manage in My listings' }).getAttribute('href')).toBe(
      '/my-listings',
    );
    expect(screen.queryByRole('button', { name: 'Make an offer' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Chat' })).toBeNull();
    expect(button('Share')).toBeTruthy();
  });

  it('disables Buy now while the listing is reserved', () => {
    renderActions(signedOut().fetch, { status: 'reserved' });
    expect(
      screen.getByText('Reserved for another buyer right now. You can still make an offer.'),
    ).toBeTruthy();
    expect(button('Buy now').disabled).toBe(true);
    expect(button('Make an offer').disabled).toBe(false);
  });

  it('disables Make offer, Buy now and Chat once sold', () => {
    renderActions(signedOut().fetch, { status: 'sold' });
    expect(screen.getByText('This item has been sold.')).toBeTruthy();
    expect(button('Make an offer').disabled).toBe(true);
    expect(button('Buy now').disabled).toBe(true);
    expect(button('Chat').disabled).toBe(true);
    expect(button('Save').disabled).toBe(false);
    expect(button('Share').disabled).toBe(false);
  });

  it('copies the link when the browser has no share sheet', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderActions(signedOut().fetch);
    fireEvent.click(button('Share'));
    expect(await screen.findByText('Link copied')).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(URL);
  });

  it('uses the native share sheet when there is one', async () => {
    const share = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    renderActions(signedOut().fetch);
    fireEvent.click(button('Share'));
    await waitFor(() => {
      expect(share).toHaveBeenCalledWith({
        title: 'iPhone 13, 128 GB',
        text: 'iPhone 13, 128 GB for ₹35,000 on Bholtav',
        url: URL,
      });
    });
    expect(screen.queryByText('Link copied')).toBeNull();
  });

  it('saves and removes the listing (optimistic) and shows the saved state', async () => {
    const api = signedIn({
      'GET /v1/me/favorites/status': () => Response.json({ savedIds: [] }),
      [`PUT /v1/me/favorites/${PUBLIC_LISTING_ID}`]: () => new Response(null, { status: 204 }),
      [`DELETE /v1/me/favorites/${PUBLIC_LISTING_ID}`]: () => new Response(null, { status: 204 }),
      'POST /v1/me/recently-viewed': () => new Response(null, { status: 204 }),
    });
    renderActions(api.fetch);
    await waitFor(() => {
      expect(api.callsTo('GET', '/v1/me/favorites/status')).toHaveLength(1);
    });
    fireEvent.click(button('Save'));
    expect(await screen.findByText('Saved to your favourites.')).toBeTruthy();
    expect(button('Saved').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(button('Saved'));
    expect(await screen.findByText('Removed from your favourites.')).toBeTruthy();
    expect(api.callsTo('PUT', `/v1/me/favorites/${PUBLIC_LISTING_ID}`)).toHaveLength(1);
    expect(api.callsTo('DELETE', `/v1/me/favorites/${PUBLIC_LISTING_ID}`)).toHaveLength(1);
  });

  it('rolls back and explains when saving is refused', async () => {
    const api = signedIn({
      'GET /v1/me/favorites/status': () => Response.json({ savedIds: [] }),
      [`PUT /v1/me/favorites/${PUBLIC_LISTING_ID}`]: () => apiError(409, 'favorite.limit_reached'),
    });
    renderActions(api.fetch);
    await waitFor(() => {
      expect(api.callsTo('GET', '/v1/me/favorites/status')).toHaveLength(1);
    });
    fireEvent.click(button('Save'));
    expect(
      await screen.findByText('You can save up to 500 items. Remove some to save more.'),
    ).toBeTruthy();
    expect(button('Save').getAttribute('aria-pressed')).toBe('false');
  });

  it('records the view once for signed-in buyers, never for the seller', async () => {
    const buyer = signedIn({
      'POST /v1/me/recently-viewed': () => new Response(null, { status: 204 }),
    });
    const { unmount } = renderActions(buyer.fetch);
    await waitFor(() => {
      expect(buyer.callsTo('POST', '/v1/me/recently-viewed')).toHaveLength(1);
    });
    expect(buyer.callsTo('POST', '/v1/me/recently-viewed')[0]?.body).toEqual({
      listingId: PUBLIC_LISTING_ID,
    });
    unmount();

    const seller = signedIn({
      'POST /v1/me/recently-viewed': () => new Response(null, { status: 204 }),
    });
    renderActions(seller.fetch, { sellerId: makeUser().id });
    expect(await screen.findByText('This is your listing.')).toBeTruthy();
    expect(seller.callsTo('POST', '/v1/me/recently-viewed')).toHaveLength(0);
    expect(seller.callsTo('GET', '/v1/me/favorites/status')).toHaveLength(0);
  });
});

describe('ProductActions offers (Step 15)', () => {
  const OFFER_STATE = `/v1/listings/${PUBLIC_LISTING_ID}/offer-state`;
  const NEGOTIATIONS = `/v1/listings/${PUBLIC_LISTING_ID}/negotiations`;

  function offerRoutes(state = makeOfferState(), routes: Parameters<typeof fakeApi>[0] = {}) {
    return signedIn({
      [`GET ${OFFER_STATE}`]: () => Response.json(state),
      'GET /v1/settings/marketplace': () => Response.json(makeSettings()),
      ...routes,
    });
  }

  it('makes an offer: a range checked live, sent with an Idempotency-Key, then the chat', async () => {
    const api = offerRoutes(makeOfferState(), {
      [`POST ${NEGOTIATIONS}`]: () =>
        Response.json(makeNegotiation({ conversationId: CONVERSATION_ID }), { status: 201 }),
    });
    const { auth } = renderActions(api.fetch);
    await waitFor(() => {
      expect(auth().status).toBe('signed-in');
    });
    fireEvent.click(button('Make an offer'));
    const dialog = await screen.findByRole('dialog', { name: 'Make an offer' });
    expect(within(dialog).getByText('At least ₹14,000 (40% of the price)')).toBeTruthy();
    expect(within(dialog).getByText('At most the asking price, ₹35,000')).toBeTruthy();
    const min = within(dialog).getByLabelText('Lowest price');
    const max = within(dialog).getByLabelText('Highest price');
    fireEvent.change(min, { target: { value: '13999' } });
    fireEvent.change(max, { target: { value: '30000' } });
    expect(within(dialog).getByText('Your lowest price is too low for this item.')).toBeTruthy();
    fireEvent.change(min, { target: { value: '31000' } });
    expect(within(dialog).getByText('Please enter a valid price range.')).toBeTruthy();
    fireEvent.change(min, { target: { value: '28000' } });
    fireEvent.change(within(dialog).getByLabelText('Message (optional)'), {
      target: { value: 'Call me on 98765 43210' },
    });
    expect(
      within(dialog).getByText(
        'For your safety, phone numbers and UPI IDs can be shared after a deal is accepted.',
      ),
    ).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Message (optional)'), {
      target: { value: 'Can pick up today' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send offer' }));
    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith(`/chats/${CONVERSATION_ID}`);
    });
    const call = api.callsTo('POST', NEGOTIATIONS)[0];
    expect(call?.body).toEqual({
      minPaise: 2_800_000,
      maxPaise: 3_000_000,
      message: 'Can pick up today',
    });
    expect(call?.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('keeps the form open with the translated error when the server refuses', async () => {
    const api = offerRoutes(makeOfferState(), {
      [`POST ${NEGOTIATIONS}`]: () => apiError(409, 'offer.listing_unavailable'),
    });
    const { auth } = renderActions(api.fetch);
    await waitFor(() => {
      expect(auth().status).toBe('signed-in');
    });
    fireEvent.click(button('Make an offer'));
    const dialog = await screen.findByRole('dialog', { name: 'Make an offer' });
    fireEvent.change(within(dialog).getByLabelText('Lowest price'), { target: { value: '20000' } });
    fireEvent.change(within(dialog).getByLabelText('Highest price'), {
      target: { value: '25000' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send offer' }));
    expect(await within(dialog).findByText('This item is no longer available.')).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('opens the chat of an open negotiation ("View offer")', async () => {
    const api = offerRoutes(
      makeOfferState({
        canStart: false,
        reason: 'offer.already_negotiating',
        openNegotiation: makeNegotiation({ conversationId: CONVERSATION_ID }),
      }),
    );
    renderActions(api.fetch);
    fireEvent.click(await screen.findByRole('button', { name: 'View offer' }));
    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith(`/chats/${CONVERSATION_ID}`);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('explains a cooldown with the time to try again', async () => {
    const api = offerRoutes(
      makeOfferState({
        canStart: false,
        reason: 'offer.cooldown',
        retryAt: '2099-12-22T16:00:00.000Z',
      }),
    );
    const { auth } = renderActions(api.fetch);
    await waitFor(() => {
      expect(auth().status).toBe('signed-in');
    });
    fireEvent.click(button('Make an offer'));
    expect(
      await screen.findByText(
        /You made an offer on this item recently\..*You can make a new offer after/,
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows the reserved buyer their reservation with "Complete purchase"', async () => {
    const api = offerRoutes(
      makeOfferState({
        canStart: false,
        reason: 'offer.not_allowed',
        reservedForYou: true,
        isReserved: true,
        reservationExpiresAt: '2099-12-23T10:00:00.000Z',
      }),
    );
    renderActions(api.fetch, { status: 'reserved' });
    expect(await screen.findByText(/Reserved for you until/)).toBeTruthy();
    expect(button('Make an offer').disabled).toBe(true);
    expect(button('Complete purchase').disabled).toBe(false);
  });

  it('tells other buyers they can still make a backup offer', async () => {
    const api = offerRoutes(makeOfferState({ isReserved: true }));
    renderActions(api.fetch, { status: 'reserved' });
    expect(await screen.findByText('Reserved – you can still make a backup offer.')).toBeTruthy();
    fireEvent.click(button('Make an offer'));
    const dialog = await screen.findByRole('dialog', { name: 'Make an offer' });
    expect(
      within(dialog).getByText('This item is reserved. Your offer will be a backup offer.'),
    ).toBeTruthy();
  });
});
