import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TYPING_DISPLAY_MS, TYPING_SEND_INTERVAL_MS } from '@bholtav/validation';
import { act, renderHook } from '@testing-library/react-native';
import {
  conversation,
  fakeChatSocket,
  OTHER_ID,
  textMessage,
  VIEWER_ID,
} from '@/test-utils/chat-fixtures';
import { ChatRealtime } from './realtime-client';
import { useOtherTyping, useTypingSender } from './use-typing';

const CHAT = conversation(1);

function connected() {
  const socket = fakeChatSocket();
  const realtime = new ChatRealtime({
    createSocket: socket.factory,
    getToken: () => Promise.resolve('token'),
  });
  realtime.start();
  socket.open();
  return { socket, realtime };
}

async function advance(ms: number) {
  await act(() => {
    jest.advanceTimersByTime(ms);
  });
}

describe('typing', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('sends "typing" at most every 3 s while typing, and "stopped" after a pause', async () => {
    const { socket, realtime } = connected();
    const { result } = await renderHook(() => useTypingSender(realtime, CHAT.id));
    const sent = () => socket.typingSent.map((event) => event.isTyping);

    await act(() => {
      result.current.onInput('H');
    });
    await advance(1000);
    await act(() => {
      result.current.onInput('He');
    });
    await advance(1000);
    await act(() => {
      result.current.onInput('Hel');
    });
    expect(sent()).toEqual([true]);
    await advance(1500);
    await act(() => {
      result.current.onInput('Hell');
    });
    // 3.5 s after the first event: sent again.
    expect(sent()).toEqual([true, true]);
    await advance(TYPING_SEND_INTERVAL_MS);
    expect(sent()).toEqual([true, true, false]);
  });

  it('sends "stopped" when the text is cleared or the composer is left, once', async () => {
    const { socket, realtime } = connected();
    const { result, unmount } = await renderHook(() => useTypingSender(realtime, CHAT.id));
    await act(() => {
      result.current.onInput('Hi');
    });
    await act(() => {
      result.current.onInput('   ');
    });
    await act(() => {
      result.current.stop();
    });
    expect(socket.typingSent.map((event) => event.isTyping)).toEqual([true, false]);
    await act(() => {
      result.current.onInput('Hi again');
    });
    await unmount();
    expect(socket.typingSent.map((event) => event.isTyping)).toEqual([true, false, true, false]);
  });

  it('shows the other member typing for 5 s after their last event', async () => {
    const { socket, realtime } = connected();
    const { result } = await renderHook(() => useOtherTyping(realtime, CHAT.id, OTHER_ID));
    expect(result.current).toBe(false);

    await act(() => {
      socket.typing({ conversationId: CHAT.id, userId: OTHER_ID, isTyping: true });
    });
    expect(result.current).toBe(true);
    await advance(TYPING_DISPLAY_MS - 1000);
    await act(() => {
      socket.typing({ conversationId: CHAT.id, userId: OTHER_ID, isTyping: true });
    });
    await advance(TYPING_DISPLAY_MS - 1);
    expect(result.current).toBe(true);
    await advance(1);
    expect(result.current).toBe(false);
  });

  it('hides at once on "stopped" or a message from them, and ignores other chats', async () => {
    const { socket, realtime } = connected();
    const { result } = await renderHook(() => useOtherTyping(realtime, CHAT.id, OTHER_ID));

    await act(() => {
      socket.typing({ conversationId: conversation(2).id, userId: OTHER_ID, isTyping: true });
      socket.typing({ conversationId: CHAT.id, userId: VIEWER_ID, isTyping: true });
    });
    expect(result.current).toBe(false);

    await act(() => {
      socket.typing({ conversationId: CHAT.id, userId: OTHER_ID, isTyping: true });
    });
    await act(() => {
      socket.typing({ conversationId: CHAT.id, userId: OTHER_ID, isTyping: false });
    });
    expect(result.current).toBe(false);

    await act(() => {
      socket.typing({ conversationId: CHAT.id, userId: OTHER_ID, isTyping: true });
    });
    await act(() => {
      socket.message({
        conversationId: CHAT.id,
        message: textMessage(1, { conversationId: CHAT.id }),
      });
    });
    expect(result.current).toBe(false);
  });
});
