import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { ChatMessage, Client, Conversation, Media } from '@bholtav/api-client';
import type { NegotiationView } from '@bholtav/validation';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';
import type { PickedPhoto } from '@/lib/photo-picker';
import {
  conversation,
  fakeChatSocket,
  OTHER_ID,
  textMessage,
  VIEWER_ID,
} from '@/test-utils/chat-fixtures';
import { apiError, fakeApi, type FakeRoute, testSession } from '@/test-utils/fake-api';
import {
  chatOffer,
  COUNTER_OFFER_ID,
  counterOffer,
  FIRST_OFFER_ID,
  negotiation,
  NEGOTIATION_ID,
  offerMessage,
  offerView,
  RESERVATION_ID,
  SETTINGS,
} from '@/test-utils/offer-fixtures';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { profile } from '@/test-utils/saved-fixtures';
import { photoMedia } from '@/test-utils/sell-fixtures';
import { ChatScreen } from './chat-screen';

type PickFn = () => Promise<PickedPhoto | null>;
type UploadFn = (
  client: Client,
  photo: PickedPhoto,
  onProgress: (fraction: number) => void,
) => Promise<Media>;

/** The seller's view: Ravi (the buyer) offered ₹28,000 – ₹32,000 on the ₹35,000 phone. */
const SELLER_CHAT = conversation(1, { role: 'seller' });
const BUYER_CHAT = conversation(1, { role: 'buyer' });
const ID = SELLER_CHAT.id;
const LISTING_ID = SELLER_CHAT.listing.id;
const BASE = `/v1/conversations/${ID}`;
const NEGOTIATION = `/v1/negotiations/${NEGOTIATION_ID}`;

function sellerOpen(overrides: Partial<NegotiationView> = {}): NegotiationView {
  return negotiation(ID, LISTING_ID, {
    allowedActions: ['accept', 'counter', 'decline'],
    ...overrides,
  });
}

function history(card: ChatMessage): ChatMessage[] {
  return [card, textMessage(1, { conversationId: ID, text: 'Hi, is it available?' })];
}

async function renderOfferChat(options: {
  chat: Conversation;
  messages: ChatMessage[];
  negotiation: NegotiationView;
  routes?: Record<string, FakeRoute>;
}) {
  const keys: Record<string, (string | null)[]> = {};
  const record = (route: string, request: Request) => {
    (keys[route] ??= []).push(request.headers.get('idempotency-key'));
  };
  const api = fakeApi({
    'GET /v1/me/profile': () => Response.json(profile),
    'GET /v1/conversations/unread-count': () => Response.json({ unreadCount: 0 }),
    'GET /v1/settings/marketplace': () => Response.json(SETTINGS),
    [`GET ${BASE}`]: () => Response.json(options.chat),
    [`GET ${BASE}/messages`]: () => Response.json({ items: options.messages, nextCursor: null }),
    [`POST ${BASE}/read`]: () => new Response(null, { status: 204 }),
    [`GET ${NEGOTIATION}`]: () => Response.json(options.negotiation),
    ...Object.fromEntries(
      Object.entries(options.routes ?? {}).map(([route, handler]): [string, FakeRoute] => [
        route,
        (body, request) => {
          record(route, request);
          return handler(body, request);
        },
      ]),
    ),
  });
  const socket = fakeChatSocket();
  const services = createTestServices({ fetch: api.fetch, chatSocket: socket.factory });
  await services.manager.setSession(testSession());
  let keyCount = 0;
  await renderApp(
    <ChatScreen
      conversationId={ID}
      focused
      onBack={jest.fn<() => void>()}
      onOpenListing={jest.fn<(listing: { id: string; title: string }) => void>()}
      onOpenOrder={jest.fn<(orderId: string) => void>()}
      newKey={() => {
        keyCount += 1;
        return `key-${String(keyCount)}`;
      }}
      pickPhoto={jest.fn<PickFn>(() => Promise.resolve(null))}
      uploadPhoto={jest.fn<UploadFn>(() =>
        Promise.resolve(photoMedia(1, { purpose: 'chat_image' })),
      )}
    />,
    { services },
  );
  return { api, socket, keys };
}

function card(offerId: string = FIRST_OFFER_ID) {
  return within(screen.getByTestId(`offer-card-${offerId}`));
}

/** Presses the confirming (last) button of the last Alert. */
async function confirmAlert(alert: jest.SpiedFunction<typeof Alert.alert>) {
  const buttons: AlertButton[] = alert.mock.calls.at(-1)?.[2] ?? [];
  await act(() => {
    buttons.at(-1)?.onPress?.();
  });
}

describe('ChatScreen offers', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shows the seller exactly the allowed actions on the buyer’s range', async () => {
    const offer = chatOffer({ round: 1, allowedActions: ['accept', 'counter', 'decline'] });
    await renderOfferChat({
      chat: SELLER_CHAT,
      messages: history(offerMessage(5, ID, offer, OTHER_ID)),
      negotiation: sellerOpen(),
    });
    expect(await screen.findByText('Offer: ₹28,000 – ₹32,000')).toBeTruthy();
    expect(card().getByText('Round 1 of 3')).toBeTruthy();
    expect(card().getByText('Waiting for a reply')).toBeTruthy();
    expect(card().getByText(/Expires in/)).toBeTruthy();
    for (const name of ['Accept', 'Counter', 'Decline']) {
      expect(card().getByRole('button', { name })).toBeEnabled();
    }
    expect(card().queryByRole('button', { name: 'Withdraw' })).toBeNull();
    expect(card().queryByTestId('offer-backup-badge')).toBeNull();
  });

  it('shows the buyer only Withdraw on their own pending range', async () => {
    const offer = chatOffer({ allowedActions: ['withdraw'] });
    await renderOfferChat({
      chat: BUYER_CHAT,
      messages: history(offerMessage(5, ID, offer, VIEWER_ID)),
      negotiation: negotiation(ID, LISTING_ID, { role: 'buyer', allowedActions: ['withdraw'] }),
    });
    await screen.findByText('Offer: ₹28,000 – ₹32,000');
    expect(card().getByRole('button', { name: 'Withdraw' })).toBeTruthy();
    expect(card().queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(card().queryByRole('button', { name: 'Decline' })).toBeNull();
  });

  it('lets the seller accept a price inside the range and shows the reservation', async () => {
    const accepted = sellerOpen({
      status: 'accepted',
      expiresAt: null,
      agreedPricePaise: 3_000_000,
      closedAt: '2026-12-20T10:00:00.000Z',
      offers: [offerView({ status: 'accepted', acceptedPricePaise: 3_000_000 })],
      allowedActions: [],
      reservation: {
        id: RESERVATION_ID,
        status: 'active',
        expiresAt: '2099-01-01T00:00:00.000Z',
        endedAt: null,
      },
    });
    const { api, keys } = await renderOfferChat({
      chat: SELLER_CHAT,
      messages: history(
        offerMessage(
          5,
          ID,
          chatOffer({ allowedActions: ['accept', 'counter', 'decline'] }),
          OTHER_ID,
        ),
      ),
      negotiation: sellerOpen(),
      routes: { [`POST ${NEGOTIATION}/accept`]: () => Response.json(accepted) },
    });
    await screen.findByText('Offer: ₹28,000 – ₹32,000');
    await fireEvent.press(card().getByRole('button', { name: 'Accept' }));

    const sheet = within(screen.getByTestId('offer-accept-sheet'));
    // Starts at the buyer's maximum.
    expect(sheet.getByLabelText('Price you accept').props.value).toBe('32000');
    expect(sheet.getByText(/reserved for the buyer for 24 hours/)).toBeTruthy();
    await fireEvent.changeText(sheet.getByLabelText('Price you accept'), '27000');
    expect(sheet.getByText("Choose a price inside the buyer's range.")).toBeTruthy();
    await fireEvent.changeText(sheet.getByLabelText('Price you accept'), '30000');
    await fireEvent.press(sheet.getByRole('button', { name: 'Accept at ₹30,000' }));

    await waitFor(() => {
      expect(card().getByText('Accepted at ₹30,000')).toBeTruthy();
    });
    expect(api.calls(`POST ${NEGOTIATION}/accept`)[0]?.body).toEqual({ pricePaise: 3_000_000 });
    expect(keys[`POST ${NEGOTIATION}/accept`]).toEqual(['key-1']);
    expect(card().queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(screen.queryByTestId('offer-accept-sheet')).toBeNull();
    expect(screen.getByText(/Reserved for the buyer until/)).toBeTruthy();
  });

  it('checks the seller’s counter: above the buyer maximum, at most the asking price', async () => {
    const countered = sellerOpen({
      status: 'awaiting_buyer',
      offers: [
        offerView({ status: 'countered' }),
        offerView({
          id: COUNTER_OFFER_ID,
          kind: 'seller_counter',
          minPaise: null,
          maxPaise: null,
          pricePaise: 3_300_000,
        }),
      ],
      allowedActions: [],
    });
    const { api } = await renderOfferChat({
      chat: SELLER_CHAT,
      messages: history(
        offerMessage(
          5,
          ID,
          chatOffer({ allowedActions: ['accept', 'counter', 'decline'] }),
          OTHER_ID,
        ),
      ),
      negotiation: sellerOpen(),
      routes: { [`POST ${NEGOTIATION}/counter`]: () => Response.json(countered) },
    });
    await screen.findByText('Offer: ₹28,000 – ₹32,000');
    await fireEvent.press(card().getByRole('button', { name: 'Counter' }));
    const sheet = within(screen.getByTestId('offer-counter-sheet'));
    expect(sheet.getByText('More than ₹32,000 and at most ₹35,000')).toBeTruthy();
    await fireEvent.changeText(sheet.getByLabelText('Your price'), '32000');
    expect(
      sheet.getByText(
        "Your counter must be more than the buyer's highest price and at most your asking price.",
      ),
    ).toBeTruthy();
    await fireEvent.changeText(sheet.getByLabelText('Your price'), '33000');
    await fireEvent.press(sheet.getByRole('button', { name: 'Send counter' }));
    await waitFor(() => {
      expect(card().getByText('Countered')).toBeTruthy();
    });
    expect(api.calls(`POST ${NEGOTIATION}/counter`)[0]?.body).toEqual({ pricePaise: 3_300_000 });
  });

  it('lets the buyer answer a counter: accept, counter back with a range, or withdraw', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    const counter = counterOffer({ allowedActions: ['accept', 'counter', 'withdraw'] });
    const withdrawn = negotiation(ID, LISTING_ID, {
      role: 'buyer',
      status: 'withdrawn',
      expiresAt: null,
      closedAt: '2026-12-20T10:00:00.000Z',
      offers: [
        offerView({ status: 'countered' }),
        offerView({
          id: COUNTER_OFFER_ID,
          kind: 'seller_counter',
          minPaise: null,
          maxPaise: null,
          pricePaise: 3_300_000,
          status: 'withdrawn',
        }),
      ],
    });
    const { api, keys } = await renderOfferChat({
      chat: BUYER_CHAT,
      messages: history(offerMessage(6, ID, counter, OTHER_ID)),
      negotiation: negotiation(ID, LISTING_ID, {
        role: 'buyer',
        status: 'awaiting_buyer',
        allowedActions: ['accept', 'counter', 'withdraw'],
      }),
      routes: { [`POST ${NEGOTIATION}/withdraw`]: () => Response.json(withdrawn) },
    });
    await screen.findByText('Counter offer: ₹33,000');
    const actions = card(COUNTER_OFFER_ID);
    expect(actions.getByRole('button', { name: 'Accept' })).toBeTruthy();
    expect(actions.queryByRole('button', { name: 'Decline' })).toBeNull();

    // Counter back: a new range with the same rules.
    await fireEvent.press(actions.getByRole('button', { name: 'Counter back' }));
    const sheet = within(screen.getByTestId('offer-range-sheet'));
    expect(sheet.getByText('Counter with a new range')).toBeTruthy();
    await fireEvent.changeText(sheet.getByLabelText('Highest price'), '36000');
    expect(
      sheet.getByText('Your highest price cannot be more than the asking price.'),
    ).toBeTruthy();
    await fireEvent.press(sheet.getByRole('button', { name: 'Cancel' }));

    // Accept asks first and says how long the item is reserved.
    await fireEvent.press(actions.getByRole('button', { name: 'Accept' }));
    expect(alert.mock.calls.at(-1)?.[1]).toBe(
      'Accept ₹33,000? The item will be reserved for you for 24 hours.',
    );

    await fireEvent.press(actions.getByRole('button', { name: 'Withdraw' }));
    expect(alert.mock.calls.at(-1)?.[0]).toBe('Withdraw your offer?');
    await confirmAlert(alert);
    await waitFor(() => {
      expect(card(COUNTER_OFFER_ID).getByText('Withdrawn')).toBeTruthy();
    });
    expect(keys[`POST ${NEGOTIATION}/withdraw`]).toEqual(['key-1']);
    expect(api.calls(`POST ${NEGOTIATION}/accept`)).toHaveLength(0);
  });

  it('updates the card from offer:updated', async () => {
    const { socket } = await renderOfferChat({
      chat: SELLER_CHAT,
      messages: history(
        offerMessage(
          5,
          ID,
          chatOffer({ allowedActions: ['accept', 'counter', 'decline'] }),
          OTHER_ID,
        ),
      ),
      negotiation: sellerOpen(),
    });
    await screen.findByText('Offer: ₹28,000 – ₹32,000');
    await act(() => {
      socket.open();
    });
    await act(() => {
      socket.offerUpdated({
        conversationId: ID,
        negotiation: sellerOpen({
          status: 'withdrawn',
          expiresAt: null,
          closedAt: '2026-12-20T10:00:00.000Z',
          offers: [offerView({ status: 'withdrawn' })],
          allowedActions: [],
        }),
      });
    });
    expect(card().getByText('Withdrawn')).toBeTruthy();
    expect(card().queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(card().queryByText(/Expires in/)).toBeNull();
  });

  it('tells only the seller that an offer was declined automatically', async () => {
    const declined = chatOffer({
      status: 'declined',
      negotiationStatus: 'declined',
      expiresAt: null,
    });
    await renderOfferChat({
      chat: SELLER_CHAT,
      messages: history(
        offerMessage(5, ID, { ...declined, declinedAutomatically: true }, OTHER_ID),
      ),
      negotiation: sellerOpen({ status: 'declined', expiresAt: null, declinedAutomatically: true }),
    });
    expect(
      await screen.findByText('Declined automatically: below your minimum price.'),
    ).toBeTruthy();
  });

  it('shows the buyer a plain "Declined" for an automatic decline', async () => {
    const declined = chatOffer({
      status: 'declined',
      negotiationStatus: 'declined',
      expiresAt: null,
    });
    await renderOfferChat({
      chat: BUYER_CHAT,
      messages: history(offerMessage(5, ID, declined, VIEWER_ID)),
      negotiation: negotiation(ID, LISTING_ID, {
        role: 'buyer',
        status: 'declined',
        closedReason: 'declined',
        expiresAt: null,
      }),
    });
    expect(await screen.findByText('Declined')).toBeTruthy();
    expect(screen.queryByText(/automatically/)).toBeNull();
    expect(screen.queryByText(/minimum/)).toBeNull();
  });

  it('shows the translated refusal when the offer changed meanwhile', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    await renderOfferChat({
      chat: SELLER_CHAT,
      messages: history(
        offerMessage(
          5,
          ID,
          chatOffer({ allowedActions: ['accept', 'counter', 'decline'] }),
          OTHER_ID,
        ),
      ),
      negotiation: sellerOpen(),
      routes: { [`POST ${NEGOTIATION}/decline`]: () => apiError(409, 'offer.expired') },
    });
    await screen.findByText('Offer: ₹28,000 – ₹32,000');
    await fireEvent.press(card().getByRole('button', { name: 'Decline' }));
    expect(alert.mock.calls.at(-1)?.[0]).toBe('Decline this offer?');
    await confirmAlert(alert);
    expect(await screen.findByText('This offer has expired.')).toBeTruthy();
  });

  it('refuses accepting a backup offer while reserved, with the reason', async () => {
    const backup = chatOffer({ isBackup: true, allowedActions: ['accept', 'counter', 'decline'] });
    await renderOfferChat({
      chat: SELLER_CHAT,
      messages: history(offerMessage(5, ID, backup, OTHER_ID)),
      negotiation: sellerOpen({ isBackup: true }),
      routes: { [`POST ${NEGOTIATION}/accept`]: () => apiError(409, 'offer.listing_reserved') },
    });
    await screen.findByText('Offer: ₹28,000 – ₹32,000');
    expect(card().getByText('Backup offer')).toBeTruthy();
    await fireEvent.press(card().getByRole('button', { name: 'Accept' }));
    const sheet = within(screen.getByTestId('offer-accept-sheet'));
    await fireEvent.press(sheet.getByRole('button', { name: 'Accept at ₹32,000' }));
    expect(
      await sheet.findByText(
        'This item is reserved for another buyer. An offer can be accepted when the reservation ends.',
      ),
    ).toBeTruthy();
  });

  it('shows the reserved buyer the reservation and lets them cancel it', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    const accepted = chatOffer({
      status: 'accepted',
      acceptedPricePaise: 3_200_000,
      negotiationStatus: 'accepted',
      expiresAt: null,
    });
    const { api, keys } = await renderOfferChat({
      chat: { ...BUYER_CHAT, dealAccepted: true },
      messages: history(offerMessage(5, ID, accepted, VIEWER_ID)),
      negotiation: negotiation(ID, LISTING_ID, {
        role: 'buyer',
        status: 'accepted',
        expiresAt: null,
        agreedPricePaise: 3_200_000,
        reservation: {
          id: RESERVATION_ID,
          status: 'active',
          expiresAt: '2099-01-01T00:00:00.000Z',
          endedAt: null,
        },
      }),
      routes: {
        [`POST /v1/reservations/${RESERVATION_ID}/cancel`]: () =>
          new Response(null, { status: 204 }),
      },
    });
    const banner = within(await screen.findByTestId('reserved-banner'));
    expect(banner.getByText(/Reserved for you until/)).toBeTruthy();
    expect(banner.getByText(/left$/)).toBeTruthy();
    expect(banner.getByRole('button', { name: 'Complete purchase' })).toBeTruthy();
    await fireEvent.press(banner.getByRole('button', { name: 'Cancel reservation' }));
    expect(alert.mock.calls.at(-1)?.[0]).toBe('Cancel the reservation?');
    await confirmAlert(alert);
    await waitFor(() => {
      expect(api.calls(`POST /v1/reservations/${RESERVATION_ID}/cancel`)).toHaveLength(1);
    });
    expect(api.calls(`POST /v1/reservations/${RESERVATION_ID}/cancel`)[0]?.body).toEqual({});
    expect(keys[`POST /v1/reservations/${RESERVATION_ID}/cancel`]).toEqual(['key-1']);
  });

  it('tells a backup buyer the item is reserved for someone else', async () => {
    await renderOfferChat({
      chat: BUYER_CHAT,
      messages: history(
        offerMessage(5, ID, chatOffer({ isBackup: true, allowedActions: ['withdraw'] }), VIEWER_ID),
      ),
      negotiation: negotiation(ID, LISTING_ID, {
        role: 'buyer',
        isBackup: true,
        allowedActions: ['withdraw'],
      }),
    });
    expect(await screen.findByText('Reserved – you can still make a backup offer.')).toBeTruthy();
  });

  it('shows the new offer notices', async () => {
    await renderOfferChat({
      chat: BUYER_CHAT,
      messages: [
        {
          ...textMessage(7, { conversationId: ID }),
          senderId: null,
          type: 'system',
          text: null,
          system: { code: 'offer.listing_available', params: {} },
        },
        offerMessage(
          5,
          ID,
          chatOffer({ negotiationStatus: 'expired', status: 'expired', expiresAt: null }),
          VIEWER_ID,
        ),
      ],
      negotiation: negotiation(ID, LISTING_ID, {
        role: 'buyer',
        status: 'expired',
        expiresAt: null,
      }),
    });
    expect(
      await screen.findByText('The item is available again. The seller can now accept your offer.'),
    ).toBeTruthy();
    expect(card().getByText('Expired')).toBeTruthy();
  });
});
