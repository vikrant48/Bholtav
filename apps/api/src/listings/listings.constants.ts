/** Drafts a seller may have at once (abuse guard; drafts are cheap to create). */
export const MAX_DRAFTS_PER_SELLER = 20;

/** Listing creation per seller (brief §5: rate limits on listing creation). */
export const LISTING_CREATE_LIMIT = { limit: 30, windowSeconds: 3600 } as const;
/** Saves and status changes per seller (the sell wizard auto-saves while typing). */
export const LISTING_WRITE_LIMIT = { limit: 1200, windowSeconds: 3600 } as const;

/**
 * How long the public view of a listing stays cached. Every change invalidates it right away; the
 * TTL only bounds a stale entry written by a read that raced with a change.
 */
export const PUBLIC_LISTING_CACHE_TTL_SECONDS = 60;

/** A viewer is counted once per listing in this window. */
export const VIEW_DEDUPE_SECONDS = 6 * 3600;
