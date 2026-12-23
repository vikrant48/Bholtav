import { createHash } from 'node:crypto';
import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { ValidationMessage } from '@bholtav/validation';
import type { FastifyRequest } from 'fastify';
import { createValidationException } from '../common/validation-exception.js';

/** Name of the request header (brief §4: idempotency keys on create endpoints). */
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';

/**
 * A key the client made for one logical request and reuses for its retries (a UUID is best).
 * 1–255 visible ASCII characters, as the `idempotency_keys_key_check` constraint allows.
 */
const IDEMPOTENCY_KEY = /^[\x21-\x7e]{1,255}$/;

/** Error code of a key reused for a different request (a client bug, not a user error). */
export const IDEMPOTENCY_KEY_REUSED = 'idempotency.key_reused';

/**
 * The request's `Idempotency-Key` header, required: a missing or malformed key is a validation
 * error on the path `["idempotency-key"]`.
 */
export const IdempotencyKey = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const value = context.switchToHttp().getRequest<FastifyRequest>().headers[
      IDEMPOTENCY_KEY_HEADER
    ];
    if (typeof value !== 'string' || !IDEMPOTENCY_KEY.test(value)) {
      throw createValidationException([
        { message: ValidationMessage.Invalid, path: [IDEMPOTENCY_KEY_HEADER] },
      ]);
    }
    return value;
  },
);

/**
 * Lowercase hex SHA-256 of a request (method, path, validated body). The body is the schema's
 * output, whose key order is fixed by the schema, so the same request always hashes the same.
 */
export function hashRequest(method: string, path: string, body: unknown): string {
  return createHash('sha256')
    .update(`${method.toUpperCase()} ${path}\n${JSON.stringify(body)}`)
    .digest('hex');
}
