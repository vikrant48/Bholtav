import { describe, expect, it } from 'vitest';
import { ValidationMessage } from './messages.js';
import {
  amountPaiseSchema,
  formatInr,
  MAX_PRICE_PAISE,
  MIN_PRICE_PAISE,
  PAISE_PER_RUPEE,
  paiseToRupees,
  priceInputRupeesSchema,
  priceSchema,
  rupeesToPaise,
} from './money.js';

function messagesOf(result: { error?: { issues: { message: string }[] } }): string[] | undefined {
  return result.error?.issues.map((issue) => issue.message);
}

describe('constants', () => {
  it('match the brief: Rs 1 to Rs 10 crore in paise', () => {
    expect(PAISE_PER_RUPEE).toBe(100);
    expect(MIN_PRICE_PAISE).toBe(1 * PAISE_PER_RUPEE);
    expect(MAX_PRICE_PAISE).toBe(10 * 1_00_00_000 * PAISE_PER_RUPEE);
    // Does not fit a 32-bit integer: the database column must be BIGINT.
    expect(MAX_PRICE_PAISE).toBeGreaterThan(2 ** 31 - 1);
  });
});

describe('amountPaiseSchema', () => {
  it.each([[0], [1], [99], [MAX_PRICE_PAISE * 10], [Number.MAX_SAFE_INTEGER]])(
    'accepts %d',
    (value) => {
      expect(amountPaiseSchema.parse(value)).toBe(value);
    },
  );

  it.each([
    [-1, ValidationMessage.AmountNegative],
    [-0.5, ValidationMessage.AmountNegative],
    [1.5, ValidationMessage.AmountNotInteger],
    [Number.MAX_SAFE_INTEGER + 1, ValidationMessage.AmountTooHigh],
    [1e22, ValidationMessage.AmountTooHigh],
    [Number.NaN, ValidationMessage.AmountInvalid],
    [Number.POSITIVE_INFINITY, ValidationMessage.AmountInvalid],
    ['100', ValidationMessage.AmountInvalid],
    [undefined, ValidationMessage.AmountInvalid],
  ])('rejects %j with %s', (value, message) => {
    expect(messagesOf(amountPaiseSchema.safeParse(value))).toEqual([message]);
  });
});

describe('priceSchema', () => {
  it.each([[100], [200], [12_500_00], [MAX_PRICE_PAISE]])('accepts %d paise', (value) => {
    expect(priceSchema.parse(value)).toBe(value);
  });

  it.each([
    [0, ValidationMessage.PriceTooLow],
    [-100, ValidationMessage.PriceTooLow],
    [99, ValidationMessage.PriceTooLow],
    [101, ValidationMessage.PriceNotWholeRupees],
    [150, ValidationMessage.PriceNotWholeRupees],
    [100.5, ValidationMessage.PriceNotInteger],
    [MAX_PRICE_PAISE + 100, ValidationMessage.PriceTooHigh],
    [MAX_PRICE_PAISE + 1, ValidationMessage.PriceTooHigh],
    [1e22, ValidationMessage.PriceTooHigh],
    [Number.NaN, ValidationMessage.PriceInvalid],
    [Number.POSITIVE_INFINITY, ValidationMessage.PriceInvalid],
    ['10000', ValidationMessage.PriceInvalid],
    [null, ValidationMessage.PriceInvalid],
  ])('rejects %j with %s', (value, message) => {
    expect(messagesOf(priceSchema.safeParse(value))).toEqual([message]);
  });

  it('converts to OpenAPI 3.0 as a bounded integer', () => {
    expect(priceSchema['~standard'].jsonSchema.output({ target: 'openapi-3.0' })).toEqual({
      type: 'integer',
      minimum: MIN_PRICE_PAISE,
      maximum: MAX_PRICE_PAISE,
      multipleOf: PAISE_PER_RUPEE,
    });
  });
});

describe('priceInputRupeesSchema', () => {
  it.each([
    [12500, 12_500_00],
    [1, 100],
    [100_000_000, MAX_PRICE_PAISE],
    ['12500', 12_500_00],
    ['12,500', 12_500_00],
    ['1,25,000', 1_25_000_00],
    ['125,000', 1_25_000_00],
    ['1,2,5,000', 1_25_000_00],
    ['₹ 1,25,000', 1_25_000_00],
    ['₹1,25,000', 1_25_000_00],
    ['Rs. 999', 999_00],
    ['rs 999', 999_00],
    ['Rs999', 999_00],
    ['INR 50', 50_00],
    ['inr50', 50_00],
    ['  ₹ 500/-  ', 500_00],
    ['Rs. 500 /-', 500_00],
    ['007', 7_00],
    ['10,00,00,000', MAX_PRICE_PAISE],
  ])('parses %j to %d paise', (input, expected) => {
    expect(priceInputRupeesSchema.parse(input)).toBe(expected);
  });

  it.each([
    ['', ValidationMessage.PriceRequired],
    ['   ', ValidationMessage.PriceRequired],
    ['₹', ValidationMessage.PriceRequired],
    [undefined, ValidationMessage.PriceRequired],
    ['10.50', ValidationMessage.PriceNotWholeRupees],
    ['10.00', ValidationMessage.PriceNotWholeRupees],
    ['10.', ValidationMessage.PriceNotWholeRupees],
    ['.5', ValidationMessage.PriceNotWholeRupees],
    ['1,250.50', ValidationMessage.PriceNotWholeRupees],
    [10.5, ValidationMessage.PriceNotWholeRupees],
    ['-500', ValidationMessage.PriceInvalid],
    ['abc', ValidationMessage.PriceInvalid],
    ['12k', ValidationMessage.PriceInvalid],
    ['1e3', ValidationMessage.PriceInvalid],
    ['0x10', ValidationMessage.PriceInvalid],
    ['12 500', ValidationMessage.PriceInvalid],
    ['$ 500', ValidationMessage.PriceInvalid],
    ['500 ₹', ValidationMessage.PriceInvalid],
    ['.', ValidationMessage.PriceInvalid],
    ['1'.repeat(33), ValidationMessage.PriceInvalid],
    [true, ValidationMessage.PriceInvalid],
    [null, ValidationMessage.PriceInvalid],
    [Number.NaN, ValidationMessage.PriceInvalid],
    [Number.POSITIVE_INFINITY, ValidationMessage.PriceInvalid],
    [0, ValidationMessage.PriceTooLow],
    ['0', ValidationMessage.PriceTooLow],
    [-5, ValidationMessage.PriceTooLow],
    [100_000_001, ValidationMessage.PriceTooHigh],
    ['10,00,00,001', ValidationMessage.PriceTooHigh],
    ['9'.repeat(32), ValidationMessage.PriceTooHigh],
    [Number.MAX_VALUE, ValidationMessage.PriceTooHigh],
  ])('rejects %j with %s', (input, message) => {
    expect(messagesOf(priceInputRupeesSchema.safeParse(input))).toEqual([message]);
  });

  it('converts to JSON Schema in input mode', () => {
    expect(priceInputRupeesSchema['~standard'].jsonSchema.input({ target: 'openapi-3.0' })).toEqual(
      {
        anyOf: [{ type: 'number' }, { type: 'string' }],
      },
    );
  });

  it('converts to JSON Schema in output mode as the price in paise', () => {
    expect(
      priceInputRupeesSchema['~standard'].jsonSchema.output({ target: 'openapi-3.0' }),
    ).toEqual({
      type: 'integer',
      minimum: MIN_PRICE_PAISE,
      maximum: MAX_PRICE_PAISE,
      multipleOf: PAISE_PER_RUPEE,
    });
  });
});

describe('rupeesToPaise / paiseToRupees', () => {
  it.each([
    [0, 0],
    [1, 100],
    [12500, 1_250_000],
  ])('%d rupees = %d paise', (rupees, paise) => {
    expect(rupeesToPaise(rupees)).toBe(paise);
    expect(paiseToRupees(paise)).toBe(rupees);
  });

  it('never returns -0', () => {
    expect(Object.is(rupeesToPaise(-0), 0)).toBe(true);
    expect(Object.is(paiseToRupees(-0), 0)).toBe(true);
  });

  it('keeps paise in fractional rupees', () => {
    expect(paiseToRupees(150)).toBe(1.5);
    expect(paiseToRupees(-250)).toBe(-2.5);
  });

  it.each([[1.5], [-1], [Number.NaN], [Number.POSITIVE_INFINITY], [Number.MAX_SAFE_INTEGER]])(
    'rupeesToPaise(%d) throws a RangeError',
    (rupees) => {
      expect(() => rupeesToPaise(rupees)).toThrow(RangeError);
    },
  );

  it.each([[1.5], [Number.NaN], [2 ** 53]])('paiseToRupees(%d) throws a RangeError', (paise) => {
    expect(() => paiseToRupees(paise)).toThrow(RangeError);
  });
});

describe('formatInr', () => {
  it.each([
    [12_500_000, '₹1,25,000'],
    [100, '₹1'],
    [0, '₹0'],
    [125_050, '₹1,250.50'],
    [5, '₹0.05'],
    [MAX_PRICE_PAISE, '₹10,00,00,000'],
    [-125_000, '-₹1,250'],
  ])('formats %d paise as %s in en-IN', (paise, expected) => {
    expect(formatInr(paise)).toBe(expected);
    expect(formatInr(paise, 'en-IN')).toBe(expected);
  });

  it('uses Indian grouping in Hindi too', () => {
    expect(formatInr(12_500_000, 'hi-IN')).toContain('1,25,000');
    expect(formatInr(12_500_000, 'hi-IN')).toContain('₹');
    expect(formatInr(125_050, 'hi-IN')).toContain('1,250.50');
  });

  it('throws a RangeError for non-integer paise', () => {
    expect(() => formatInr(1.5)).toThrow(RangeError);
  });

  it('formats -0 (e.g. 0 * -1) as zero, not a negative amount', () => {
    expect(formatInr(-0)).toBe('₹0');
    expect(formatInr(-0, 'hi-IN')).toBe(formatInr(0, 'hi-IN'));
    expect(formatInr(-0, 'hi-IN')).not.toContain('-');
  });
});
