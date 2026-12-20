import { BadRequestException } from '@nestjs/common';
import {
  MAX_REPORTED_ISSUES,
  ValidationMessage,
  validationErrorResponseSchema,
} from '@bholtav/validation';
import { createValidationException } from './validation-exception.js';

describe('createValidationException', () => {
  it('returns a 400 with bare message keys and separate paths', () => {
    const exception = createValidationException([
      { message: ValidationMessage.PhoneInvalid, path: ['phone'] },
      { message: ValidationMessage.PriceTooLow, path: ['items', { key: 0 }, 'price'] },
      { message: ValidationMessage.Invalid },
    ]);

    expect(exception).toBeInstanceOf(BadRequestException);
    expect(exception.getStatus()).toBe(400);
    const body = validationErrorResponseSchema.parse(exception.getResponse());
    expect(body.issues).toEqual([
      { path: ['phone'], message: 'validation.phone.invalid' },
      { path: ['items', 0, 'price'], message: 'validation.price.too_low' },
      { path: [], message: 'validation.invalid' },
    ]);
  });

  it('bounds the response size whatever the request contained', () => {
    const longKey = 'k'.repeat(10_000);
    const issues = Array.from({ length: 500 }, () => ({
      message: 'm'.repeat(10_000),
      path: [...Array.from({ length: 100 }, () => longKey), Symbol('s')],
    }));

    const body = validationErrorResponseSchema.parse(
      createValidationException(issues).getResponse(),
    );

    expect(body.issues).toHaveLength(MAX_REPORTED_ISSUES);
    expect(body.issues[0]?.path).toHaveLength(16);
    expect(String(body.issues[0]?.path[0])).toHaveLength(100);
    expect(body.issues[0]?.message).toBe(ValidationMessage.Invalid);
  });

  it('replaces any message that is not one of our keys with validation.invalid', () => {
    const body = validationErrorResponseSchema.parse(
      createValidationException([
        { message: 'Unrecognized key: "<script>"', path: [] },
        { message: 'Invalid input: expected object, received string' },
        { message: ValidationMessage.EmailInvalid, path: ['email'] },
      ]).getResponse(),
    );
    expect(body.issues.map((issue) => issue.message)).toEqual([
      ValidationMessage.Invalid,
      ValidationMessage.Invalid,
      ValidationMessage.EmailInvalid,
    ]);
    expect(JSON.stringify(body)).not.toContain('script');
  });

  it('turns symbol path segments into their description', () => {
    const body = validationErrorResponseSchema.parse(
      createValidationException([
        { message: 'x', path: [Symbol('field'), Symbol()] },
      ]).getResponse(),
    );
    expect(body.issues[0]?.path).toEqual(['field', '']);
  });
});
