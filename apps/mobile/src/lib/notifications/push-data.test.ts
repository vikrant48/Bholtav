import { describe, expect, it, jest } from '@jest/globals';
import type { Href } from 'expo-router';
import { uuid } from '@/test-utils/sell-fixtures';
import { handlePushTap, shouldShowInForeground } from './push-data';

const CONVERSATION_ID = uuid(861);

describe('handlePushTap', () => {
  it('opens the chat of a valid chat push', () => {
    const navigate = jest.fn<(href: Href) => void>();
    const data = handlePushTap(
      { type: 'chat.message', url: `/chats/${CONVERSATION_ID}`, conversationId: CONVERSATION_ID },
      navigate,
    );
    expect(data?.type).toBe('chat.message');
    expect(navigate).toHaveBeenCalledWith({
      pathname: '/chats/[id]',
      params: { id: CONVERSATION_ID },
    });
  });

  it('opens a product page, the Alerts list and an order', () => {
    const navigate = jest.fn<(href: Href) => void>();
    handlePushTap(
      { type: 'favorite.price_drop', url: `/item/iphone-13-${uuid(1)}`, notificationId: uuid(2) },
      navigate,
    );
    handlePushTap({ type: 'order.updated', url: '/alerts' }, navigate);
    handlePushTap({ type: 'order.updated', url: `/orders/${uuid(3)}` }, navigate);
    expect(navigate.mock.calls).toEqual([
      [{ pathname: '/item/[slug]', params: { slug: `iphone-13-${uuid(1)}` } }],
      ['/alerts'],
      [{ pathname: '/orders/[id]', params: { id: uuid(3) } }],
    ]);
  });

  it('opens Secure Pay setup for payout account notices (Step 20)', () => {
    const navigate = jest.fn<(href: Href) => void>();
    const data = handlePushTap(
      { type: 'payout.needs_clarification', url: '/settings/secure-pay', notificationId: uuid(4) },
      navigate,
    );
    expect(data?.type).toBe('payout.needs_clarification');
    expect(navigate).toHaveBeenCalledWith('/payout');
  });

  it('ignores invalid payloads and unknown or external paths', () => {
    const navigate = jest.fn<(href: Href) => void>();
    const invalid: unknown[] = [
      null,
      'hello',
      { type: 'chat.message' },
      { type: 'unknown.type', url: '/alerts' },
      { type: 'chat.message', url: 'https://evil.example/chats/x' },
      { type: 'chat.message', url: '//evil.example/x' },
      { type: 'chat.message', url: '/chats/not-a-uuid' },
      { type: 'offer.received', url: '/admin/users' },
    ];
    for (const raw of invalid) expect(handlePushTap(raw, navigate)).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('shouldShowInForeground', () => {
  const chatPush = {
    type: 'chat.message',
    url: `/chats/${CONVERSATION_ID}`,
    conversationId: CONVERSATION_ID,
  };

  it('hides a chat push only for the chat on screen', () => {
    expect(shouldShowInForeground(chatPush, (id) => id === CONVERSATION_ID)).toBe(false);
    expect(shouldShowInForeground(chatPush, () => false)).toBe(true);
    expect(
      shouldShowInForeground(
        {
          type: 'offer.countered',
          url: `/chats/${CONVERSATION_ID}`,
          conversationId: CONVERSATION_ID,
        },
        () => true,
      ),
    ).toBe(true);
  });
});
