import { describe, expect, it } from 'vitest';
import { ValidationMessage } from './messages.js';
import { e164IndianMobileSchema, indianMobileSchema, normalizeIndianMobile } from './phone.js';

const E164 = '+919876543210';

describe('indianMobileSchema', () => {
  it.each([
    ['9876543210', E164],
    ['6000000000', '+916000000000'],
    ['7999999999', '+917999999999'],
    ['8123456789', '+918123456789'],
    ['09876543210', E164],
    ['919876543210', E164],
    ['+919876543210', E164],
    ['00919876543210', E164],
    ['+91 98765 43210', E164],
    ['+91-98765-43210', E164],
    ['(+91) 98765.43210', E164],
    ['098765 43210', E164],
    ['  9876543210  ', E164],
    ['\t+91 (987) 654-3210\n', E164],
    ['+ 91 98765 43210', E164],
    // 10 digits that begin with "91" are a subscriber number, not a country code.
    ['9198765432', '+919198765432'],
  ])('normalizes %j to %s', (input, expected) => {
    expect(indianMobileSchema.parse(input)).toBe(expected);
    expect(normalizeIndianMobile(input)).toBe(expected);
  });

  it.each([
    ['5876543210', 'starts with 5'],
    ['0123456789', 'starts with 0 and has only 9 digits after it'],
    ['1234567890', 'starts with 1'],
    ['+910987654321', 'trunk 0 after the country code'],
    ['+91 0 9876543210', 'trunk 0 after the country code, spaced'],
    ['91 09876543210', 'trunk 0 after 91'],
    ['987654321', 'too short'],
    ['98765432100', 'too long'],
    ['+14155552671', 'other country code'],
    ['+9209876543210', 'other country code'],
    ['01124567890', 'Delhi landline'],
    ['022 2345 6789', 'Mumbai landline'],
    ['98765abcde', 'letters'],
    ['९८७६५४३२१०', 'Devanagari digits'],
    ['9876543210#', 'symbol'],
    ['+919876543210+', 'trailing plus'],
  ])('rejects %j (%s) with PhoneInvalid', (input) => {
    const result = indianMobileSchema.safeParse(input);
    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      ValidationMessage.PhoneInvalid,
    ]);
    expect(normalizeIndianMobile(input)).toBeNull();
  });

  it.each([[''], ['   '], [undefined]])('reports PhoneRequired for %j', (input) => {
    expect(indianMobileSchema.safeParse(input).error?.issues[0]?.message).toBe(
      ValidationMessage.PhoneRequired,
    );
  });

  it.each([[9876543210], [null], [{}], [true]])(
    'reports PhoneInvalid for non-string %j',
    (input) => {
      expect(indianMobileSchema.safeParse(input).error?.issues[0]?.message).toBe(
        ValidationMessage.PhoneInvalid,
      );
    },
  );

  // iOS Contacts wraps a copied number in U+202D…U+202C; other apps use LRE/PDF, LRM or isolates.
  it.each([
    ['LRO/PDF (iOS Contacts)', '\u202d+91 98765 43210\u202c'],
    ['LRE/PDF', '\u202a+91 98765 43210\u202c'],
    ['leading LRM', '\u200e+91 98765 43210'],
    ['RLM', '98765\u200f43210'],
    ['LRI/PDI isolates', '\u2066098765-43210\u2069'],
    ['marks plus the longest separated form', '\u202d+91 (987) 654-3210\u202c'],
  ])('accepts a pasted number with invisible direction marks (%s)', (_name, input) => {
    expect(indianMobileSchema.parse(input)).toBe(E164);
    expect(normalizeIndianMobile(input)).toBe(E164);
  });

  it('does not treat other invisible characters as separators', () => {
    // Zero-width space/joiner are not direction marks; they are not stripped.
    expect(indianMobileSchema.safeParse('98765\u200b43210').success).toBe(false);
    expect(normalizeIndianMobile('98765\u200d43210')).toBeNull();
  });

  it('rejects raw input over 20 characters before normalizing it', () => {
    const exactly20 = '  +91 98765 43210   ';
    expect(exactly20).toHaveLength(20);
    expect(indianMobileSchema.parse(exactly20)).toBe(E164);

    const tooLong = `${exactly20} `;
    const result = indianMobileSchema.safeParse(tooLong);
    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      ValidationMessage.PhoneTooLong,
    ]);
    expect(normalizeIndianMobile(tooLong)).toBeNull();
    expect(indianMobileSchema.safeParse('9'.repeat(10_000)).error?.issues[0]?.message).toBe(
      ValidationMessage.PhoneTooLong,
    );
  });

  it('converts to JSON Schema in input mode', () => {
    expect(indianMobileSchema['~standard'].jsonSchema.input({ target: 'openapi-3.0' })).toEqual({
      type: 'string',
      minLength: 1,
      maxLength: 20,
    });
  });
});

describe('e164IndianMobileSchema', () => {
  it('accepts only the normalized form', () => {
    expect(e164IndianMobileSchema.parse(E164)).toBe(E164);
  });

  it.each([
    ['9876543210'],
    ['+91 9876543210'],
    ['919876543210'],
    ['+915876543210'],
    ['+9198765432101'],
    [''],
  ])('rejects %j with PhoneInvalid', (input) => {
    expect(e164IndianMobileSchema.safeParse(input).error?.issues[0]?.message).toBe(
      ValidationMessage.PhoneInvalid,
    );
  });

  it('reports PhoneRequired for a missing value', () => {
    expect(e164IndianMobileSchema.safeParse(undefined).error?.issues[0]?.message).toBe(
      ValidationMessage.PhoneRequired,
    );
  });
});
