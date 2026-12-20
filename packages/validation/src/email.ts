import { z } from 'zod';
import { ValidationMessage, typeError } from './messages.js';

/** Maximum length of an email address (RFC 5321 path limit minus the angle brackets). */
export const MAX_EMAIL_LENGTH = 254;

/**
 * Email address entered by a user. Trimmed and lowercased so the same address always compares and
 * stores equal. Its JSON Schema has `format: 'email'` in both `input` and `output` mode.
 */
export const emailSchema = z
  .string({ error: typeError(ValidationMessage.EmailRequired, ValidationMessage.EmailInvalid) })
  .trim()
  .toLowerCase()
  .min(1, { error: ValidationMessage.EmailRequired, abort: true })
  .max(MAX_EMAIL_LENGTH, { error: ValidationMessage.EmailTooLong, abort: true })
  // JSON Schema `input` mode (OpenAPI request bodies) only sees this side of the pipe.
  .meta({ format: 'email' })
  .pipe(z.email({ error: ValidationMessage.EmailInvalid }));
