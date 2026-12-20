/**
 * One page of a cursor-paginated list (brief §4: cursor pagination everywhere, never OFFSET).
 * `nextCursor` is opaque to clients: send it back unchanged to get the next page.
 */
export interface CursorPage<T> {
  items: T[];
  /** `null` when there are no more items. */
  nextCursor: string | null;
}
