import { ValidationMessage } from '@bholtav/validation';
import { timeKeysetCursor, type TimeKeyset } from '../common/keyset.js';
import { createValidationException } from '../common/validation-exception.js';

/** A timestamp from a raw query (node-postgres gives a Date; be safe with text). */
export function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

export function toIso(value: Date | string | null): string | null {
  return value === null ? null : toDate(value).toISOString();
}

/** A bigint / numeric column from a raw query (text in node-postgres) as a number. */
export function toNumber(value: number | string | null): number | null {
  return value === null ? null : Number(value);
}

/** The keyset position of a `?cursor=` (400 `validation.cursor_invalid` when malformed). */
export function decodeTimeCursor(cursor: string | undefined): TimeKeyset | null {
  if (cursor === undefined) return null;
  const after = timeKeysetCursor.decode(cursor);
  if (after === null) {
    throw createValidationException([
      { message: ValidationMessage.CursorInvalid, path: ['cursor'] },
    ]);
  }
  return after;
}

/** One page of a list fetched with `limit + 1` rows, ordered by (time DESC, id DESC). */
export function timePage<R, T>(
  rows: readonly R[],
  limit: number,
  position: (row: R) => TimeKeyset,
  view: (row: R) => T,
): { items: T[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(view),
    nextCursor:
      rows.length > limit && last !== undefined ? timeKeysetCursor.encode(position(last)) : null,
  };
}
