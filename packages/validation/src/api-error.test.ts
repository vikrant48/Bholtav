import { describe, expect, it } from 'vitest';
import {
  MAX_REPORTED_ISSUES,
  validationErrorResponseSchema,
  validationIssueSchema,
} from './api-error.js';
import { ValidationMessage } from './messages.js';

describe('validationErrorResponseSchema', () => {
  const valid = {
    statusCode: 400,
    error: 'Bad Request',
    message: ValidationMessage.Invalid,
    issues: [{ path: ['items', 0, 'price'], message: ValidationMessage.PriceTooLow }],
  };

  it('accepts the documented shape', () => {
    expect(validationErrorResponseSchema.parse(valid)).toEqual(valid);
  });

  it('rejects other status codes, extra issues and bad path segments', () => {
    expect(validationErrorResponseSchema.safeParse({ ...valid, statusCode: 422 }).success).toBe(
      false,
    );
    const tooMany = Array.from({ length: MAX_REPORTED_ISSUES + 1 }, () => valid.issues[0]);
    expect(validationErrorResponseSchema.safeParse({ ...valid, issues: tooMany }).success).toBe(
      false,
    );
    expect(validationIssueSchema.safeParse({ path: [1.5], message: 'x' }).success).toBe(false);
    expect(validationIssueSchema.safeParse({ path: [true], message: 'x' }).success).toBe(false);
  });

  it('converts to JSON Schema for the OpenAPI document', () => {
    const jsonSchema = validationErrorResponseSchema['~standard'].jsonSchema.output({
      target: 'openapi-3.0',
    });
    // Both schemas have a meta id, so they become named definitions (OpenAPI components).
    expect(jsonSchema).toMatchObject({
      $ref: '#/definitions/ValidationErrorResponse',
      definitions: {
        ValidationErrorResponse: { required: ['statusCode', 'error', 'message', 'issues'] },
        ValidationIssue: { required: ['path', 'message'] },
      },
    });
  });
});
