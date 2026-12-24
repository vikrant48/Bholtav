import { describe, expect, it, jest } from '@jest/globals';
import type { ChatMessage, Client, Conversation, Media } from '@bholtav/api-client';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { PickedPhoto } from '@/lib/photo-picker';
import {
  conversation,
  fakeChatSocket,
  OTHER_ID,
  textMessage,
  VIEWER_ID,
} from '@/test-utils/chat-fixtures';
import { apiError, fakeApi, type FakeRoute, testSession } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { profile } from '@/test-utils/saved-fixtures';
import { photoMedia, uuid } from '@/test-utils/sell-fixtures';
import { ChatScreen } from './chat-screen';

type PickFn = () => Promise<PickedPhoto | null>;
type UploadFn = (
  client: Client,
  photo: PickedPhoto,
  onProgress: (fraction: number) => void,
) => Promise<Media>;

const CHAT = conversation(1, { otherLastReadAt: '2026-12-20T09:01:30.000Z' });
const ID = CHAT.id;
const BASE = `/v1/conversations/${ID}`;

/** Two messages from the other member and two of the viewer's (one read, one not). */
const HISTORY: ChatMessage[] = [
  textMessage(4, { conversationId: ID, senderId: VIEWER_ID, text: 'Can you do 30k?' }),
  textMessage(3, { conversationId: ID, text: 'Yes, it is' }),
  textMessage(2, { conversationId: ID, senderId: VIEWER_ID, text: 'Is it available?' }),
  textMessage(1, { conversationId: ID, text: 'Hi' }),
];

function saved(body: unknown, n: number): ChatMessage {
  const request = body as { type: 'text'; text: string } | { type: 'image'; mediaId: string };
  return request.type === 'text'
    ? textMessage(n, { conversationId: ID, senderId: VIEWER_ID, text: request.text })
    : textMessage(n, {
        conversationId: ID,
        senderId: VIEWER_ID,
        type: 'image',
        text: null,
        image: {
          url: 'https://storage.test/private/chat-images/1-medium.webp?X-Amz-Signature=abc',
          thumbUrl: 'https://storage.test/private/chat-images/1-thumb.webp?X-Amz-Signature=abc',
          width: 400,
          height: 300,
        },
      });
}

async function renderChat(
  options: {
    chat?: Conversation;
    messages?: ChatMessage[];
    routes?: Record<string, FakeRoute>;
    pickPhoto?: PickFn;
    uploadPhoto?: UploadFn;
  } = {},
) {
  const keys: (string | null)[] = [];
  let sent = 0;
  const api = fakeApi({
    'GET /v1/me/profile': () => Response.json(profile),
    'GET /v1/conversations/unread-count': () => Response.json({ unreadCount: 0 }),
    [`GET ${BASE}`]: () => Response.json(options.chat ?? CHAT),
    [`GET ${BASE}/messages`]: () =>
      Response.json({ items: options.messages ?? HISTORY, nextCursor: null }),
    [`POST ${BASE}/read`]: () => new Response(null, { status: 204 }),
    [`POST ${BASE}/messages`]: (body, request) => {
      keys.push(request.headers.get('idempotency-key'));
      sent += 1;
      return Response.json(saved(body, 100 + sent), { status: 201 });
    },
    ...options.routes,
  });
  const socket = fakeChatSocket();
  const services = createTestServices({ fetch: api.fetch, chatSocket: socket.factory });
  await services.manager.setSession(testSession());
  let keyCount = 0;
  const callbacks = {
    onBack: jest.fn<() => void>(),
    onOpenListing: jest.fn<(listing: { id: string; title: string }) => void>(),
  };
  const pickPhoto = jest.fn<PickFn>(options.pickPhoto ?? (() => Promise.resolve(null)));
  const uploadPhoto = jest.fn<UploadFn>(
    options.uploadPhoto ?? (() => Promise.resolve(photoMedia(1, { purpose: 'chat_image' }))),
  );
  await renderApp(
    <ChatScreen
      conversationId={ID}
      focused
      onOpenOrder={jest.fn<(orderId: string) => void>()}
      newKey={() => {
        keyCount += 1;
        return `key-${String(keyCount)}`;
      }}
      pickPhoto={pickPhoto}
      uploadPhoto={uploadPhoto}
      {...callbacks}
    />,
    { services },
  );
  return { api, socket, keys, pickPhoto, uploadPhoto, ...callbacks };
}

async function type(text: string) {
  await fireEvent.changeText(await screen.findByLabelText('Message'), text);
}

describe('ChatScreen', () => {
  it('shows the item, the other member, messages and read receipts', async () => {
    const { onOpenListing } = await renderChat();
    expect(await screen.findByText('Yes, it is')).toBeTruthy();
    expect(screen.getByText('Ravi')).toBeTruthy();
    expect(screen.getByText('Can you do 30k?')).toBeTruthy();
    // Ravi has read up to 09:01:30: the viewer's messages of 09:02 and 09:04 are not read yet.
    expect(screen.getAllByTestId('receipt-sent')).toHaveLength(2);
    expect(screen.getByText(/Stay safe/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('link', { name: /View item/ }));
    expect(onOpenListing).toHaveBeenCalledWith({ id: CHAT.listing.id, title: 'Phone 1' });
  });

  it('marks the chat read up to the newest message when opened', async () => {
    const { api } = await renderChat();
    await screen.findByText('Yes, it is');
    await waitFor(() => {
      expect(api.calls(`POST ${BASE}/read`)).toHaveLength(1);
    });
    expect(api.calls(`POST ${BASE}/read`)[0]?.body).toEqual({ lastReadMessageId: HISTORY[0]?.id });
  });

  it('sends a text optimistically with an Idempotency-Key', async () => {
    const { api, keys } = await renderChat();
    await screen.findByText('Yes, it is');
    await type('  Deal at 31k?  ');
    await fireEvent.press(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Deal at 31k?')).toBeTruthy();
    await waitFor(() => {
      expect(api.calls(`POST ${BASE}/messages`)).toHaveLength(1);
    });
    expect(api.calls(`POST ${BASE}/messages`)[0]?.body).toEqual({
      type: 'text',
      text: 'Deal at 31k?',
    });
    expect(keys).toEqual(['key-1']);
    await waitFor(() => {
      expect(screen.queryByText('Sending…')).toBeNull();
    });
    expect(screen.getByTestId(`message-${uuid(1101)}`)).toBeTruthy();
  });

  it('keeps a failed message and retries it with the same key', async () => {
    let attempts = 0;
    const keys: (string | null)[] = [];
    await renderChat({
      routes: {
        [`POST ${BASE}/messages`]: (body, request) => {
          keys.push(request.headers.get('idempotency-key'));
          attempts += 1;
          return attempts === 1
            ? apiError(503, 'common.error.unexpected')
            : Response.json(saved(body, 200), { status: 201 });
        },
      },
    });
    await screen.findByText('Yes, it is');
    await type('Hello?');
    await fireEvent.press(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText(/Not sent\./)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(screen.queryByText(/Not sent\./)).toBeNull();
    });
    expect(keys).toEqual(['key-1', 'key-1']);
    expect(screen.getByTestId(`message-${uuid(1200)}`)).toBeTruthy();
  });

  it('refuses phone numbers and UPI IDs before a deal, without calling the API', async () => {
    const { api } = await renderChat();
    await screen.findByText('Yes, it is');
    await type('call me on 98765 43210');
    expect(
      screen.getByText(
        'For your safety, phone numbers and UPI IDs can be shared after a deal is accepted.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    await type('pay to ravi@okicici');
    expect(screen.getByTestId('composer-error')).toBeTruthy();
    await type('Price is ₹12,500 for the 2022 model, 128 GB');
    expect(screen.queryByTestId('composer-error')).toBeNull();
    expect(api.calls(`POST ${BASE}/messages`)).toHaveLength(0);
  });

  it('allows contact details once a deal is accepted', async () => {
    await renderChat({ chat: { ...CHAT, dealAccepted: true } });
    await screen.findByText('Yes, it is');
    await type('call me on 98765 43210');
    expect(screen.queryByTestId('composer-error')).toBeNull();
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  });

  it('disables the composer when either member blocked the other', async () => {
    const { api } = await renderChat({ chat: { ...CHAT, blocked: true } });
    await screen.findByText('Yes, it is');
    expect(screen.getByTestId('chat-blocked')).toBeTruthy();
    expect(screen.getByText("You can't contact this user.")).toBeTruthy();
    expect(screen.getByText("You can't send messages in this chat.")).toBeTruthy();
    expect(screen.getByLabelText('Message').props.editable).toBe(false);
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(api.calls(`POST ${BASE}/messages`)).toHaveLength(0);
  });

  it('gives the text back when the server refuses it for contact details', async () => {
    await renderChat({
      routes: {
        [`POST ${BASE}/messages`]: () => apiError(400, 'chat.contact_details_blocked'),
      },
    });
    await screen.findByText('Yes, it is');
    await type('my handle is written oddly');
    await fireEvent.press(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByTestId('composer-error')).toBeTruthy();
    expect(screen.getByLabelText('Message').props.value).toBe('my handle is written oddly');
    expect(screen.queryByText(/Not sent\./)).toBeNull();
  });

  it('shows messages arriving live, marks them read, and shows read receipts and typing', async () => {
    const { api, socket } = await renderChat();
    await screen.findByText('Yes, it is');
    await act(() => {
      socket.open();
    });
    await waitFor(() => {
      expect(api.calls(`POST ${BASE}/read`)).toHaveLength(1);
    });

    await act(() => {
      socket.typing({ conversationId: ID, userId: OTHER_ID, isTyping: true });
    });
    expect(screen.getByText('Ravi is typing…')).toBeTruthy();

    const live = textMessage(30, { conversationId: ID, text: 'OK, 31k it is' });
    await act(() => {
      socket.message({ conversationId: ID, message: live });
    });
    expect(await screen.findByText('OK, 31k it is')).toBeTruthy();
    expect(screen.queryByText('Ravi is typing…')).toBeNull();
    await waitFor(() => {
      expect(api.calls(`POST ${BASE}/read`)).toHaveLength(2);
    });
    expect(api.calls(`POST ${BASE}/read`)[1]?.body).toEqual({ lastReadMessageId: live.id });

    await act(() => {
      socket.read({ conversationId: ID, readerId: OTHER_ID, readAt: '2026-12-20T10:00:00.000Z' });
    });
    // React Query tells the screen about the cache change on its next tick, outside act().
    await waitFor(() => {
      expect(screen.getAllByTestId('receipt-read')).toHaveLength(2);
    });
    expect(screen.queryByTestId('receipt-sent')).toBeNull();
  });

  it('sends typing while the user types', async () => {
    const { socket } = await renderChat();
    await screen.findByText('Yes, it is');
    await act(() => {
      socket.open();
    });
    await type('H');
    expect(socket.typingSent).toEqual([{ conversationId: ID, isTyping: true }]);
    await type('');
    expect(socket.typingSent.at(-1)).toEqual({ conversationId: ID, isTyping: false });
  });

  it('uploads a picked photo as a chat photo and sends it', async () => {
    const photo: PickedPhoto = {
      uri: 'file:///photo.jpg',
      contentType: 'image/jpeg',
      fileSize: 1000,
    };
    let finishUpload: (media: Media) => void = () => undefined;
    const { api, uploadPhoto } = await renderChat({
      pickPhoto: () => Promise.resolve(photo),
      uploadPhoto: (_client, _photo, onProgress) =>
        new Promise<Media>((resolve) => {
          onProgress(0.5);
          finishUpload = resolve;
        }),
    });
    await screen.findByText('Yes, it is');
    await fireEvent.press(screen.getByRole('button', { name: 'Send a photo' }));
    expect(await screen.findByText('Sending photo… 50%')).toBeTruthy();
    expect(uploadPhoto.mock.calls[0]?.[1]).toEqual(photo);
    await act(() => {
      finishUpload(photoMedia(7, { purpose: 'chat_image' }));
    });
    await waitFor(() => {
      expect(api.calls(`POST ${BASE}/messages`)).toHaveLength(1);
    });
    expect(api.calls(`POST ${BASE}/messages`)[0]?.body).toEqual({
      type: 'image',
      mediaId: photoMedia(7).id,
    });
    expect(await screen.findByRole('imagebutton', { name: 'Open photo' })).toBeTruthy();
  });

  it('explains a chat that is not available', async () => {
    const { onBack } = await renderChat({
      routes: { [`GET ${BASE}`]: () => apiError(404, 'chat.conversation_not_found') },
    });
    expect(await screen.findByText('This chat is not available.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalled();
  });
});
