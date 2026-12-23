import { createTranslator } from '@bholtav/i18n';
import { describe, expect, it } from 'vitest';
import { makeChatMessage, makeConversation, ME, OTHER } from '@/test-utils/chat';
import { webCatalogs } from '@/lib/i18n/catalogs';
import type { I18nContextValue } from '@/lib/i18n/I18nProvider';
import {
  applyMessage,
  blocksContactDetails,
  conversationPreview,
  dayLabel,
  mergeMessages,
  newestIncoming,
  offerAmountText,
  offerStatusText,
  otherUserName,
  receiptFor,
  sortConversations,
  systemText,
  upsertConversations,
} from './chat';

const translate = createTranslator('en', webCatalogs);
const t: I18nContextValue['t'] = (key, params) => translate(key, params);

describe('conversationPreview', () => {
  it('shows text, and names my own messages', () => {
    expect(conversationPreview(makeConversation(), ME, t)).toBe('Is it still available?');
    const mine = makeConversation({
      lastMessage: {
        type: 'text',
        preview: 'Yes',
        senderId: ME,
        createdAt: '2026-12-22T10:00:00Z',
      },
    });
    expect(conversationPreview(mine, ME, t)).toBe('You: Yes');
  });

  it('describes photos, offers and notices in words', () => {
    const last = (type: 'image' | 'offer' | 'system', senderId: string | null) =>
      makeConversation({
        lastMessage: { type, preview: null, senderId, createdAt: '2026-12-22T10:00:00Z' },
      });
    expect(conversationPreview(last('image', OTHER), ME, t)).toBe('Photo');
    expect(conversationPreview(last('image', ME), ME, t)).toBe('You: Photo');
    expect(conversationPreview(last('offer', OTHER), ME, t)).toBe('Offer');
    expect(conversationPreview(last('system', null), ME, t)).toBe('Update about this item');
    expect(conversationPreview(makeConversation({ lastMessage: null }), ME, t)).toBe('');
  });
});

describe('message texts', () => {
  it('names deleted users', () => {
    expect(otherUserName({ id: OTHER, displayName: null, avatarUrl: null }, t)).toBe(
      'Deleted user',
    );
    expect(otherUserName({ id: OTHER, displayName: 'Ravi', avatarUrl: null }, t)).toBe('Ravi');
  });

  it('translates system notices, with a generic text for new codes', () => {
    expect(systemText({ code: 'listing.sold', params: {} }, t)).toBe('This item has been sold.');
    expect(systemText({ code: 'listing.archived', params: {} }, t)).toBe(
      'The seller removed this listing.',
    );
    expect(systemText({ code: 'listing.something_new', params: {} }, t)).toBe(
      'This chat was updated.',
    );
  });

  it('shows an offer as a range or one price, with its status', () => {
    const range = offerAmountText(
      { minPaise: 3_000_000, maxPaise: 3_200_000, pricePaise: null },
      'en',
      t,
    );
    expect(range).toBe('₹30,000 – ₹32,000');
    expect(
      offerAmountText({ minPaise: null, maxPaise: null, pricePaise: 3_100_000 }, 'en', t),
    ).toBe('₹31,000');
    expect(
      offerAmountText({ minPaise: null, maxPaise: null, pricePaise: null }, 'en', t),
    ).toBeNull();
    expect(offerStatusText({ status: 'accepted' }, t)).toBe('Accepted');
  });
});

describe('mergeMessages', () => {
  it('keeps each message once, oldest first', () => {
    const a = makeChatMessage({ createdAt: '2026-12-22T10:00:00.000Z' });
    const b = makeChatMessage({ createdAt: '2026-12-22T10:01:00.000Z' });
    const c = makeChatMessage({ createdAt: '2026-12-22T10:02:00.000Z' });
    expect(mergeMessages([b], [c, a, b]).map((message) => message.id)).toEqual([a.id, b.id, c.id]);
  });
});

describe('applyMessage', () => {
  it('updates the last message and counts unread messages from the other member', () => {
    const conversation = makeConversation({ unreadCount: 1 });
    const message = makeChatMessage({ text: 'Final price?', createdAt: '2026-12-22T11:00:00Z' });
    const updated = applyMessage(conversation, message, ME);
    expect(updated.lastMessage).toEqual({
      type: 'text',
      preview: 'Final price?',
      senderId: OTHER,
      createdAt: '2026-12-22T11:00:00Z',
    });
    expect(updated.unreadCount).toBe(2);
    expect(applyMessage(conversation, message, ME, true).unreadCount).toBe(1);
  });

  it('does not count my messages or notices, and ignores late older ones', () => {
    const conversation = makeConversation();
    const mine = makeChatMessage({ senderId: ME, createdAt: '2026-12-22T11:00:00Z' });
    expect(applyMessage(conversation, mine, ME).unreadCount).toBe(0);
    const notice = makeChatMessage({
      senderId: null,
      type: 'system',
      text: null,
      system: { code: 'listing.sold', params: {} },
      createdAt: '2026-12-22T11:00:00Z',
    });
    expect(applyMessage(conversation, notice, ME).unreadCount).toBe(0);
    const old = makeChatMessage({ text: 'old', createdAt: '2026-12-21T09:00:00Z' });
    expect(applyMessage(conversation, old, ME).lastMessage).toEqual(conversation.lastMessage);
  });
});

describe('conversation order', () => {
  it('sorts by the newest message and replaces conversations by ID', () => {
    const older = makeConversation({ id: '0193b3a0-7c1e-7d2a-9f00-00000000c0aa' });
    const newer = makeConversation({
      id: '0193b3a0-7c1e-7d2a-9f00-00000000c0bb',
      lastMessage: {
        type: 'image',
        preview: null,
        senderId: OTHER,
        createdAt: '2026-12-23T00:00:00Z',
      },
    });
    expect(sortConversations([older, newer]).map((item) => item.id)).toEqual([newer.id, older.id]);
    const bumped = makeConversation({
      id: older.id,
      lastMessage: {
        type: 'text',
        preview: 'Hi',
        senderId: OTHER,
        createdAt: '2026-12-24T00:00:00Z',
      },
    });
    expect(upsertConversations([older, newer], [bumped]).map((item) => item.id)).toEqual([
      older.id,
      newer.id,
    ]);
  });
});

describe('read receipts and marking read', () => {
  it('marks my messages read up to the time the other member read', () => {
    const message = makeChatMessage({ senderId: ME, createdAt: '2026-12-22T10:00:00.000Z' });
    expect(receiptFor(message, null)).toBe('sent');
    expect(receiptFor(message, '2026-12-22T09:59:59.000Z')).toBe('sent');
    expect(receiptFor(message, '2026-12-22T10:00:00.000Z')).toBe('read');
  });

  it('finds the newest message not sent by me', () => {
    const theirs = makeChatMessage({ createdAt: '2026-12-22T10:00:00.000Z' });
    const mine = makeChatMessage({ senderId: ME, createdAt: '2026-12-22T10:01:00.000Z' });
    expect(newestIncoming([theirs, mine], ME)?.id).toBe(theirs.id);
    expect(newestIncoming([mine], ME)).toBeNull();
  });
});

describe('blocksContactDetails', () => {
  it('blocks phone numbers and UPI IDs until a deal is accepted', () => {
    expect(blocksContactDetails('call me on 98765 43210', false)).toBe(true);
    expect(blocksContactDetails('pay to ravi@okicici', false)).toBe(true);
    expect(blocksContactDetails('Is ₹12,500 ok for the 128 GB 2022 model?', false)).toBe(false);
    expect(blocksContactDetails('call me on 98765 43210', true)).toBe(false);
  });
});

describe('dayLabel', () => {
  it('says today and yesterday, otherwise the date', () => {
    const now = new Date('2026-12-22T12:00:00');
    expect(dayLabel(new Date('2026-12-22T08:00:00').toISOString(), 'en', t, now)).toBe('Today');
    expect(dayLabel(new Date('2026-12-21T08:00:00').toISOString(), 'en', t, now)).toBe('Yesterday');
    expect(dayLabel(new Date('2026-12-01T08:00:00').toISOString(), 'en', t, now)).toBe(
      '1 Dec 2026',
    );
  });
});
