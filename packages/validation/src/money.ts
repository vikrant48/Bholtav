import { CURRENCY } from '@bholtav/shared-types';
import { z } from 'zod';
import { type ValidationMessageKey, ValidationMessage, typeError } from './messages.js';

/** Paise in one rupee. Every amount in Bholtav is an integer number of paise. */
export const PAISE_PER_RUPEE = 100;

/** Lowest listing or offer price: Rs 1. */
export const MIN_PRICE_PAISE = 100;

/**
 * Highest listing or offer price: Rs 10 crore. Larger than a 32-bit integer, so price columns in
 * the database must be BIGINT.
 */
export const MAX_PRICE_PAISE = 10_000_000_000;

/** Longest price string accepted from a form field. Bounds the work done on untrusted input. */
const MAX_PRICE_INPUT_LENGTH = 32;

/** Optional currency prefix: `₹`, `Rs`, `Rs.` or `INR` (any case), then optional spaces. */
const CURRENCY_PREFIX = /^(?:₹|rs\.?|inr)\s*/i;

/** Optional `/-` suffix, as in `Rs. 500/-` (common on Indian price tags). */
const DASH_SUFFIX = /\s*\/-$/;

/**
 * Any amount of money in paise (fees, payments, refunds): a non-negative integer small enough to be
 * exact in a JavaScript number.
 */
export const amountPaiseSchema = z
  .number({ error: ValidationMessage.AmountInvalid })
  .min(0, { error: ValidationMessage.AmountNegative, abort: true })
  .max(Number.MAX_SAFE_INTEGER, { error: ValidationMessage.AmountTooHigh, abort: true })
  .int({ error: ValidationMessage.AmountNotInteger });

/** A listing or offer price in paise: whole rupees only, from MIN_PRICE_PAISE to MAX_PRICE_PAISE. */
export const priceSchema = z
  .number({ error: ValidationMessage.PriceInvalid })
  .min(MIN_PRICE_PAISE, { error: ValidationMessage.PriceTooLow, abort: true })
  .max(MAX_PRICE_PAISE, { error: ValidationMessage.PriceTooHigh, abort: true })
  .int({ error: ValidationMessage.PriceNotInteger, abort: true })
  .multipleOf(PAISE_PER_RUPEE, { error: ValidationMessage.PriceNotWholeRupees });

/** Rupees parsed from form text, or the key of the reason it was rejected. */
function parseRupeesText(text: string): number | ValidationMessageKey {
  if (text.length > MAX_PRICE_INPUT_LENGTH) return ValidationMessage.PriceInvalid;
  const digits = text
    .trim()
    .replace(CURRENCY_PREFIX, '')
    .replace(DASH_SUFFIX, '')
    .replaceAll(',', '');
  if (digits === '') return ValidationMessage.PriceRequired;
  if (/^\d+$/.test(digits)) return Number(digits);
  if (/^\d*\.\d*$/.test(digits) && /\d/.test(digits)) return ValidationMessage.PriceNotWholeRupees;
  return ValidationMessage.PriceInvalid;
}

/**
 * A price typed by a user, in rupees: a number (`12500`) or text such as `12,500`, `1,25,000`,
 * `₹ 1,25,000`, `Rs. 999` or `INR 50`. Whole rupees only. Outputs paise, checked like `priceSchema`.
 * In JSON Schema, `input` mode describes the number-or-string field and `output` mode the paise.
 */
export const priceInputRupeesSchema = z
  .union([z.number(), z.string()], {
    error: typeError(ValidationMessage.PriceRequired, ValidationMessage.PriceInvalid),
  })
  .transform((value, ctx) => {
    const rupees = typeof value === 'number' ? value : parseRupeesText(value);
    if (typeof rupees === 'string') {
      ctx.issues.push({ code: 'custom', input: value, message: rupees });
      return z.NEVER;
    }
    if (!Number.isInteger(rupees)) {
      ctx.issues.push({
        code: 'custom',
        input: value,
        message: ValidationMessage.PriceNotWholeRupees,
      });
      return z.NEVER;
    }
    // Checked before multiplying so a huge number reports "too high" rather than overflowing.
    if (rupees > MAX_PRICE_PAISE / PAISE_PER_RUPEE) {
      ctx.issues.push({ code: 'custom', input: value, message: ValidationMessage.PriceTooHigh });
      return z.NEVER;
    }
    return rupees * PAISE_PER_RUPEE;
  })
  .pipe(priceSchema);

/**
 * Converts whole rupees to paise. Throws a RangeError for anything that is not a whole,
 * non-negative amount that stays exact in paise, so a bad value can never reach a payment silently.
 */
export function rupeesToPaise(rupees: number): number {
  const paise = rupees * PAISE_PER_RUPEE;
  if (!Number.isSafeInteger(rupees) || rupees < 0 || !Number.isSafeInteger(paise)) {
    throw new RangeError(`Expected a whole, non-negative number of rupees, got ${String(rupees)}`);
  }
  return withoutNegativeZero(paise);
}

/** Turns -0 (e.g. from `0 * -1`) into 0, so it never shows up as a negative amount. */
function withoutNegativeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function assertPaise(paise: number): void {
  if (!Number.isSafeInteger(paise)) {
    throw new RangeError(`Expected an integer amount in paise, got ${String(paise)}`);
  }
}

/** Converts paise to rupees (may be fractional, e.g. 150 -> 1.5). Throws a RangeError for non-integer paise. */
export function paiseToRupees(paise: number): number {
  assertPaise(paise);
  return withoutNegativeZero(paise / PAISE_PER_RUPEE);
}

/** Locales the UI is translated into. */
export type InrLocale = 'en-IN' | 'hi-IN';

// Creating an Intl.NumberFormat is slow (notably on Hermes), so reuse one per locale and precision.
const formatters = new Map<string, Intl.NumberFormat>();

function inrFormatter(locale: InrLocale, fractionDigits: 0 | 2): Intl.NumberFormat {
  const key = `${locale}:${String(fractionDigits)}`;
  let formatter = formatters.get(key);
  if (formatter === undefined) {
    formatter = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: CURRENCY,
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    });
    formatters.set(key, formatter);
  }
  return formatter;
}

/**
 * Formats an amount in paise for display with Indian digit grouping: `₹1,25,000` for whole rupees,
 * `₹1,250.50` otherwise. Throws a RangeError for non-integer paise.
 */
export function formatInr(paise: number, locale: InrLocale = 'en-IN'): string {
  assertPaise(paise);
  const fractionDigits = paise % PAISE_PER_RUPEE === 0 ? 0 : 2;
  // Intl prints -0 as '-₹0'.
  return inrFormatter(locale, fractionDigits).format(withoutNegativeZero(paise) / PAISE_PER_RUPEE);
}
