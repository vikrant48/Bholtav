import { z } from 'zod';
import { ValidationMessage, typeError } from './messages.js';

/** Longest raw input accepted, e.g. `+91 (987) 654-3210` with extra spaces. Bounds the work done. */
const MAX_RAW_PHONE_LENGTH = 20;

/**
 * Removed before matching: spaces, hyphens, dots and parentheses people type between digit groups,
 * and the invisible direction marks (LRM/RLM U+200E-U+200F, U+202A-U+202E, U+2066-U+2069) that iOS
 * and Android add around a number copied from Contacts or the dialer.
 */
const SEPARATORS = /[\s\-.()\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/**
 * A 10-digit Indian mobile number (starts with 6-9), optionally prefixed by the trunk `0` or by the
 * country code `91` / `+91` / `0091`. A trunk `0` after the country code (`+91 0...`) is rejected.
 */
const INDIAN_MOBILE_INPUT = /^(?:\+91|0091|91|0)?([6-9]\d{9})$/;

/** The normalized form stored in the database and used for OTP: `+91` followed by 10 digits. */
const E164_INDIAN_MOBILE = /^\+91[6-9]\d{9}$/;

function normalizeTrimmed(trimmed: string): string | null {
  const match = INDIAN_MOBILE_INPUT.exec(trimmed.replace(SEPARATORS, ''));
  const subscriber = match?.[1];
  return subscriber === undefined ? null : `+91${subscriber}`;
}

/**
 * Normalizes an Indian mobile number as typed by a user to E.164 (`+919876543210`), or returns
 * `null` if it is not one. Same rules as `indianMobileSchema`; use it for as-you-type checks.
 */
export function normalizeIndianMobile(input: string): string | null {
  if (input.length > MAX_RAW_PHONE_LENGTH) return null;
  return normalizeTrimmed(input.trim());
}

/**
 * Phone number entered by a user for OTP sign-in (India only, via MSG91). Accepts common ways of
 * writing it (`98765 43210`, `098765-43210`, `+91 98765 43210`, `0091...`) and outputs E.164.
 * Transforms its input, so it converts to JSON Schema in `input` mode only.
 */
export const indianMobileSchema = z
  .string({ error: typeError(ValidationMessage.PhoneRequired, ValidationMessage.PhoneInvalid) })
  .max(MAX_RAW_PHONE_LENGTH, { error: ValidationMessage.PhoneTooLong, abort: true })
  .trim()
  .min(1, { error: ValidationMessage.PhoneRequired, abort: true })
  .transform((value, ctx) => {
    const normalized = normalizeTrimmed(value);
    if (normalized === null) {
      ctx.issues.push({ code: 'custom', input: value, message: ValidationMessage.PhoneInvalid });
      return z.NEVER;
    }
    return normalized;
  });

/**
 * An Indian mobile number that is already normalized (`+919876543210`), for values read from the
 * database or exchanged between servers. Rejects every other spelling.
 */
export const e164IndianMobileSchema = z
  .string({ error: typeError(ValidationMessage.PhoneRequired, ValidationMessage.PhoneInvalid) })
  .regex(E164_INDIAN_MOBILE, { error: ValidationMessage.PhoneInvalid });
