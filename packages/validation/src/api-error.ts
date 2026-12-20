import { z } from 'zod';
import { ValidationMessage } from './messages.js';

/** At most this many issues are returned in one validation error response. */
export const MAX_REPORTED_ISSUES = 20;

/**
 * One failed check in a request. `path` locates the field (`['items', 0, 'price']`; empty for the
 * whole value). `message` is a key from `ValidationMessage` for every schema in this package;
 * schemas that do not set their own keys may produce other text, so clients should translate with
 * `isValidationMessageKey(message) ? t(message) : t(ValidationMessage.Invalid)`.
 */
export const validationIssueSchema = z
  .object({
    path: z.array(z.union([z.string(), z.number().int()])),
    message: z.string(),
  })
  .meta({ id: 'ValidationIssue' });

/**
 * Body of every `400 Bad Request` the API returns because a request failed validation
 * (body, query string or path parameters). `issues` holds at most `MAX_REPORTED_ISSUES` entries.
 */
export const validationErrorResponseSchema = z
  .object({
    statusCode: z.literal(400),
    error: z.literal('Bad Request'),
    message: z.literal(ValidationMessage.Invalid),
    issues: z.array(validationIssueSchema).max(MAX_REPORTED_ISSUES),
  })
  .meta({ id: 'ValidationErrorResponse' });

export type ValidationIssue = z.infer<typeof validationIssueSchema>;
export type ValidationErrorResponse = z.infer<typeof validationErrorResponseSchema>;
