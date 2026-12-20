import { z } from 'zod';
import { base64urlToBytes, bytesToBase64url, utf8Decode, utf8Encode } from './base64url.js';
import { ValidationMessage } from './messages.js';

/** Page size used when the client does not ask for one. */
export const DEFAULT_PAGE_SIZE = 20;

/** Largest page a client may ask for; keeps every list query cheap. */
export const MAX_PAGE_SIZE = 100;

/** Longest cursor accepted. Server-made cursors stay far below this. */
export const MAX_CURSOR_LENGTH = 512;

const CURSOR_ALPHABET = /^[A-Za-z0-9_-]+$/;

/** Longest `limit` string worth parsing (anything longer is out of range anyway). */
const MAX_LIMIT_LENGTH = 10;

/**
 * An opaque pagination cursor as sent back by a client: 1 to 512 base64url characters, no padding.
 * Only the shape is checked here; `createCursorCodec().decode` checks the content.
 */
export const cursorSchema = z
  .string({ error: ValidationMessage.CursorInvalid })
  .min(1, { error: ValidationMessage.CursorInvalid, abort: true })
  .max(MAX_CURSOR_LENGTH, { error: ValidationMessage.CursorInvalid, abort: true })
  .regex(CURSOR_ALPHABET, { error: ValidationMessage.CursorInvalid });

const pageLimitSchema = z
  .string({ error: ValidationMessage.PageLimitInvalid })
  .max(MAX_LIMIT_LENGTH, { error: ValidationMessage.PageLimitInvalid, abort: true })
  .regex(/^\d+$/, { error: ValidationMessage.PageLimitInvalid })
  .transform(Number)
  .pipe(
    z
      .number()
      .int()
      .min(1, { error: ValidationMessage.PageLimitOutOfRange })
      .max(MAX_PAGE_SIZE, { error: ValidationMessage.PageLimitOutOfRange }),
  )
  .default(DEFAULT_PAGE_SIZE);

/**
 * Query parameters of every list endpoint (`?cursor=...&limit=50`). Values arrive as strings and are
 * parsed strictly (`limit` must be plain digits, 1..MAX_PAGE_SIZE, default DEFAULT_PAGE_SIZE).
 * Extend it with endpoint-specific filters. In JSON Schema, `input` mode describes the query strings
 * and `output` mode the parsed result (`limit` as an integer).
 */
export const paginationQuerySchema = z.object(
  { cursor: cursorSchema.optional(), limit: pageLimitSchema },
  { error: ValidationMessage.Invalid },
);

/**
 * Schema of one page of results, matching `CursorPage<T>` from shared-types: the items plus the
 * cursor of the next page (`null` on the last page).
 */
export function cursorPageSchema<T extends z.ZodType>(itemSchema: T) {
  return z.object({ items: z.array(itemSchema), nextCursor: cursorSchema.nullable() });
}

/** Turns a page position into an opaque cursor and back. See `createCursorCodec`. */
export interface CursorCodec<Input, Output> {
  /**
   * Encodes a payload (e.g. the sort key and id of the last row) as a cursor. Only the schema's
   * parsed output is encoded, so stripped keys are dropped. Throws if the payload does not match
   * the schema, does not decode back after the JSON round-trip, or the cursor would exceed
   * MAX_CURSOR_LENGTH: all are server bugs.
   */
  encode(payload: Input): string;
  /** Decodes a cursor from a client. Returns `null` for anything malformed; never throws. */
  decode(cursor: string): Output | null;
}

/**
 * Creates the cursor codec for one list endpoint. A cursor is the payload as JSON, UTF-8 encoded,
 * then base64url without padding.
 *
 * `payloadSchema` must be JSON-safe: its output must parse again as its input once sent through
 * JSON. Use strings, numbers and ISO datetimes (`z.iso.datetime()`), not `z.date()`, bigints or
 * non-idempotent transforms; `encode` throws for payloads that break this.
 *
 * Cursors are NOT secret and NOT tamper-proof: anyone can decode and re-encode one. Never put
 * anything private in the payload, and treat the decoded payload as untrusted input (it is
 * validated with `payloadSchema`, and must only be used as a keyset position in a parameterized
 * query, never to skip access checks).
 */
export function createCursorCodec<S extends z.ZodType>(
  payloadSchema: S,
): CursorCodec<z.input<S>, z.output<S>> {
  return {
    encode(payload) {
      // Serialize what the schema returns, not the raw payload, so keys the schema strips never
      // reach the client.
      const json = JSON.stringify(payloadSchema.parse(payload)) as string | undefined;
      if (json === undefined) throw new TypeError('Cursor payload is not JSON-serializable');
      // A payload that does not survive JSON (e.g. a z.date() field) would make every cursor
      // decode to null; fail here, at the server bug, instead of on the next page request.
      if (!payloadSchema.safeParse(JSON.parse(json)).success) {
        throw new TypeError('Cursor payload does not survive a JSON round-trip');
      }
      const cursor = bytesToBase64url(utf8Encode(json));
      if (cursor.length > MAX_CURSOR_LENGTH) {
        throw new RangeError(
          `Cursor is ${String(cursor.length)} characters; the limit is ${String(MAX_CURSOR_LENGTH)}`,
        );
      }
      return cursor;
    },
    decode(cursor) {
      if (!cursorSchema.safeParse(cursor).success) return null;
      const bytes = base64urlToBytes(cursor);
      if (bytes === null) return null;
      const json = utf8Decode(bytes);
      if (json === null) return null;
      let parsed: unknown;
      try {
        parsed = JSON.parse(json);
      } catch {
        return null;
      }
      try {
        const result = payloadSchema.safeParse(parsed);
        return result.success ? result.data : null;
      } catch {
        // An async or throwing refinement in payloadSchema must not turn bad input into a crash.
        return null;
      }
    },
  };
}
