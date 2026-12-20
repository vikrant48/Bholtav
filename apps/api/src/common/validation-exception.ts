import { BadRequestException } from '@nestjs/common';
import {
  isValidationMessageKey,
  MAX_REPORTED_ISSUES,
  ValidationMessage,
  type ValidationErrorResponse,
  type ValidationIssue,
} from '@bholtav/validation';

/** Structural copy of a Standard Schema issue (what Zod and the Nest pipe pass around). */
export interface SchemaIssue {
  readonly message: string;
  readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined;
}

/** Bounds the size of an error response, whatever the request contained. */
const MAX_PATH_DEPTH = 16;
const MAX_SEGMENT_LENGTH = 100;

function toPathSegment(segment: PropertyKey | { readonly key: PropertyKey }): string | number {
  const key = typeof segment === 'object' ? segment.key : segment;
  if (typeof key === 'number') return key;
  const text = typeof key === 'symbol' ? (key.description ?? '') : key;
  return text.slice(0, MAX_SEGMENT_LENGTH);
}

/**
 * The `exceptionFactory` of the global validation pipe. Turns schema issues into a 400 whose body
 * matches `validationErrorResponseSchema` (@bholtav/validation): the field path is kept separately
 * and every `message` is a bare `ValidationMessage` key for clients to translate. Any other text
 * (Zod's English defaults, which can quote request keys, e.g. `Unrecognized key: "x"`) becomes
 * `validation.invalid`. Rejected values are never included; `path` can contain key names from the
 * request (e.g. record keys), bounded in number and length.
 */
export function createValidationException(issues: readonly SchemaIssue[]): BadRequestException {
  const reported: ValidationIssue[] = issues.slice(0, MAX_REPORTED_ISSUES).map((issue) => ({
    path: (issue.path ?? []).slice(0, MAX_PATH_DEPTH).map(toPathSegment),
    message: isValidationMessageKey(issue.message) ? issue.message : ValidationMessage.Invalid,
  }));
  const body: ValidationErrorResponse = {
    statusCode: 400,
    error: 'Bad Request',
    message: ValidationMessage.Invalid,
    issues: reported,
  };
  return new BadRequestException(body);
}
