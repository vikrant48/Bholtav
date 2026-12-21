import { type SQL, sql } from '@bholtav/db';
import { createCursorCodec } from '@bholtav/validation';
import { z } from 'zod';

type SqlChunk = Parameters<typeof sql>[1];

/** A timestamp as text with all six fractional digits (UTC), e.g. `2026-12-21T10:15:30.123456Z`. */
const EXACT_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/**
 * A `timestamptz` column as exact text (microseconds). Keyset cursors must carry the exact value:
 * a JavaScript `Date` keeps milliseconds only, and a cursor rounded to the millisecond would skip
 * the rows whose timestamps fall inside that millisecond.
 */
export function exactTimestamp(column: SqlChunk): SQL<string> {
  return sql<string>`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

/** Position after a row in a list ordered by (timestamp DESC, id DESC). */
export interface TimeKeyset {
  /** `exactTimestamp` of the row. */
  readonly t: string;
  readonly id: string;
}

/** Cursor codec of the lists ordered by (timestamp DESC, id DESC). */
export const timeKeysetCursor = createCursorCodec(
  z.object({ t: z.string().regex(EXACT_TIMESTAMP), id: z.uuid() }),
);

/** `(time, id) < (after.t, after.id)`: rows after the keyset position in DESC order. */
export function afterKeyset(time: SqlChunk, id: SqlChunk, after: TimeKeyset): SQL {
  return sql`(${time}, ${id}) < (${after.t}::timestamptz, ${after.id}::uuid)`;
}
