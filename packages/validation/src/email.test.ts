import { describe, expect, it } from 'vitest';
import { emailSchema, MAX_EMAIL_LENGTH } from './email.js';
import { ValidationMessage } from './messages.js';

function messages(input: unknown): string[] | undefined {
  return emailSchema.safeParse(input).error?.issues.map((issue) => issue.message);
}

describe('emailSchema', () => {
  it.each([
    ['user@example.com', 'user@example.com'],
    ['  User.Name+tag@Example.CO.IN ', 'user.name+tag@example.co.in'],
    ['RAVI@GMAIL.COM', 'ravi@gmail.com'],
  ])('normalizes %j to %s', (input, expected) => {
    expect(emailSchema.parse(input)).toBe(expected);
  });

  it.each([
    ['plainaddress'],
    ['@example.com'],
    ['user@'],
    ['user@example'],
    ['user @example.com'],
    ['user@@example.com'],
    ['user@example..com'],
  ])('rejects %j with EmailInvalid', (input) => {
    expect(messages(input)).toEqual([ValidationMessage.EmailInvalid]);
  });

  it.each([[''], ['   '], [undefined]])('reports EmailRequired for %j', (input) => {
    expect(messages(input)).toEqual([ValidationMessage.EmailRequired]);
  });

  it.each([[42], [null], [['a@b.co']]])('reports EmailInvalid for non-string %j', (input) => {
    expect(messages(input)).toEqual([ValidationMessage.EmailInvalid]);
  });

  it('accepts exactly 254 characters and rejects 255', () => {
    const domain = '@example.com';
    const atLimit = `${'a'.repeat(MAX_EMAIL_LENGTH - domain.length)}${domain}`;
    expect(atLimit).toHaveLength(254);
    // The local part is over 64 characters but Zod's format check does not limit it; the overall
    // length is what protects the database column.
    expect(emailSchema.safeParse(atLimit).success).toBe(true);
    expect(messages(`a${atLimit}`)).toEqual([ValidationMessage.EmailTooLong]);
  });

  it('measures the length after trimming', () => {
    const atLimit = `${'a'.repeat(MAX_EMAIL_LENGTH - 12)}@example.com`;
    expect(emailSchema.safeParse(`   ${atLimit}   `).success).toBe(true);
  });

  it('has format email in JSON Schema input mode (OpenAPI request bodies) and output mode', () => {
    const { jsonSchema } = emailSchema['~standard'];
    expect(jsonSchema.input({ target: 'openapi-3.0' })).toEqual({
      type: 'string',
      minLength: 1,
      maxLength: MAX_EMAIL_LENGTH,
      format: 'email',
    });
    expect(jsonSchema.output({ target: 'openapi-3.0' })).toMatchObject({
      type: 'string',
      format: 'email',
    });
  });
});
