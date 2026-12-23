// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONVERSATION_ID, fakeRealtime, makeChatMessage, OTHER } from '@/test-utils/chat';
import { makeNegotiation } from '@/test-utils/offers';
import { ChatRealtime, RETRY_BASE_MS, RETRY_MAX_MS, retryDelayMs } from './realtime';

function setup(options: { online?: () => boolean } = {}) {
  const fake = fakeRealtime();
  const getToken = vi.fn((force: boolean) => Promise.resolve(force ? 'fresh-token' : 'token'));
  const realtime = new ChatRealtime({
    url: 'http://realtime.test',
    getToken,
    createSocket: fake.factory,
    random: () => 0.5,
    ...(options.online === undefined ? {} : { isOnline: options.online }),
  });
  return { fake, getToken, realtime };
}

/** Lets the token promise resolve. */
async function flush() {
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('retryDelayMs', () => {
  it('doubles from one second up to 30 seconds, with jitter', () => {
    expect(retryDelayMs(0, () => 0.5)).toBe(RETRY_BASE_MS);
    expect(retryDelayMs(1, () => 0.5)).toBe(2 * RETRY_BASE_MS);
    expect(retryDelayMs(20, () => 0.5)).toBe(RETRY_MAX_MS);
    expect(retryDelayMs(0, () => 0)).toBe(RETRY_BASE_MS / 2);
    expect(retryDelayMs(0, () => 0.999)).toBeLessThan(RETRY_BASE_MS * 1.5);
  });
});

describe('ChatRealtime', () => {
  it('connects with the access token and reports its state', async () => {
    const { fake, realtime } = setup();
    const states: string[] = [];
    realtime.subscribeState(() => states.push(realtime.state));
    realtime.start();
    expect(realtime.state).toBe('connecting');
    await flush();
    expect(fake.current().tokens).toEqual(['token']);
    expect(realtime.state).toBe('connected');
    expect(states).toEqual(['connected']);
    realtime.stop();
    expect(fake.current().closed).toBe(true);
  });

  it('passes on valid events and drops malformed ones', async () => {
    const { fake, realtime } = setup();
    const messages = vi.fn();
    const reads = vi.fn();
    const typing = vi.fn();
    realtime.on('message', messages);
    realtime.on('read', reads);
    realtime.on('typing', typing);
    realtime.start();
    await flush();
    const message = makeChatMessage();
    fake.current().handlers.onMessage({ conversationId: CONVERSATION_ID, message });
    fake.current().handlers.onMessage({ conversationId: CONVERSATION_ID, message: { id: 'x' } });
    fake.current().handlers.onRead({
      conversationId: CONVERSATION_ID,
      readerId: OTHER,
      readAt: '2026-12-22T10:05:00.000Z',
    });
    fake.current().handlers.onTyping({ conversationId: CONVERSATION_ID, userId: OTHER });
    expect(messages).toHaveBeenCalledTimes(1);
    expect(messages).toHaveBeenCalledWith({ conversationId: CONVERSATION_ID, message });
    expect(reads).toHaveBeenCalledTimes(1);
    expect(typing).not.toHaveBeenCalled();
  });

  it('passes on offer updates (Step 15) and drops malformed ones', async () => {
    const { fake, realtime } = setup();
    const offers = vi.fn();
    realtime.on('offer', offers);
    realtime.start();
    await flush();
    const negotiation = makeNegotiation();
    fake.current().handlers.onOfferUpdated({ conversationId: CONVERSATION_ID, negotiation });
    fake.current().handlers.onOfferUpdated({ conversationId: CONVERSATION_ID, negotiation: {} });
    expect(offers).toHaveBeenCalledTimes(1);
    expect(offers).toHaveBeenCalledWith({ conversationId: CONVERSATION_ID, negotiation });
  });

  it('asks screens to resync after reconnecting, not on the first connect', async () => {
    const { fake, realtime } = setup();
    const resync = vi.fn();
    realtime.on('resync', resync);
    realtime.start();
    await flush();
    expect(resync).not.toHaveBeenCalled();
    fake.current().handlers.onDisconnect('transport close');
    expect(realtime.state).toBe('reconnecting');
    fake.current().handlers.onReconnectAttempt();
    fake.current().handlers.onConnect();
    expect(realtime.state).toBe('connected');
    expect(resync).toHaveBeenCalledTimes(1);
  });

  it('reconnects with a refreshed token after the handshake was refused', async () => {
    const { fake, getToken, realtime } = setup();
    fake.refuseWith('auth.unauthenticated');
    realtime.start();
    await flush();
    expect(realtime.state).toBe('connecting');
    expect(getToken).toHaveBeenLastCalledWith(false);

    fake.refuseWith(null);
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS);
    expect(getToken).toHaveBeenLastCalledWith(true);
    expect(fake.current().tokens).toEqual(['token', 'fresh-token']);
    expect(realtime.state).toBe('connected');
  });

  it('backs off while the handshake keeps failing', async () => {
    const { fake, realtime } = setup();
    fake.refuseWith('common.error.unexpected');
    realtime.start();
    await flush();
    expect(fake.current().tokens).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS);
    expect(fake.current().tokens).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS);
    expect(fake.current().tokens).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS);
    expect(fake.current().tokens).toHaveLength(3);
    realtime.stop();
    await vi.advanceTimersByTimeAsync(RETRY_MAX_MS * 2);
    expect(fake.current().tokens).toHaveLength(3);
  });

  it('reconnects itself when the server closes the socket (token expired)', async () => {
    const { fake, realtime } = setup();
    const resync = vi.fn();
    realtime.on('resync', resync);
    realtime.start();
    await flush();
    fake.current().handlers.onDisconnect('io server disconnect');
    expect(realtime.state).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS);
    expect(fake.current().tokens).toHaveLength(2);
    expect(realtime.state).toBe('connected');
    expect(resync).toHaveBeenCalledTimes(1);
  });

  it('shows offline and reconnects as soon as the browser is online again', async () => {
    let online = true;
    const { fake, realtime } = setup({ online: () => online });
    realtime.start();
    await flush();
    online = false;
    fake.current().handlers.onDisconnect('io server disconnect');
    expect(realtime.state).toBe('offline');
    window.dispatchEvent(new Event('offline'));
    expect(realtime.state).toBe('offline');
    online = true;
    window.dispatchEvent(new Event('online'));
    await flush();
    expect(realtime.state).toBe('connected');
    realtime.stop();
  });

  it('sends typing events only while connected and reports refusals', async () => {
    const { fake, realtime } = setup();
    expect(await realtime.sendTyping(CONVERSATION_ID, true)).toBe('common.error.unexpected');
    realtime.start();
    await flush();
    expect(await realtime.sendTyping(CONVERSATION_ID, true)).toBeNull();
    expect(fake.current().typing).toEqual([{ conversationId: CONVERSATION_ID, isTyping: true }]);
    fake.current().sendTyping = () => Promise.resolve({ error: 'chat.conversation_not_found' });
    expect(await realtime.sendTyping(CONVERSATION_ID, false)).toBe('chat.conversation_not_found');
    fake.current().sendTyping = () => Promise.reject(new Error('timeout'));
    expect(await realtime.sendTyping(CONVERSATION_ID, false)).toBe('common.error.unexpected');
  });

  it('does not reconnect once stopped', async () => {
    const { fake, realtime } = setup();
    realtime.start();
    await flush();
    const socket = fake.current();
    realtime.stop();
    socket.handlers.onDisconnect('io server disconnect');
    await vi.advanceTimersByTimeAsync(RETRY_MAX_MS);
    expect(socket.tokens).toHaveLength(1);
    expect(realtime.state).toBe('connected');
  });

  it('opens a new socket when started again (React strict mode)', async () => {
    const { fake, realtime } = setup();
    realtime.start();
    realtime.stop();
    realtime.start();
    await flush();
    expect(fake.sockets).toHaveLength(2);
    expect(fake.sockets[0]?.closed).toBe(true);
    expect(fake.current().tokens).toEqual(['token']);
    expect(realtime.state).toBe('connected');
  });
});
