import { createTranslator } from '@bholtav/i18n';
import { describe, expect, it } from 'vitest';
import { makeChatMessage } from '@/test-utils/chat';
import {
  ASKING_PAISE,
  COUNTER_ID,
  makeChatOffer,
  makeNegotiation,
  makeOfferMessage,
  makeOfferView,
  makeSettings,
  RESERVATION_ID,
} from '@/test-utils/offers';
import { webCatalogs } from '@/lib/i18n/catalogs';
import type { I18nContextValue } from '@/lib/i18n/I18nProvider';
import {
  applyNegotiationToMessages,
  applyNegotiationToOffer,
  countOpenOffersByListing,
  durationText,
  latestNegotiationId,
  newerNegotiation,
  offerCardAmount,
  readPrice,
  reservationBanner,
  validateRangeForm,
  validateSellerPrice,
} from './offers';

const translate = createTranslator('en', webCatalogs);
const t: I18nContextValue['t'] = (key, params) => translate(key, params);

const settings = makeSettings();

function range(
  minText: string,
  maxText: string,
  extra: Partial<Parameters<typeof validateRangeForm>[0]> = {},
) {
  return validateRangeForm({
    minText,
    maxText,
    message: '',
    askingPaise: ASKING_PAISE,
    settings,
    dealAccepted: false,
    ...extra,
  });
}

describe('readPrice', () => {
  it('reads rupees and refuses empty or broken amounts', () => {
    expect(readPrice('25,000')).toEqual({ ok: true, paise: 2_500_000 });
    expect(readPrice('₹ 14000')).toEqual({ ok: true, paise: 1_400_000 });
    expect(readPrice('')).toEqual({ ok: false, key: 'validation.price.required' });
    expect(readPrice('12.5').ok).toBe(false);
  });
});

describe('validateRangeForm', () => {
  it('accepts a range from the 40% floor up to the asking price', () => {
    expect(range('14000', '35000')).toEqual({
      ok: true,
      value: { minPaise: 1_400_000, maxPaise: 3_500_000 },
    });
  });

  it('refuses a minimum below the floor (40% of the asking price, rounded up)', () => {
    const result = range('13999', '30000');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.min).toBe('offer.range_below_minimum');
    // A different setting moves the floor.
    expect(range('13999', '30000', { settings: makeSettings({ minOfferPercent: 30 }) }).ok).toBe(
      true,
    );
  });

  it('refuses a maximum above the asking price and a minimum above the maximum', () => {
    const above = range('20000', '35001');
    expect(!above.ok && above.errors.max).toBe('offer.range_above_asking');
    const inverted = range('30000', '20000');
    expect(!inverted.ok && inverted.errors.max).toBe('offer.range_invalid');
  });

  it('falls back to the offer state floor while the settings load', () => {
    const noSettings = { settings: null, floorPaise: 1_400_000 };
    const low = range('13000', '30000', noSettings);
    expect(!low.ok && low.errors.min).toBe('offer.range_below_minimum');
    expect(range('14000', '30000', noSettings).ok).toBe(true);
    const above = range('14000', '36000', noSettings);
    expect(!above.ok && above.errors.max).toBe('offer.range_above_asking');
  });

  it('requires both prices', () => {
    const result = range('', '30000');
    expect(!result.ok && result.errors.min).toBe('validation.price.required');
  });

  it('trims the note, and blocks contact details until a deal is accepted', () => {
    expect(range('20000', '30000', { message: '  Can pick up today  ' })).toEqual({
      ok: true,
      value: { minPaise: 2_000_000, maxPaise: 3_000_000, message: 'Can pick up today' },
    });
    const blocked = range('20000', '30000', { message: 'Call 98765 43210' });
    expect(!blocked.ok && blocked.errors.message).toBe('chat.contact_blocked');
    expect(range('20000', '30000', { message: 'Call 98765 43210', dealAccepted: true }).ok).toBe(
      true,
    );
    const long = range('20000', '30000', { message: 'x'.repeat(501) });
    expect(!long.ok && long.errors.message).toBe('validation.offer.message_too_long');
  });
});

describe('validateSellerPrice', () => {
  const base = { minPaise: 3_000_000, maxPaise: 3_200_000, askingPaise: ASKING_PAISE };

  it('accepts only a price inside the buyer range', () => {
    expect(validateSellerPrice({ ...base, mode: 'accept', text: '31000' })).toEqual({
      ok: true,
      paise: 3_100_000,
    });
    expect(validateSellerPrice({ ...base, mode: 'accept', text: '29999' })).toEqual({
      ok: false,
      key: 'offer.accept_price_out_of_range',
    });
    expect(validateSellerPrice({ ...base, mode: 'accept', text: '32001' }).ok).toBe(false);
  });

  it('counters only above the buyer maximum and at most the asking price', () => {
    expect(validateSellerPrice({ ...base, mode: 'counter', text: '32000' })).toEqual({
      ok: false,
      key: 'offer.counter_out_of_range',
    });
    expect(validateSellerPrice({ ...base, mode: 'counter', text: '32001' }).ok).toBe(true);
    expect(validateSellerPrice({ ...base, mode: 'counter', text: '35000' }).ok).toBe(true);
    expect(validateSellerPrice({ ...base, mode: 'counter', text: '35001' }).ok).toBe(false);
  });
});

describe('card texts', () => {
  it('shows a range or a counter price', () => {
    expect(offerCardAmount(makeChatOffer(), 'en', t)).toBe('Offer: ₹30,000 – ₹32,000');
    expect(
      offerCardAmount(
        makeChatOffer({
          kind: 'seller_counter',
          minPaise: null,
          maxPaise: null,
          pricePaise: 3_400_000,
        }),
        'en',
        t,
      ),
    ).toBe('Counter offer: ₹34,000');
  });

  it('says how long is left', () => {
    const now = Date.parse('2026-12-22T10:00:00.000Z');
    expect(durationText('2026-12-23T07:20:30.000Z', now, t)).toBe('21 h 20 min');
    expect(durationText('2026-12-22T10:12:00.000Z', now, t)).toBe('12 min');
    expect(durationText('2026-12-22T10:00:30.000Z', now, t)).toBe('less than a minute');
    expect(durationText('2026-12-22T09:00:00.000Z', now, t)).toBe('less than a minute');
  });
});

describe('applyNegotiationToOffer', () => {
  it('takes the live status, deadline and actions of the pending offer', () => {
    const negotiation = makeNegotiation({
      role: 'seller',
      isBackup: true,
      allowedActions: ['counter', 'decline'],
      expiresAt: '2099-12-23T12:00:00.000Z',
    });
    const card = applyNegotiationToOffer(makeChatOffer(), negotiation);
    expect(card).toMatchObject({
      status: 'pending',
      isBackup: true,
      allowedActions: ['counter', 'decline'],
      expiresAt: '2099-12-23T12:00:00.000Z',
    });
  });

  it('clears actions, deadline and backup flag once the offer is no longer pending', () => {
    const negotiation = makeNegotiation({
      status: 'accepted',
      agreedPricePaise: 3_100_000,
      isBackup: false,
      expiresAt: null,
      offers: [makeOfferView({ status: 'accepted', acceptedPricePaise: 3_100_000 })],
      allowedActions: [],
    });
    expect(applyNegotiationToOffer(makeChatOffer({ isBackup: true }), negotiation)).toMatchObject({
      status: 'accepted',
      acceptedPricePaise: 3_100_000,
      negotiationStatus: 'accepted',
      expiresAt: null,
      isBackup: false,
      allowedActions: [],
    });
  });

  it('marks an automatic decline for the seller only', () => {
    const declined = {
      status: 'declined' as const,
      closedReason: 'declined' as const,
      expiresAt: null,
      offers: [makeOfferView({ status: 'declined' })],
      allowedActions: [],
    };
    const seller = makeNegotiation({ ...declined, role: 'seller', declinedAutomatically: true });
    expect(applyNegotiationToOffer(makeChatOffer(), seller).declinedAutomatically).toBe(true);
    // A buyer view never says so (and the API never sends it to buyers).
    const buyer = makeNegotiation({ ...declined, role: 'buyer', declinedAutomatically: true });
    expect(applyNegotiationToOffer(makeChatOffer(), buyer).declinedAutomatically).toBe(false);
  });

  it('leaves cards of other negotiations and unknown offers alone', () => {
    const card = makeChatOffer({ offerId: COUNTER_ID });
    expect(applyNegotiationToOffer(card, makeNegotiation())).toBe(card);
    const other = makeChatOffer({ negotiationId: '0193b3a0-7c1e-7d2a-9f00-00000000e009' });
    expect(applyNegotiationToOffer(other, makeNegotiation())).toBe(other);
  });
});

describe('applyNegotiationToMessages / latestNegotiationId', () => {
  it('updates the cards of the negotiation only', () => {
    const text = makeChatMessage();
    const card = makeOfferMessage();
    const next = applyNegotiationToMessages(
      [text, card],
      makeNegotiation({
        status: 'withdrawn',
        expiresAt: null,
        offers: [makeOfferView({ status: 'withdrawn' })],
        allowedActions: [],
      }),
    );
    expect(next[0]).toBe(text);
    expect(next[1]?.offer?.status).toBe('withdrawn');
  });

  it('finds the newest card', () => {
    const newer = makeOfferMessage({ negotiationId: '0193b3a0-7c1e-7d2a-9f00-00000000e002' });
    expect(latestNegotiationId([makeOfferMessage(), newer, makeChatMessage()])).toBe(
      '0193b3a0-7c1e-7d2a-9f00-00000000e002',
    );
    expect(latestNegotiationId([makeChatMessage()])).toBeNull();
  });
});

describe('newerNegotiation', () => {
  it('keeps the latest state of the same negotiation and the newest negotiation', () => {
    const old = makeNegotiation({ updatedAt: '2026-12-22T10:05:00.000Z' });
    const stale = makeNegotiation({ updatedAt: '2026-12-22T10:01:00.000Z' });
    expect(newerNegotiation(old, stale)).toBe(old);
    expect(newerNegotiation(stale, old)).toBe(old);
    const second = makeNegotiation({
      id: '0193b3a0-7c1e-7d2a-9f00-00000000e002',
      createdAt: '2026-12-23T10:00:00.000Z',
    });
    expect(newerNegotiation(old, second)).toBe(second);
    expect(newerNegotiation(second, old)).toBe(second);
    expect(newerNegotiation(null, old)).toBe(old);
  });
});

describe('reservationBanner', () => {
  const reservation = {
    id: RESERVATION_ID,
    status: 'active' as const,
    expiresAt: '2099-12-23T10:00:00.000Z',
    endedAt: null,
  };

  it('shows the active reservation to its buyer and to the seller', () => {
    const accepted = { status: 'accepted' as const, reservation, expiresAt: null };
    expect(reservationBanner(makeNegotiation(accepted))).toEqual({
      kind: 'for_you',
      reservationId: RESERVATION_ID,
      expiresAt: reservation.expiresAt,
    });
    expect(reservationBanner(makeNegotiation({ ...accepted, role: 'seller' }))?.kind).toBe(
      'seller',
    );
  });

  it('shows nothing once the reservation ended, and the backup note to backup buyers', () => {
    expect(
      reservationBanner(
        makeNegotiation({
          status: 'accepted',
          reservation: { ...reservation, status: 'cancelled', endedAt: '2026-12-22T11:00:00Z' },
        }),
      ),
    ).toBeNull();
    expect(reservationBanner(makeNegotiation({ isBackup: true }))).toEqual({ kind: 'backup' });
    expect(reservationBanner(makeNegotiation({ isBackup: true, role: 'seller' }))).toBeNull();
    expect(reservationBanner(null)).toBeNull();
  });
});

describe('countOpenOffersByListing', () => {
  it('counts open negotiations per listing', () => {
    const counts = countOpenOffersByListing([
      { listingId: 'a', status: 'awaiting_seller' },
      { listingId: 'a', status: 'awaiting_buyer' },
      { listingId: 'b', status: 'awaiting_seller' },
      { listingId: 'b', status: 'declined' },
    ]);
    expect(counts.get('a')).toBe(2);
    expect(counts.get('b')).toBe(1);
  });
});
