import type { Coordinates } from '@bholtav/api-client';
import {
  ATTRIBUTE_FILTER_PREFIX,
  type AttributeFilter,
  type City,
  DEFAULT_SEARCH_PAGE_SIZE,
  type ListingSearchQuery,
  listingSearchQuerySchema,
  MAX_PRICE_PAISE,
  PAISE_PER_RUPEE,
  type SearchSort,
  toListingSearchParams,
} from '@bholtav/validation';

/**
 * The search the buyer is looking at: everything in the URL except the page (cursor, limit).
 * `location` is only set when the link names a place (e.g. a city link); otherwise the buyer's own
 * location (see buyer-location.tsx) applies.
 */
export type SearchState = Omit<ListingSearchQuery, 'cursor' | 'limit'>;

/** Route parameters as Expo Router gives them. */
export type RouteParams = Readonly<Record<string, string | string[] | undefined>>;

/** Parameters the search owns in the URL (others, such as a route's `slug`, are left alone). */
const SEARCH_PARAM_NAMES = new Set([
  'q',
  'category',
  'condition',
  'priceMin',
  'priceMax',
  'lat',
  'lng',
  'radiusKm',
  'postedWithin',
  'verified',
  'sort',
  'cursor',
  'limit',
]);

export function isSearchParamName(name: string): boolean {
  return SEARCH_PARAM_NAMES.has(name) || name.startsWith(ATTRIBUTE_FILTER_PREFIX);
}

/** Search parameters only, repeated values joined by commas, without the page. */
function searchParamsOf(params: RouteParams): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined || !isSearchParamName(name)) continue;
    if (name === 'cursor' || name === 'limit') continue;
    result[name] = Array.isArray(value) ? value.join(',') : value;
  }
  return result;
}

/** Parameters to drop for an issue at `path` (so the rest of an old or edited link still works). */
function paramsToDrop(path: string, raw: Readonly<Record<string, string>>): string[] {
  switch (path) {
    case 'category':
      // Category fields without a category.
      return ['category', ...Object.keys(raw).filter((name) => name.startsWith('attr.'))];
    case 'lat':
    case 'lng':
      return ['lat', 'lng'];
    case 'priceMin':
      return ['priceMin', 'priceMax'];
    default:
      return [path];
  }
}

/**
 * The search in route parameters, checked with the API's own schema. Invalid parameters are
 * dropped (never the whole search). Without `lat`/`lng` the buyer's location applies later, so a
 * radius or "nearest" is checked as if a location were given.
 */
export function parseSearchParams(params: RouteParams): SearchState {
  const raw = searchParamsOf(params);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const urlLocation = raw['lat'] !== undefined || raw['lng'] !== undefined;
    const result = listingSearchQuerySchema.safeParse(
      urlLocation ? raw : { ...raw, lat: '0', lng: '0' },
    );
    if (result.success) {
      const { cursor: _cursor, limit: _limit, ...state } = result.data;
      return urlLocation ? state : { ...state, location: undefined };
    }
    for (const issue of result.error.issues) {
      const path = typeof issue.path[0] === 'string' ? issue.path[0] : '';
      for (const name of paramsToDrop(path, raw)) Reflect.deleteProperty(raw, name);
    }
  }
  return parseSearchParams({});
}

/** The sort used when none is chosen: best match for a text search, otherwise newest. */
export function defaultSort(q: string | undefined): SearchSort {
  return q === undefined ? 'newest' : 'relevance';
}

/** The search as route parameters (the default sort is left out to keep links short). */
export function toRouteParams(state: SearchState): Record<string, string> {
  const params = toListingSearchParams(state);
  if (params['sort'] === defaultSort(state.q)) delete params['sort'];
  return params;
}

/**
 * The change to apply with router.setParams: the new search, and `undefined` for every search
 * parameter that is no longer used.
 */
export function routeParamsPatch(
  current: RouteParams,
  next: SearchState,
): Record<string, string | undefined> {
  const patch: Record<string, string | undefined> = {};
  for (const name of Object.keys(current)) {
    if (isSearchParamName(name)) patch[name] = undefined;
  }
  return { ...patch, ...toRouteParams(next) };
}

/** Page size of search results. */
export const SEARCH_PAGE_SIZE = DEFAULT_SEARCH_PAGE_SIZE;

/**
 * Query parameters for GET /v1/search/listings: the search, with the buyer's location when the
 * link names none. A radius or "nearest" without any location is left out.
 */
export function toApiParams(
  state: SearchState,
  buyerLocation: Coordinates | null,
): Record<string, string> {
  const location = state.location ?? buyerLocation ?? undefined;
  return toListingSearchParams({
    ...state,
    location,
    radiusKm: location === undefined ? undefined : state.radiusKm,
    sort: state.sort === 'nearest' && location === undefined ? defaultSort(state.q) : state.sort,
    limit: SEARCH_PAGE_SIZE,
  });
}

/** How many filters are set (for the "Filters (n)" button). The text query is not a filter. */
export function activeFilterCount(state: SearchState, lockedCategory = false): number {
  let count = state.attributes.length;
  if (state.category !== undefined && !lockedCategory) count += 1;
  if (state.priceMin !== undefined || state.priceMax !== undefined) count += 1;
  if (state.radiusKm !== undefined) count += 1;
  if (state.conditions.length > 0) count += 1;
  if (state.postedWithin !== undefined) count += 1;
  if (state.verifiedOnly) count += 1;
  return count;
}

/** A search without filters (keeps the text, the sort and a location from the link). */
export function clearFilters(state: SearchState, keepCategory = false): SearchState {
  return {
    ...state,
    category: keepCategory ? state.category : undefined,
    conditions: [],
    priceMin: undefined,
    priceMax: undefined,
    radiusKm: undefined,
    postedWithin: undefined,
    verifiedOnly: false,
    attributes: [],
  };
}

/** Another category: its fields differ, so category field filters are cleared. */
export function withCategory(state: SearchState, category: string | undefined): SearchState {
  if (category === state.category) return state;
  return { ...state, category, attributes: [] };
}

export function attributeFilterOf(
  filters: readonly AttributeFilter[],
  key: string,
): AttributeFilter | undefined {
  return filters.find((filter) => filter.key === key);
}

function replaceFilter(
  filters: readonly AttributeFilter[],
  key: string,
  next: AttributeFilter | null,
): AttributeFilter[] {
  const others = filters.filter((filter) => filter.key !== key);
  const result = next === null ? others : [...others, next];
  return result.sort((a, b) => a.key.localeCompare(b.key));
}

/** Choices (or yes/no) of one category field; no values removes the filter. */
export function withAttributeValues(
  filters: readonly AttributeFilter[],
  key: string,
  values: readonly string[],
): AttributeFilter[] {
  return replaceFilter(filters, key, values.length === 0 ? null : { key, values: [...values] });
}

/** A number range of one category field; no bounds removes the filter. */
export function withAttributeRange(
  filters: readonly AttributeFilter[],
  key: string,
  min: number | undefined,
  max: number | undefined,
): AttributeFilter[] {
  if (min === undefined && max === undefined) return replaceFilter(filters, key, null);
  return replaceFilter(filters, key, {
    key,
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max }),
  });
}

/**
 * A rupees price typed in a filter as paise: `undefined` for empty text, null when it is not a
 * whole number of rupees in range.
 */
export function rupeesTextToPaise(text: string): number | undefined | null {
  const trimmed = text.trim().replaceAll(',', '');
  if (trimmed === '') return undefined;
  if (!/^\d{1,12}$/.test(trimmed)) return null;
  const paise = Number(trimmed) * PAISE_PER_RUPEE;
  return paise > MAX_PRICE_PAISE ? null : paise;
}

/** Paise as the text of a rupees filter input (`2500000` → `25000`); empty for none. */
export function paiseToRupeesText(paise: number | undefined): string {
  return paise === undefined ? '' : String(Math.floor(paise / PAISE_PER_RUPEE));
}

/** Search parameters for "items around a city" (website city links: centre and radius). */
export function cityParams(city: City): Record<string, string> {
  return { lat: String(city.lat), lng: String(city.lng), radiusKm: String(city.radiusKm) };
}
