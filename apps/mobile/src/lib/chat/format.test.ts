import { describe, expect, it } from '@jest/globals';
import { createTranslator, hasMessage } from '@bholtav/i18n';
import { appCatalogs } from '@/lib/i18n/catalogs';
import type { I18n } from '@/lib/i18n/i18n-context';
import { conversation, OTHER_ID, textMessage, VIEWER_ID } from '@/test-utils/chat-fixtures';
import {
  chatRows,
  dayLabel,
  isReadByOther,
  lastMessageText,
  listTime,
  systemText,
  userName,
} from './format';

const t: I18n['t'] = createTranslator('en', appCatalogs);
const translateCode = createTranslator('en', appCatalogs);
const known = (key: string) => hasMessage(appCatalogs, key);
const CHAT = conversation(1);

describe('chat format', () => {
  it('names a deleted account "Deleted user"', () => {
    expect(userName({ id: OTHER_ID, displayName: 'Ravi', avatarUrl: null }, t)).toBe('Ravi');
    expect(userName({ id: OTHER_ID, displayName: null, avatarUrl: null }, t)).toBe('Deleted user');
  });

  it('localises the last message of each type and marks the viewer’s own', () => {
    const at = '2026-12-20T09:00:00.000Z';
    const last = (type: 'text' | 'image' | 'offer' | 'system', senderId: string | null) =>
      lastMessageText(
        conversation(1, {
          lastMessage: {
            type,
            preview: type === 'text' ? 'Is it new?' : null,
            senderId,
            createdAt: at,
          },
        }),
        VIEWER_ID,
        t,
      );
    expect(last('text', OTHER_ID)).toBe('Is it new?');
    expect(last('text', VIEWER_ID)).toBe('You: Is it new?');
    expect(last('image', OTHER_ID)).toBe('Photo');
    expect(last('image', VIEWER_ID)).toBe('You: Photo');
    expect(last('offer', OTHER_ID)).toBe('Offer');
    expect(last('system', null)).toBe('Update about this item');
    expect(lastMessageText(conversation(1, { lastMessage: null }), VIEWER_ID, t)).toBe('');
  });

  it('translates system notices, with a generic text for unknown codes', () => {
    expect(systemText({ code: 'listing.sold', params: {} }, t, translateCode, known)).toBe(
      'This item has been sold.',
    );
    expect(systemText({ code: 'listing.archived', params: {} }, t, translateCode, known)).toBe(
      'The seller removed this listing.',
    );
    expect(systemText({ code: 'deal.something_new', params: {} }, t, translateCode, known)).toBe(
      'This chat was updated.',
    );
  });

  it('translates the offer notices (Step 15)', () => {
    expect(systemText({ code: 'offer.accepted', params: {} }, t, translateCode, known)).toBe(
      'Offer accepted. The item is reserved for the buyer.',
    );
    expect(systemText({ code: 'offer.declined', params: {} }, t, translateCode, known)).toBe(
      'The offer was declined.',
    );
    expect(
      systemText({ code: 'offer.listing_available', params: {} }, t, translateCode, known),
    ).toBe('The item is available again. The seller can now accept your offer.');
  });

  it('labels days and list times', () => {
    const now = new Date(2026, 11, 20, 18, 0).getTime();
    expect(dayLabel(new Date(2026, 11, 20, 9, 0).toISOString(), 'en', t, now)).toBe('Today');
    expect(dayLabel(new Date(2026, 11, 19, 23, 0).toISOString(), 'en', t, now)).toBe('Yesterday');
    expect(dayLabel(new Date(2026, 11, 14, 9, 0).toISOString(), 'en', t, now)).toMatch(/14 Dec/);
    expect(listTime(new Date(2026, 11, 20, 9, 5).toISOString(), 'en', now)).toMatch(/9:05/);
    expect(listTime(new Date(2026, 11, 14, 9, 5).toISOString(), 'en', now)).toMatch(/14 Dec/);
    expect(listTime(new Date(2025, 0, 2, 9, 5).toISOString(), 'en', now)).toMatch(/2025/);
  });

  it('knows when the other member has read a message', () => {
    const message = textMessage(1, { conversationId: CHAT.id, senderId: VIEWER_ID });
    expect(isReadByOther(message, null)).toBe(false);
    expect(isReadByOther(message, '2026-12-20T09:00:59.000Z')).toBe(false);
    expect(isReadByOther(message, message.createdAt)).toBe(true);
    expect(isReadByOther(message, '2026-12-21T00:00:00.000Z')).toBe(true);
  });

  it('puts a day separator above the first message of each day', () => {
    const day1 = textMessage(1, {
      conversationId: CHAT.id,
      createdAt: new Date(2026, 11, 19, 10).toISOString(),
    });
    const day2a = textMessage(2, {
      conversationId: CHAT.id,
      createdAt: new Date(2026, 11, 20, 9).toISOString(),
    });
    const day2b = textMessage(3, {
      conversationId: CHAT.id,
      createdAt: new Date(2026, 11, 20, 10).toISOString(),
    });
    // Newest first, as loaded; the list is drawn bottom-up.
    expect(chatRows([day2b, day2a, day1]).map((row) => row.kind)).toEqual([
      'message',
      'message',
      'day',
      'message',
      'day',
    ]);
    expect(chatRows([])).toEqual([]);
  });
});
