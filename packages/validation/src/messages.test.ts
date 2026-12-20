import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  isValidationMessageKey,
  ValidationMessage,
  type ValidationMessageKey,
} from './messages.js';

describe('ValidationMessage', () => {
  const keys = Object.values(ValidationMessage);

  it('has unique keys', () => {
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('uses dotted lowercase keys, never English sentences', () => {
    for (const key of keys) {
      expect(key).toMatch(/^validation(\.[a-z]+(_[a-z]+)*)+$/);
    }
  });

  it('exposes the union of keys as a type', () => {
    expectTypeOf(ValidationMessage.PhoneInvalid).toEqualTypeOf<'validation.phone.invalid'>();
    expectTypeOf<'validation.phone.invalid'>().toExtend<ValidationMessageKey>();
  });
});

describe('isValidationMessageKey', () => {
  it('recognizes our keys only', () => {
    expect(isValidationMessageKey(ValidationMessage.CursorInvalid)).toBe(true);
    expect(isValidationMessageKey('Invalid input: expected string, received number')).toBe(false);
    expect(isValidationMessageKey('validation.unknown')).toBe(false);
  });
});
