import { describe, expect, it } from 'vitest';
import { readApiError } from './api-errors.js';
import { en } from './en.js';

const known = (key: string): boolean => Object.hasOwn(en, key);

describe('readApiError', () => {
  it('reads validation errors per field', () => {
    const info = readApiError(
      {
        statusCode: 400,
        error: 'Bad Request',
        message: 'validation.invalid',
        issues: [
          { path: ['phone'], message: 'validation.phone.invalid' },
          { path: ['device', 'installationId'], message: 'Some zod text' },
        ],
      },
      known,
    );
    expect(info.key).toBe('validation.phone.invalid');
    expect(info.fields).toEqual({
      phone: 'validation.phone.invalid',
      'device.installationId': 'validation.invalid',
    });
  });

  it('reads the end of a suspension', () => {
    const until = '2027-01-31T00:00:00.000Z';
    expect(
      readApiError(
        { statusCode: 403, error: 'Forbidden', message: 'auth.account_suspended', until },
        known,
      ),
    ).toEqual({ key: 'auth.account_suspended', fields: {}, until });
    expect(known('auth.account_suspended.until')).toBe(true);
    expect(known('auth.account_banned')).toBe(true);
  });

  it('reads coded errors and the retry delay', () => {
    expect(
      readApiError(
        {
          statusCode: 429,
          error: 'Too Many Requests',
          message: 'rate_limit.exceeded',
          retryAfterSeconds: 30,
        },
        known,
      ),
    ).toEqual({ key: 'rate_limit.exceeded', fields: {}, retryAfterSeconds: 30 });
    expect(
      readApiError({ statusCode: 409, error: 'Conflict', message: 'something.new' }, known).key,
    ).toBe('common.error.unexpected');
  });

  it('recognises network failures and anything else', () => {
    expect(readApiError(new TypeError('Failed to fetch'), known).key).toBe('common.error.network');
    expect(readApiError('boom', known).key).toBe('common.error.unexpected');
  });
});
