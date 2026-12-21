import {
  type FavoritePriceDropData,
  favoritePriceDropDataSchema,
  MAX_NOTIFICATION_LISTING_IDS,
  type SavedSearchNewMatchesData,
  savedSearchNewMatchesDataSchema,
} from '@bholtav/validation';

/*
 * The `data` of the alerts the worker writes (pure functions, unit-tested). Clients render alerts
 * from `type` + `data` with their own translated texts: never put sentences here.
 */

/** A pending saved-search match claimed for an alert. */
export interface ClaimedMatch {
  readonly listingId: string;
  readonly title: string;
  readonly matchedAt: Date;
}

/**
 * `saved_search.new_matches` data: how many new listings, the newest few (newest first) and the
 * title of the newest one. Returns null when there is nothing to alert about.
 */
export function newMatchesData(
  search: { readonly id: string; readonly name: string },
  matches: readonly ClaimedMatch[],
): SavedSearchNewMatchesData | null {
  if (matches.length === 0) return null;
  const newest = [...matches].sort(
    (a, b) =>
      b.matchedAt.getTime() - a.matchedAt.getTime() ||
      (a.listingId < b.listingId ? 1 : a.listingId > b.listingId ? -1 : 0),
  );
  const [first] = newest;
  if (first === undefined) return null;
  return savedSearchNewMatchesDataSchema.parse({
    savedSearchId: search.id,
    savedSearchName: search.name,
    count: matches.length,
    listingIds: newest.slice(0, MAX_NOTIFICATION_LISTING_IDS).map((match) => match.listingId),
    firstListingTitle: first.title,
  });
}

/** `favorite.price_drop` data. */
export function priceDropData(input: {
  readonly listingId: string;
  readonly listingTitle: string;
  readonly previousPricePaise: number;
  readonly pricePaise: number;
}): FavoritePriceDropData {
  return favoritePriceDropDataSchema.parse({ ...input });
}

/** The price change carried by a `listing.updated` event. */
export interface PriceChange {
  readonly previousPricePaise: number;
  readonly pricePaise: number;
}

function isPrice(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/**
 * The price drop of a `listing.updated` event payload, or null when the price did not go down (or
 * the event carries no prices, e.g. a change without a price). The payload only decides whether to
 * look: the alert uses the listing's current price from the database.
 */
export function priceDropOf(payload: Readonly<Record<string, unknown>>): PriceChange | null {
  const previous = payload['previousPricePaise'];
  const current = payload['pricePaise'];
  if (!isPrice(previous) || !isPrice(current) || current >= previous) return null;
  return { previousPricePaise: previous, pricePaise: current };
}
