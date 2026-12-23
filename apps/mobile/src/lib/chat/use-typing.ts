import { TYPING_DISPLAY_MS, TYPING_SEND_INTERVAL_MS } from '@bholtav/validation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatRealtime } from './realtime-client';

/**
 * Sends the user's typing state for a chat: `isTyping: true` at most every
 * TYPING_SEND_INTERVAL_MS while they type, and `false` when they stop (no input for that long,
 * empty text, message sent, composer left).
 */
export function useTypingSender(realtime: ChatRealtime | null, conversationId: string) {
  const typing = useRef(false);
  const lastSent = useRef(0);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearIdle = () => {
    if (idleTimer.current !== null) clearTimeout(idleTimer.current);
    idleTimer.current = null;
  };

  const stop = useCallback(() => {
    clearIdle();
    if (!typing.current) return;
    typing.current = false;
    lastSent.current = 0;
    realtime?.sendTyping(conversationId, false);
  }, [realtime, conversationId]);

  const onInput = useCallback(
    (text: string) => {
      if (text.trim() === '') {
        stop();
        return;
      }
      const now = Date.now();
      if (!typing.current || now - lastSent.current >= TYPING_SEND_INTERVAL_MS) {
        typing.current = true;
        lastSent.current = now;
        realtime?.sendTyping(conversationId, true);
      }
      clearIdle();
      idleTimer.current = setTimeout(stop, TYPING_SEND_INTERVAL_MS);
    },
    [realtime, conversationId, stop],
  );

  // Leaving the chat stops typing.
  useEffect(() => stop, [stop]);

  return { onInput, stop };
}

/**
 * Whether the other member is typing in this chat: true for TYPING_DISPLAY_MS after their last
 * typing event, until they stop or a message from them arrives.
 */
export function useOtherTyping(
  realtime: ChatRealtime | null,
  conversationId: string,
  otherUserId: string | null,
): boolean {
  const [typing, setTyping] = useState(false);

  useEffect(() => {
    if (realtime === null || otherUserId === null) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const hide = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      setTyping(false);
    };
    const unsubscribe = realtime.subscribe({
      typing: (event) => {
        if (event.conversationId !== conversationId || event.userId !== otherUserId) return;
        if (!event.isTyping) {
          hide();
          return;
        }
        setTyping(true);
        if (timer !== null) clearTimeout(timer);
        timer = setTimeout(hide, TYPING_DISPLAY_MS);
      },
      message: ({ message }) => {
        if (message.conversationId === conversationId && message.senderId === otherUserId) hide();
      },
      state: (state) => {
        if (state !== 'connected') hide();
      },
    });
    return () => {
      unsubscribe();
      if (timer !== null) clearTimeout(timer);
    };
  }, [realtime, conversationId, otherUserId]);

  return typing;
}
