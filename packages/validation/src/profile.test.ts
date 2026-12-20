import { describe, expect, it } from 'vitest';
import { ValidationMessage } from './messages.js';
import { displayNameSchema, updateProfileSchema } from './profile.js';

const valid = {
  displayName: '  Priya Sharma ',
  defaultLocation: { lat: 19.1364, lng: 72.8296 },
  defaultLocality: 'Andheri West, Mumbai',
  preferredLanguage: 'hi',
};

describe('updateProfileSchema', () => {
  it('trims the name and accepts a location', () => {
    expect(updateProfileSchema.parse(valid)).toEqual({ ...valid, displayName: 'Priya Sharma' });
  });

  it('allows clearing the location', () => {
    expect(
      updateProfileSchema.parse({ ...valid, defaultLocation: null, defaultLocality: null })
        .defaultLocation,
    ).toBeNull();
  });

  it('rejects unsupported languages, bad coordinates and unknown keys', () => {
    expect(updateProfileSchema.safeParse({ ...valid, preferredLanguage: 'fr' }).success).toBe(
      false,
    );
    expect(
      updateProfileSchema.safeParse({ ...valid, defaultLocation: { lat: 120, lng: 0 } }).success,
    ).toBe(false);
    expect(updateProfileSchema.safeParse({ ...valid, avatarKey: 'x' }).success).toBe(false);
  });
});

describe('displayNameSchema', () => {
  it('requires a name of at most 60 characters (Hindi counts per character)', () => {
    expect(displayNameSchema.parse('राहुल वर्मा')).toBe('राहुल वर्मा');
    expect(displayNameSchema.safeParse('   ').error?.issues[0]?.message).toBe(
      ValidationMessage.DisplayNameRequired,
    );
    expect(displayNameSchema.safeParse('x'.repeat(61)).error?.issues[0]?.message).toBe(
      ValidationMessage.DisplayNameTooLong,
    );
  });
});
