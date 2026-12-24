// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CONVERSATION_ID,
  fakeRealtime,
  makeChatMessage,
  makeConversation,
  ME,
  OTHER,
} from '@/test-utils/chat';
import { apiError, fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import { installFakeXhr } from '@/test-utils/fake-xhr';
import { makePhoto } from '@/test-utils/listings';
import {
  COUNTER_ID,
  makeNegotiation,
  makeOfferMessage,
  makeOfferView,
  makeSettings,
  NEGOTIATION_ID,
  RESERVATION_ID,
} from '@/test-utils/offers';
import { renderWithProviders } from '@/test-utils/render';
import { ChatScreen } from './ChatScreen';

// The reservation banner's "Complete purchase" (Step 17) uses the router.
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => window.location.pathname,
}));

const BASE = `/v1/conversations/${CONVERSATION_ID}`;

const theirs = makeChatMessage({
  text: 'Is it still available?',
  createdAt: '2026-12-22T10:00:00.000Z',
});
const mine = makeChatMessage({
  senderId: ME,
  text: 'Yes, it is.',
  createdAt: '2026-12-22T10:01:00.000Z',
});

type Routes = Parameters<typeof fakeApi>[0];

function chatApi(routes: Routes = {}, conversation = makeConversation()) {
  return fakeApi({
    'POST /v1/auth/refresh': () => Response.json(makeSession()),
    'GET /v1/me/profile': () => Response.json(makeProfile()),
    [`GET ${BASE}`]: () => Response.json(conversation),
    // Newest first, as the API sends them.
    [`GET ${BASE}/messages`]: () => Response.json({ items: [mine, theirs], nextCursor: null }),
    [`POST ${BASE}/read`]: () => new Response(null, { status: 204 }),
    ...routes,
  });
}

function renderChat(api: ReturnType<typeof fakeApi>, realtime = fakeRealtime()) {
  const result = renderWithProviders(<ChatScreen conversationId={CONVERSATION_ID} />, {
    fetch: api.fetch,
    realtime: realtime.factory,
  });
  return { ...result, realtime };
}

async function ready(realtime: ReturnType<typeof fakeRealtime>) {
  await screen.findByText('Is it still available?');
  await waitFor(() => {
    expect(realtime.sockets.length).toBeGreaterThan(0);
    expect(realtime.current().tokens.length).toBeGreaterThan(0);
  });
}

function composer(): HTMLTextAreaElement {
  return screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' });
}

function type(text: string) {
  fireEvent.change(composer(), { target: { value: text } });
}

function sendButton() {
  return screen.getByRole<HTMLButtonElement>('button', { name: 'Send' });
}

function sentMessage(id: string, text: string, createdAt = '2026-12-22T10:05:00.000Z') {
  return makeChatMessage({ id, senderId: ME, text, createdAt });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('ChatScreen', () => {
  it('shows the other member, the item, the safety tip and the messages', async () => {
    const { realtime } = renderChat(chatApi());
    await ready(realtime);
    expect(screen.getByRole('heading', { name: 'Ravi' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'iPhone 13, 128 GB' }).getAttribute('href')).toMatch(
      /^\/item\/iphone-13-128-gb-/,
    );
    expect(screen.getByText(/Stay safe/)).toBeTruthy();
    const log = screen.getByRole('log', { name: 'Messages' });
    const items = within(log).getAllByRole('listitem');
    // Day separator, then the messages oldest first.
    expect(items.map((item) => item.textContent)).toEqual([
      expect.any(String),
      expect.stringContaining('Is it still available?'),
      expect.stringContaining('Yes, it is.'),
    ]);
    expect(within(log).getByText('Sent')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load older messages' })).toBeNull();
  });

  it('loads older messages', async () => {
    const older = makeChatMessage({ text: 'Hello!', createdAt: '2026-12-21T09:00:00.000Z' });
    const api = chatApi({
      [`GET ${BASE}/messages`]: (request) =>
        new URL(request.url).searchParams.get('cursor') === 'c1'
          ? Response.json({ items: [older], nextCursor: null })
          : Response.json({ items: [mine, theirs], nextCursor: 'c1' }),
    });
    const { realtime } = renderChat(api);
    await ready(realtime);
    expect(screen.queryByText(/Stay safe/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Load older messages' }));
    expect(await screen.findByText('Hello!')).toBeTruthy();
    // A day separator for each of the two days.
    expect(within(screen.getByRole('log')).getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getByText(/Stay safe/)).toBeTruthy();
  });

  it('sends a text at once as a pending bubble with an Idempotency-Key', async () => {
    let answer: (response: Response) => void = () => undefined;
    const api = chatApi({
      [`POST ${BASE}/messages`]: () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    });
    const { realtime } = renderChat(api);
    await ready(realtime);
    type('  Can you do ₹30,000?  ');
    fireEvent.click(sendButton());
    expect(composer().value).toBe('');
    expect(screen.getByText('Can you do ₹30,000?')).toBeTruthy();
    expect(screen.getByText('Sending…')).toBeTruthy();

    await waitFor(() => {
      expect(api.callsTo('POST', `${BASE}/messages`)).toHaveLength(1);
    });
    const call = api.callsTo('POST', `${BASE}/messages`)[0];
    expect(call?.body).toEqual({ type: 'text', text: 'Can you do ₹30,000?' });
    expect(call?.headers.get('idempotency-key')).toMatch(/^[0-9a-f-]{36}$/);

    const saved = sentMessage('0193b3a0-7c1e-7d2a-9f00-0000000aa001', 'Can you do ₹30,000?');
    act(() => {
      answer(Response.json(saved, { status: 201 }));
    });
    await waitFor(() => {
      expect(screen.queryByText('Sending…')).toBeNull();
    });
    expect(screen.getAllByText('Can you do ₹30,000?')).toHaveLength(1);
    // The same message arriving over the socket is not shown twice.
    realtime.message({ conversationId: CONVERSATION_ID, message: saved });
    expect(screen.getAllByText('Can you do ₹30,000?')).toHaveLength(1);
  });

  it('refuses phone numbers and UPI IDs before a deal without calling the API', async () => {
    const api = chatApi();
    const { realtime } = renderChat(api);
    await ready(realtime);
    type('call me on 98765 43210');
    fireEvent.click(sendButton());
    expect(
      screen.getByText(
        'For your safety, phone numbers and UPI IDs can be shared after a deal is accepted.',
      ),
    ).toBeTruthy();
    expect(composer().value).toBe('call me on 98765 43210');
    expect(composer().getAttribute('aria-invalid')).toBe('true');
    type('pay to ravi@okicici');
    fireEvent.keyDown(composer(), { key: 'Enter' });
    expect(screen.getByRole('alert').textContent).toMatch(/For your safety/);
    expect(api.callsTo('POST', `${BASE}/messages`)).toHaveLength(0);
  });

  it('allows contact details once a deal is accepted', async () => {
    const saved = sentMessage('0193b3a0-7c1e-7d2a-9f00-0000000aa002', 'call me on 98765 43210');
    const api = chatApi(
      { [`POST ${BASE}/messages`]: () => Response.json(saved, { status: 201 }) },
      makeConversation({ dealAccepted: true }),
    );
    const { realtime } = renderChat(api);
    await ready(realtime);
    type('call me on 98765 43210');
    fireEvent.click(sendButton());
    await waitFor(() => {
      expect(api.callsTo('POST', `${BASE}/messages`)).toHaveLength(1);
    });
  });

  it('puts a text the server refused for contact details back into the composer', async () => {
    const api = chatApi({
      [`POST ${BASE}/messages`]: () => apiError(400, 'chat.contact_details_blocked'),
    });
    const { realtime } = renderChat(api);
    await ready(realtime);
    type('reach me on my handle');
    fireEvent.click(sendButton());
    expect(
      await screen.findByText(
        'For your safety, phone numbers and UPI IDs can be shared after a deal is accepted.',
      ),
    ).toBeTruthy();
    expect(composer().value).toBe('reach me on my handle');
    expect(screen.queryByText('Not sent.')).toBeNull();
  });

  it('retries a failed message with the same Idempotency-Key', async () => {
    let fail = true;
    const saved = sentMessage('0193b3a0-7c1e-7d2a-9f00-0000000aa003', 'Still there?');
    const api = chatApi({
      [`POST ${BASE}/messages`]: () =>
        fail ? apiError(503, 'common.error.unexpected') : Response.json(saved, { status: 201 }),
    });
    const { realtime } = renderChat(api);
    await ready(realtime);
    type('Still there?');
    fireEvent.click(sendButton());
    expect(await screen.findByText(/Not sent\./)).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(screen.queryByText(/Not sent\./)).toBeNull();
    });
    const calls = api.callsTo('POST', `${BASE}/messages`);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.headers.get('idempotency-key')).toBe(calls[0]?.headers.get('idempotency-key'));
  });

  it('shows live messages and read receipts', async () => {
    const { realtime } = renderChat(chatApi());
    await ready(realtime);
    realtime.message({
      conversationId: CONVERSATION_ID,
      message: makeChatMessage({ text: 'Can I see it today?', createdAt: '2026-12-22T10:02:00Z' }),
    });
    expect(screen.getByText('Can I see it today?')).toBeTruthy();
    // Messages of other chats are not shown here.
    realtime.message({
      conversationId: '0193b3a0-7c1e-7d2a-9f00-00000000c0ff',
      message: makeChatMessage({
        conversationId: '0193b3a0-7c1e-7d2a-9f00-00000000c0ff',
        text: 'Other chat',
      }),
    });
    expect(screen.queryByText('Other chat')).toBeNull();

    const log = screen.getByRole('log');
    expect(within(log).getByText('Sent')).toBeTruthy();
    realtime.read({ conversationId: CONVERSATION_ID, readerId: OTHER, readAt: mine.createdAt });
    expect(within(log).getByText('Read')).toBeTruthy();
    expect(within(log).queryByText('Sent')).toBeNull();
  });

  it('shows the typing indicator for 5 seconds after the last event', async () => {
    const { realtime } = renderChat(chatApi());
    await ready(realtime);
    vi.useFakeTimers();
    realtime.typing({ conversationId: CONVERSATION_ID, userId: OTHER, isTyping: true });
    expect(screen.getByText('Ravi is typing…')).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    realtime.typing({ conversationId: CONVERSATION_ID, userId: OTHER, isTyping: true });
    act(() => {
      vi.advanceTimersByTime(4999);
    });
    expect(screen.getByText('Ravi is typing…')).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText('Ravi is typing…')).toBeNull();

    realtime.typing({ conversationId: CONVERSATION_ID, userId: OTHER, isTyping: true });
    realtime.typing({ conversationId: CONVERSATION_ID, userId: OTHER, isTyping: false });
    expect(screen.queryByText('Ravi is typing…')).toBeNull();
  });

  it('tells the other member while typing, at most every 3 seconds, and when stopping', async () => {
    const { realtime } = renderChat(chatApi());
    await ready(realtime);
    vi.useFakeTimers();
    type('H');
    type('He');
    type('Hel');
    const socket = realtime.current();
    expect(socket.typing).toEqual([{ conversationId: CONVERSATION_ID, isTyping: true }]);
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    type('Hell');
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    type('Hello');
    expect(socket.typing.filter((event) => event.isTyping)).toHaveLength(2);
    fireEvent.blur(composer());
    expect(socket.typing.at(-1)).toEqual({ conversationId: CONVERSATION_ID, isTyping: false });
  });

  it('marks the newest message read while the page has focus', async () => {
    const api = chatApi({}, makeConversation({ unreadCount: 1 }));
    const announced = vi.fn();
    window.addEventListener('bholtav:chats-changed', announced);
    const { realtime } = renderChat(api);
    await ready(realtime);
    act(() => {
      composer().focus();
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => {
      expect(api.callsTo('POST', `${BASE}/read`)).toHaveLength(1);
    });
    expect(api.callsTo('POST', `${BASE}/read`)[0]?.body).toEqual({ lastReadMessageId: theirs.id });
    await waitFor(() => {
      expect(announced).toHaveBeenCalled();
    });

    const next = makeChatMessage({ text: 'Hello?', createdAt: '2026-12-22T10:03:00Z' });
    realtime.message({ conversationId: CONVERSATION_ID, message: next });
    await waitFor(() => {
      expect(api.callsTo('POST', `${BASE}/read`)).toHaveLength(2);
    });
    expect(api.callsTo('POST', `${BASE}/read`)[1]?.body).toEqual({ lastReadMessageId: next.id });
    window.removeEventListener('bholtav:chats-changed', announced);
  });

  it('fetches missed messages after reconnecting', async () => {
    const missed = makeChatMessage({ text: 'Are you there?', createdAt: '2026-12-22T10:04:00Z' });
    const api = chatApi({
      [`GET ${BASE}/messages`]: (request) =>
        new URL(request.url).searchParams.get('after') === null
          ? Response.json({ items: [mine, theirs], nextCursor: null })
          : Response.json({ items: [missed], nextCursor: null }),
    });
    const { realtime } = renderChat(api);
    await ready(realtime);
    realtime.disconnect();
    expect(screen.getByText('Reconnecting…')).toBeTruthy();
    realtime.reconnect();
    expect(await screen.findByText('Are you there?')).toBeTruthy();
    const resync = api
      .callsTo('GET', `${BASE}/messages`)
      .find((call) => call.url.searchParams.get('after') !== null);
    expect(resync?.url.searchParams.get('after')).toBe(mine.createdAt);
    expect(screen.queryByText('Reconnecting…')).toBeNull();
  });

  it('uploads and sends a photo', async () => {
    const photo = makePhoto({ purpose: 'chat_image', status: 'processing', image: null });
    const image = {
      url: 'https://storage.test/private/chat-images/medium.webp?X-Amz-Signature=abc',
      width: 800,
      height: 600,
      thumbUrl: 'https://storage.test/private/chat-images/thumb.webp?X-Amz-Signature=abc',
    };
    const saved = makeChatMessage({
      senderId: ME,
      type: 'image',
      text: null,
      image,
      createdAt: '2026-12-22T10:06:00Z',
    });
    const api = chatApi({
      'POST /v1/media/uploads': () =>
        Response.json(
          {
            media: photo,
            upload: {
              method: 'POST',
              url: 'https://storage.test/bholtav-media',
              fields: { key: `uploads/${photo.id}` },
              expiresAt: '2026-12-22T10:10:00.000Z',
            },
          },
          { status: 201 },
        ),
      [`POST /v1/media/${photo.id}/complete`]: () =>
        Response.json({ ...makePhoto({ id: photo.id, purpose: 'chat_image' }) }),
      [`POST ${BASE}/messages`]: () => Response.json(saved, { status: 201 }),
    });
    installFakeXhr(204);
    // jsdom has no object URLs (the local preview of the photo being sent).
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:chat-photo');
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
    const { realtime } = renderChat(api);
    await ready(realtime);
    fireEvent.change(screen.getByLabelText('Choose a photo to send'), {
      target: { files: [new File(['x'], 'bike.jpg', { type: 'image/jpeg' })] },
    });
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const link = await screen.findByRole('link', { name: 'Open photo' });
    expect(link.getAttribute('href')).toBe(image.url);
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(api.callsTo('POST', '/v1/media/uploads')[0]?.body).toMatchObject({
      purpose: 'chat_image',
      contentType: 'image/jpeg',
    });
    expect(api.callsTo('POST', `${BASE}/messages`)[0]?.body).toEqual({
      type: 'image',
      mediaId: photo.id,
    });
    await waitFor(() => {
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:chat-photo');
    });
  });

  it('refuses files that are not photos', async () => {
    const api = chatApi();
    const { realtime } = renderChat(api);
    await ready(realtime);
    fireEvent.change(screen.getByLabelText('Choose a photo to send'), {
      target: { files: [new File(['x'], 'notes.pdf', { type: 'application/pdf' })] },
    });
    expect(screen.getByText('This file type is not supported.')).toBeTruthy();
    expect(api.callsTo('POST', '/v1/media/uploads')).toHaveLength(0);
  });

  it('shows system notices and offer cards', async () => {
    const api = chatApi({
      [`GET ${BASE}/messages`]: () =>
        Response.json({
          items: [
            makeChatMessage({
              senderId: null,
              type: 'system',
              text: null,
              system: { code: 'listing.sold', params: {} },
              createdAt: '2026-12-22T10:03:00Z',
            }),
            makeOfferMessage({}, { createdAt: '2026-12-22T10:02:00Z' }),
            theirs,
          ],
          nextCursor: null,
        }),
    });
    const { realtime } = renderChat(api);
    await ready(realtime);
    expect(screen.getByText('This item has been sold.')).toBeTruthy();
    expect(screen.getByText('Offer: ₹30,000 – ₹32,000')).toBeTruthy();
    expect(screen.getByText('Waiting for a reply')).toBeTruthy();
    expect(screen.getByText('Round 1 of 3')).toBeTruthy();
  });

  it('says when the chat does not exist', async () => {
    const api = chatApi({ [`GET ${BASE}`]: () => apiError(404, 'chat.conversation_not_found') });
    renderChat(api);
    expect(await screen.findByText('This chat is not available.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Chats' }).getAttribute('href')).toBe('/chats');
  });
});

describe('ChatScreen offers (Step 15)', () => {
  const NEGOTIATION = `/v1/negotiations/${NEGOTIATION_ID}`;
  const sellerConversation = makeConversation({ role: 'seller' });
  const buyerRange = makeOfferMessage(
    { allowedActions: ['accept', 'counter', 'decline'] },
    { senderId: OTHER },
  );
  const sellerOpen = makeNegotiation({
    role: 'seller',
    allowedActions: ['accept', 'counter', 'decline'],
  });

  function offerApi(
    routes: Routes,
    messages: ReturnType<typeof makeOfferMessage>[],
    conversation = makeConversation(),
  ) {
    return chatApi(
      {
        // Like the API: `after` returns only the messages newer than that time.
        [`GET ${BASE}/messages`]: (request) => {
          const after = new URL(request.url).searchParams.get('after');
          const items =
            after === null
              ? messages
              : messages.filter((message) => Date.parse(message.createdAt) > Date.parse(after));
          return Response.json({ items, nextCursor: null });
        },
        'GET /v1/settings/marketplace': () => Response.json(makeSettings()),
        ...routes,
      },
      conversation,
    );
  }

  async function cardReady(realtime: ReturnType<typeof fakeRealtime>) {
    await screen.findByText('Offer: ₹30,000 – ₹32,000');
    await waitFor(() => {
      expect(realtime.sockets.length).toBeGreaterThan(0);
    });
  }

  it('lets the seller accept a price inside the range, then shows the reservation', async () => {
    const accepted = makeNegotiation({
      role: 'seller',
      status: 'accepted',
      agreedPricePaise: 3_100_000,
      expiresAt: null,
      closedAt: '2026-12-22T10:10:00.000Z',
      updatedAt: '2026-12-22T10:10:00.000Z',
      offers: [makeOfferView({ status: 'accepted', acceptedPricePaise: 3_100_000 })],
      allowedActions: [],
      reservation: {
        id: RESERVATION_ID,
        status: 'active',
        expiresAt: '2099-12-23T10:10:00.000Z',
        endedAt: null,
      },
    });
    const api = offerApi(
      {
        [`GET ${NEGOTIATION}`]: () => Response.json(sellerOpen),
        [`POST ${NEGOTIATION}/accept`]: () => Response.json(accepted),
      },
      [buyerRange],
      sellerConversation,
    );
    const { realtime } = renderChat(api);
    await cardReady(realtime);
    const actions = screen.getByRole('group', { name: 'Reply to this offer' });
    expect(
      within(actions)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Accept', 'Counter', 'Decline']);
    fireEvent.click(within(actions).getByRole('button', { name: 'Accept' }));
    const dialog = screen.getByRole('dialog', { name: 'Accept the offer' });
    const price = within(dialog).getByLabelText<HTMLInputElement>('Price you accept');
    // Starts at the buyer's highest price.
    expect(price.value).toBe('32000');
    fireEvent.change(price, { target: { value: '33000' } });
    expect(within(dialog).getByText("Choose a price inside the buyer's range.")).toBeTruthy();
    fireEvent.change(price, { target: { value: '31000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Accept' }));
    expect(await screen.findByText('Accepted at ₹31,000')).toBeTruthy();
    const call = api.callsTo('POST', `${NEGOTIATION}/accept`)[0];
    expect(call?.body).toEqual({ pricePaise: 3_100_000 });
    expect(call?.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Reply to this offer' })).toBeNull();
    expect(screen.getByText(/Reserved for the buyer until/)).toBeTruthy();
  });

  it('updates the card from offer:updated, never telling the buyer about an automatic decline', async () => {
    const api = offerApi({ [`GET ${NEGOTIATION}`]: () => Response.json(makeNegotiation()) }, [
      makeOfferMessage(),
    ]);
    const { realtime } = renderChat(api);
    await cardReady(realtime);
    expect(screen.getByRole('button', { name: 'Withdraw' })).toBeTruthy();
    realtime.offerUpdated({
      conversationId: CONVERSATION_ID,
      negotiation: makeNegotiation({
        status: 'declined',
        closedReason: 'declined',
        declinedAutomatically: false,
        expiresAt: null,
        closedAt: '2026-12-22T10:03:00.000Z',
        updatedAt: '2026-12-22T10:03:00.000Z',
        offers: [makeOfferView({ status: 'declined' })],
        allowedActions: [],
      }),
    });
    expect(await screen.findByText('Declined')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Withdraw' })).toBeNull();
    expect(screen.queryByText(/Declined automatically/)).toBeNull();
    // Another chat's update changes nothing here.
    realtime.offerUpdated({
      conversationId: '0193b3a0-7c1e-7d2a-9f00-00000000c002',
      negotiation: makeNegotiation({ conversationId: '0193b3a0-7c1e-7d2a-9f00-00000000c002' }),
    });
    expect(screen.getByText('Declined')).toBeTruthy();
  });

  it('tells the seller when an offer was declined automatically', async () => {
    const api = offerApi(
      {},
      [
        makeOfferMessage(
          { status: 'declined', declinedAutomatically: true, allowedActions: [], expiresAt: null },
          { senderId: OTHER },
        ),
      ],
      sellerConversation,
    );
    const { realtime } = renderChat(api);
    await cardReady(realtime);
    expect(screen.getByText('Declined automatically: below your minimum price.')).toBeTruthy();
  });

  it('shows the error code of a refused action and reloads the negotiation', async () => {
    const api = offerApi(
      {
        [`GET ${NEGOTIATION}`]: () => Response.json(sellerOpen),
        [`POST ${NEGOTIATION}/decline`]: () => apiError(409, 'offer.expired'),
      },
      [buyerRange],
      sellerConversation,
    );
    const { realtime } = renderChat(api);
    await cardReady(realtime);
    await waitFor(() => {
      expect(api.callsTo('GET', NEGOTIATION)).toHaveLength(1);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    const confirm = screen.getByRole('alertdialog', { name: 'Decline this offer?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Decline' }));
    expect(await within(confirm).findByText('This offer has expired.')).toBeTruthy();
    expect(
      api.callsTo('POST', `${NEGOTIATION}/decline`)[0]?.headers.get('Idempotency-Key'),
    ).toBeTruthy();
    await waitFor(() => {
      expect(api.callsTo('GET', NEGOTIATION)).toHaveLength(2);
    });
  });

  it('lets the buyer counter back with a range checked against the 40% floor and the asking price', async () => {
    const counter = makeOfferMessage(
      {
        offerId: COUNTER_ID,
        kind: 'seller_counter',
        minPaise: null,
        maxPaise: null,
        pricePaise: 3_400_000,
        negotiationStatus: 'awaiting_buyer',
        allowedActions: ['accept', 'counter', 'withdraw'],
      },
      { senderId: OTHER, createdAt: '2026-12-22T10:04:00.000Z' },
    );
    const api = offerApi(
      {
        [`POST ${NEGOTIATION}/counter`]: () =>
          Response.json(makeNegotiation({ proposals: 2, allowedActions: ['withdraw'] })),
      },
      [counter],
    );
    const { realtime } = renderChat(api);
    await screen.findByText('Counter offer: ₹34,000');
    await waitFor(() => {
      expect(realtime.sockets.length).toBeGreaterThan(0);
    });
    expect(screen.getByRole('button', { name: 'Accept at ₹34,000' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Counter back' }));
    const dialog = screen.getByRole('dialog', { name: 'Counter with a new range' });
    const min = within(dialog).getByLabelText('Lowest price');
    const max = within(dialog).getByLabelText('Highest price');
    // Settings load: the floor hint is 40% of ₹35,000.
    expect(await within(dialog).findByText('At least ₹14,000 (40% of the price)')).toBeTruthy();
    fireEvent.change(min, { target: { value: '10000' } });
    fireEvent.change(max, { target: { value: '33000' } });
    expect(within(dialog).getByText('Your lowest price is too low for this item.')).toBeTruthy();
    fireEvent.change(min, { target: { value: '31000' } });
    fireEvent.change(max, { target: { value: '36000' } });
    expect(
      within(dialog).getByText('Your highest price cannot be more than the asking price.'),
    ).toBeTruthy();
    fireEvent.change(max, { target: { value: '33000' } });
    expect(within(dialog).getByText('Between ₹31,000 and ₹33,000')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send counter' }));
    await waitFor(() => {
      expect(api.callsTo('POST', `${NEGOTIATION}/counter`)[0]?.body).toEqual({
        minPaise: 3_100_000,
        maxPaise: 3_300_000,
      });
    });
  });

  it('shows the reservation to the buyer and cancels it after confirming', async () => {
    const accepted = makeNegotiation({
      status: 'accepted',
      agreedPricePaise: 3_200_000,
      expiresAt: null,
      closedAt: '2026-12-22T10:10:00.000Z',
      offers: [makeOfferView({ status: 'accepted', acceptedPricePaise: 3_200_000 })],
      allowedActions: [],
      reservation: {
        id: RESERVATION_ID,
        status: 'active',
        expiresAt: '2099-12-23T10:10:00.000Z',
        endedAt: null,
      },
    });
    const api = offerApi(
      {
        [`GET ${NEGOTIATION}`]: () => Response.json(accepted),
        [`POST /v1/reservations/${RESERVATION_ID}/cancel`]: () =>
          new Response(null, { status: 204 }),
      },
      [
        makeOfferMessage({
          status: 'accepted',
          acceptedPricePaise: 3_200_000,
          negotiationStatus: 'accepted',
          expiresAt: null,
          allowedActions: [],
        }),
      ],
      makeConversation({ dealAccepted: true }),
    );
    const { realtime } = renderChat(api);
    await cardReady(realtime);
    expect(await screen.findByText(/Reserved for you until/)).toBeTruthy();
    expect(screen.getByText(/Complete the purchase: meet in person/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Complete purchase' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel reservation' }));
    const confirm = screen.getByRole('alertdialog', { name: 'Cancel the reservation?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel reservation' }));
    await waitFor(() => {
      expect(api.callsTo('POST', `/v1/reservations/${RESERVATION_ID}/cancel`)).toHaveLength(1);
    });
    const call = api.callsTo('POST', `/v1/reservations/${RESERVATION_ID}/cancel`)[0];
    expect(call?.body).toEqual({});
    expect(call?.headers.get('Idempotency-Key')).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
  });

  it('disables the composer when either member blocked the other', async () => {
    const api = chatApi({}, makeConversation({ blocked: true }));
    const { realtime } = renderChat(api);
    await ready(realtime);
    expect(screen.getByText("You can't contact this user.")).toBeTruthy();
    expect(composer().disabled).toBe(true);
    expect(composer().placeholder).toBe("You can't send messages in this chat.");
    expect(sendButton().disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send a photo' }).disabled).toBe(
      true,
    );
    expect(api.callsTo('POST', `${BASE}/messages`)).toHaveLength(0);
  });

  it('blocks the other member from the chat menu after a confirmation', async () => {
    let blocked = false;
    const api = chatApi({
      'POST /v1/blocks': () => {
        blocked = true;
        return new Response(null, { status: 204 });
      },
      [`GET /v1/blocks/${OTHER}`]: () => Response.json({ blocked }),
      [`GET ${BASE}`]: () => Response.json(makeConversation({ blocked })),
    });
    const { realtime } = renderChat(api);
    await ready(realtime);
    fireEvent.click(screen.getByText('Block user'));
    const dialog = screen.getByRole('alertdialog', { name: 'Block Ravi?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Block' }));
    expect(await screen.findByText("You can't contact this user.")).toBeTruthy();
    expect(api.callsTo('POST', '/v1/blocks')[0]?.body).toEqual({ userId: OTHER });
    expect(composer().disabled).toBe(true);
  });
});
