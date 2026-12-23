import { describe, expect, it, jest } from '@jest/globals';
import { RealtimeErrorCode } from '@bholtav/validation';
import { conversation, fakeChatSocket, textMessage } from '@/test-utils/chat-fixtures';
import { negotiation } from '@/test-utils/offer-fixtures';
import { ChatRealtime, OFFLINE_AFTER_FAILURES, type RealtimeState } from './realtime-client';

function setup() {
  const socket = fakeChatSocket();
  const timers: { callback: () => void; ms: number }[] = [];
  const realtime = new ChatRealtime({
    createSocket: socket.factory,
    getToken: () => Promise.resolve('token'),
    setTimer: (callback, ms) => {
      timers.push({ callback, ms });
      return timers.length;
    },
    clearTimer: () => undefined,
  });
  const states: RealtimeState[] = [];
  const resync = jest.fn<() => void>();
  realtime.subscribe({ state: (state) => states.push(state), resync });
  return { socket, realtime, timers, states, resync };
}

describe('ChatRealtime', () => {
  it('connects once and shows the connection state', () => {
    const { socket, realtime, states } = setup();
    realtime.start();
    realtime.start();
    expect(socket.connectCalls()).toBe(1);
    socket.open();
    expect(states).toEqual(['connecting', 'connected']);
    expect(realtime.state).toBe('connected');
  });

  it('passes the token source to the socket', async () => {
    const { socket, realtime } = setup();
    realtime.start();
    await expect(socket.options().getToken()).resolves.toBe('token');
  });

  it('resyncs after a reconnect, not after the first connect', () => {
    const { socket, realtime, resync, states } = setup();
    realtime.start();
    socket.open();
    expect(resync).not.toHaveBeenCalled();
    socket.close('transport close');
    expect(states.at(-1)).toBe('reconnecting');
    socket.open();
    expect(resync).toHaveBeenCalledTimes(1);
  });

  it('reconnects itself after the server closed the socket (token expired)', () => {
    const { socket, realtime, timers } = setup();
    realtime.start();
    socket.open();
    socket.close('io server disconnect');
    expect(timers).toHaveLength(1);
    timers[0]?.callback();
    expect(socket.connectCalls()).toBe(2);
  });

  it('retries a refused sign-in with a growing delay and shows offline after repeated failures', () => {
    const { socket, realtime, timers, states } = setup();
    realtime.start();
    for (let attempt = 1; attempt <= OFFLINE_AFTER_FAILURES; attempt += 1) {
      socket.refuse(RealtimeErrorCode.Unauthenticated, false);
    }
    expect(timers.map((timer) => timer.ms)).toEqual([1000, 2000, 4000]);
    expect(states.at(-1)).toBe('offline');
    expect(realtime.refusal).toBe(RealtimeErrorCode.Unauthenticated);
    socket.open();
    expect(realtime.state).toBe('connected');
    expect(realtime.refusal).toBeNull();
  });

  it('leaves network errors to Socket.IO’s own retries', () => {
    const { socket, realtime, timers, states } = setup();
    realtime.start();
    socket.refuse(null, true);
    expect(timers).toHaveLength(0);
    expect(states.at(-1)).toBe('connecting');
  });

  it('stops for good: no retries, idle state', () => {
    const { socket, realtime, timers, states } = setup();
    realtime.start();
    socket.open();
    realtime.stop();
    socket.close('io client disconnect');
    expect(timers).toHaveLength(0);
    expect(states.at(-1)).toBe('idle');
  });

  it('forwards server events to listeners and sends typing only while connected', () => {
    const { socket, realtime } = setup();
    const chat = conversation(1);
    const message = jest.fn();
    const unsubscribe = realtime.subscribe({ message });
    realtime.start();
    realtime.sendTyping(chat.id, true);
    expect(socket.typingSent).toEqual([]);
    socket.open();
    realtime.sendTyping(chat.id, true);
    expect(socket.typingSent).toEqual([{ conversationId: chat.id, isTyping: true }]);
    const event = { conversationId: chat.id, message: textMessage(1, { conversationId: chat.id }) };
    socket.message(event);
    expect(message).toHaveBeenCalledWith(event);
    unsubscribe();
    socket.message(event);
    expect(message).toHaveBeenCalledTimes(1);
  });

  it('forwards offer:updated to listeners (Step 15)', () => {
    const { socket, realtime } = setup();
    const chat = conversation(1);
    const offerUpdated = jest.fn();
    realtime.subscribe({ offerUpdated });
    realtime.start();
    socket.open();
    const event = { conversationId: chat.id, negotiation: negotiation(chat.id, chat.listing.id) };
    socket.offerUpdated(event);
    expect(offerUpdated).toHaveBeenCalledWith(event);
  });

  it('reconnects at once when the app wakes up with the connection down', () => {
    const { socket, realtime } = setup();
    realtime.start();
    socket.open();
    realtime.wake();
    expect(socket.connectCalls()).toBe(1);
    socket.close('transport close');
    realtime.wake();
    expect(socket.connectCalls()).toBe(2);
  });
});
