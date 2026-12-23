import { describe, expect, it } from '@jest/globals';
import { createTranslator } from '@bholtav/i18n';
import { appCatalogs } from '@/lib/i18n/catalogs';
import type { I18n } from '@/lib/i18n/i18n-context';
import { chatOffer, counterOffer } from '@/test-utils/offer-fixtures';
import {
  offerActionLabel,
  offerCardAmount,
  offerCardStatus,
  timeLeftText,
  visibleOfferActions,
} from './format';

const t: I18n['t'] = createTranslator('en', appCatalogs);
const NOW = Date.parse('2026-12-20T10:00:00.000Z');

describe('offer format', () => {
  it('shows the buyer range or the seller counter', () => {
    expect(offerCardAmount(chatOffer(), t, 'en')).toBe('Offer: ₹28,000 – ₹32,000');
    expect(offerCardAmount(counterOffer(), t, 'en')).toBe('Counter offer: ₹33,000');
  });

  it('shows the status, with the agreed price once accepted', () => {
    expect(offerCardStatus(chatOffer(), t, 'en')).toBe('Waiting for a reply');
    expect(offerCardStatus(chatOffer({ status: 'declined' }), t, 'en')).toBe('Declined');
    expect(
      offerCardStatus(chatOffer({ status: 'accepted', acceptedPricePaise: 3_000_000 }), t, 'en'),
    ).toBe('Accepted at ₹30,000');
  });

  it('labels a buyer counter "Counter back"', () => {
    expect(t(offerActionLabel('counter', 'buyer'))).toBe('Counter back');
    expect(t(offerActionLabel('counter', 'seller'))).toBe('Counter');
    expect(t(offerActionLabel('withdraw', 'buyer'))).toBe('Withdraw');
  });

  it('shows exactly the allowed actions, in a fixed order, and none once expired', () => {
    const offer = chatOffer({
      allowedActions: ['decline', 'accept', 'counter'],
      expiresAt: '2026-12-20T12:00:00.000Z',
    });
    expect(visibleOfferActions(offer, NOW)).toEqual(['accept', 'counter', 'decline']);
    expect(visibleOfferActions(chatOffer({ allowedActions: [] }), NOW)).toEqual([]);
    expect(visibleOfferActions(offer, Date.parse('2026-12-20T12:00:00.000Z'))).toEqual([]);
  });

  it('shows the time left in hours and minutes', () => {
    expect(timeLeftText('2026-12-21T09:30:00.000Z', NOW, t)).toBe('23 h 30 min');
    expect(timeLeftText('2026-12-20T10:12:30.000Z', NOW, t)).toBe('12 min');
    expect(timeLeftText('2026-12-20T10:00:20.000Z', NOW, t)).toBe('less than a minute');
    expect(timeLeftText('2026-12-20T09:00:00.000Z', NOW, t)).toBe('less than a minute');
  });
});
