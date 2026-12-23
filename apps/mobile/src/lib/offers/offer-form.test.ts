import { describe, expect, it } from '@jest/globals';
import { SETTINGS } from '@/test-utils/offer-fixtures';
import {
  parseRupeesInput,
  validateAcceptPrice,
  validateCounterPrice,
  validateRangeForm,
} from './offer-form';

const ASKING = 3_500_000; // ₹35,000: the minimum offer (40%) is ₹14,000.

function range(minText: string, maxText: string, message = '', dealAccepted = false) {
  return validateRangeForm({
    minText,
    maxText,
    message,
    askingPaise: ASKING,
    settings: SETTINGS,
    dealAccepted,
  });
}

describe('offer form rules', () => {
  it('reads rupees as typed (₹, commas) in whole rupees only', () => {
    expect(parseRupeesInput('28,000')).toEqual({ ok: true, paise: 2_800_000 });
    expect(parseRupeesInput('₹ 1,25,000')).toEqual({ ok: true, paise: 12_500_000 });
    const decimal = parseRupeesInput('100.50');
    expect(decimal.ok).toBe(false);
    const empty = parseRupeesInput('');
    expect(empty.ok ? null : empty.code).toMatch(/^validation\.price\./);
  });

  it('accepts a range inside the floor and the asking price, with a trimmed note', () => {
    expect(range('28000', '32000', '  Can pick up today  ')).toEqual({
      ok: true,
      value: { minPaise: 2_800_000, maxPaise: 3_200_000, message: 'Can pick up today' },
    });
    // Exactly the floor and exactly the asking price are allowed.
    expect(range('14000', '35000')).toEqual({
      ok: true,
      value: { minPaise: 1_400_000, maxPaise: 3_500_000 },
    });
  });

  it('refuses a minimum below the minimum offer % (not the hidden minimum)', () => {
    expect(range('13999', '20000')).toEqual({
      ok: false,
      errors: { min: 'offer.range_below_minimum' },
    });
  });

  it('refuses a maximum above the asking price', () => {
    expect(range('20000', '35001')).toEqual({
      ok: false,
      errors: { max: 'offer.range_above_asking' },
    });
  });

  it('refuses a minimum above the maximum', () => {
    expect(range('30000', '20000')).toEqual({ ok: false, errors: { max: 'offer.range_invalid' } });
  });

  it('reports unreadable prices per field', () => {
    const result = range('abc', '');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.min).toMatch(/^validation\.price\./);
    expect(result.errors.max).toMatch(/^validation\.price\./);
  });

  it('refuses contact details in the note before a deal, allows them after', () => {
    expect(range('20000', '30000', 'call 98765 43210')).toEqual({
      ok: false,
      errors: { message: 'chat.contact_details_blocked' },
    });
    expect(range('20000', '30000', 'call 98765 43210', true).ok).toBe(true);
  });

  it('refuses a note longer than 500 characters', () => {
    expect(range('20000', '30000', 'a'.repeat(501))).toEqual({
      ok: false,
      errors: { message: 'validation.offer.message_too_long' },
    });
  });

  it('checks a seller counter: above the buyer maximum, at most the asking price', () => {
    const counter = (text: string) =>
      validateCounterPrice({ text, buyerMaxPaise: 3_200_000, askingPaise: ASKING });
    expect(counter('33000')).toEqual({ ok: true, pricePaise: 3_300_000 });
    expect(counter('35000')).toEqual({ ok: true, pricePaise: 3_500_000 });
    expect(counter('32000')).toEqual({ ok: false, code: 'offer.counter_out_of_range' });
    expect(counter('35001')).toEqual({ ok: false, code: 'offer.counter_out_of_range' });
  });

  it('checks the price a seller accepts: inside the buyer range', () => {
    const accept = (text: string) =>
      validateAcceptPrice({ text, minPaise: 2_800_000, maxPaise: 3_200_000 });
    expect(accept('28000')).toEqual({ ok: true, pricePaise: 2_800_000 });
    expect(accept('32000')).toEqual({ ok: true, pricePaise: 3_200_000 });
    expect(accept('27999')).toEqual({ ok: false, code: 'offer.accept_price_out_of_range' });
    expect(accept('32001')).toEqual({ ok: false, code: 'offer.accept_price_out_of_range' });
  });
});

describe('offer form while typing', () => {
  it('flags each price against its own limit before the other one is filled in', () => {
    const minOnly = validateRangeForm({
      minText: '10000',
      maxText: '',
      message: '',
      askingPaise: ASKING,
      settings: SETTINGS,
      dealAccepted: false,
    });
    expect(minOnly.ok ? null : minOnly.errors.min).toBe('offer.range_below_minimum');
    const maxOnly = validateRangeForm({
      minText: '',
      maxText: '40000',
      message: '',
      askingPaise: ASKING,
      settings: SETTINGS,
      dealAccepted: false,
    });
    expect(maxOnly.ok ? null : maxOnly.errors.max).toBe('offer.range_above_asking');
  });
});
