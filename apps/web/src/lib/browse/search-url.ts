import {
  ATTRIBUTE_FILTER_PREFIX,
  DEFAULT_SEARCH_PAGE_SIZE,
  listingSearchQuerySchema,
  toListingSearchParams,
  type ListingSearchQuery,
  type SearchSort,
} from '@bholtav/validation';

/*
 * Search state <-> URL. Search pages are driven entirely by their query string (shareable links):
 * the same parameters as GET /v1/search/listings (prices in paise, `attr.<key>` filters), plus
 * `view` (grid, list or map) for the website only.
 */

/** A search without paging. */
export type SearchState = Omit<ListingSearchQuery, 'cursor' | 'limit'>;

export const SEARCH_VIEWS = ['grid', 'list', 'map'] as const;
export type SearchView = (typeof SEARCH_VIEWS)[number];

/** Query parameters as Next passes them to a page (`a=1&a=2` becomes an array). */
export type RawSearchParams = Readonly<Record<string, string | readonly string[] | undefined>>;

/** Parameters that never come from a shared link (paging belongs to the page, not the URL). */
const PAGING_PARAMS = new Set(['cursor', 'limit', 'view']);
const MAX_REPAIRS = 6;

function flatten(raw: RawSearchParams): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw)) {
    if (value === undefined || PAGING_PARAMS.has(name)) continue;
    params[name] = typeof value === 'string' ? value : value.join(',');
  }
  return params;
}

function removeAttributeParams(params: Record<string, string>): void {
  for (const name of Object.keys(params)) {
    if (name.startsWith(ATTRIBUTE_FILTER_PREFIX)) Reflect.deleteProperty(params, name);
  }
}

function stateOf(query: ListingSearchQuery): SearchState {
  const { cursor: _cursor, limit: _limit, ...state } = query;
  return state;
}

/**
 * The search in a URL's query. A link with a bad parameter (an old or edited link) still works:
 * the parameters the schema rejects are dropped instead of failing the whole search.
 */
export function parseSearchState(raw: RawSearchParams): SearchState {
  let params = flatten(raw);
  for (let attempt = 0; attempt < MAX_REPAIRS; attempt += 1) {
    const result = listingSearchQuerySchema.safeParse(params);
    if (result.success) return stateOf(result.data);
    const next = { ...params };
    for (const issue of result.error.issues) {
      const name = String(issue.path[0] ?? '');
      if (
        (name === 'category' && next.category === undefined) ||
        name === ATTRIBUTE_FILTER_PREFIX
      ) {
        // Field filters without a category, or too many of them: drop the field filters.
        removeAttributeParams(next);
      } else if (name === 'lat' || name === 'lng') {
        Reflect.deleteProperty(next, 'lat');
        Reflect.deleteProperty(next, 'lng');
      } else {
        Reflect.deleteProperty(next, name);
      }
    }
    // Nothing could be dropped: give up on this link's filters.
    if (Object.keys(next).length === Object.keys(params).length) break;
    params = next;
  }
  const fallback = listingSearchQuerySchema.safeParse({});
  if (!fallback.success) throw new Error('An empty search must be valid');
  return stateOf(fallback.data);
}

/** The view in a URL's query (`grid` by default). */
export function parseSearchView(raw: RawSearchParams): SearchView {
  const value = raw.view;
  const text = typeof value === 'string' ? value : value?.[0];
  return SEARCH_VIEWS.find((view) => view === text) ?? 'grid';
}

/** The sort used when none is chosen: best match for a text search, otherwise newest. */
export function defaultSort(q: string | undefined): SearchSort {
  return q === undefined ? 'newest' : 'relevance';
}

/** An empty search (everything, newest first). */
export function emptySearchState(): SearchState {
  return parseSearchState({});
}

/**
 * The search as URL parameters: the default sort is left out, and so are `omit` (parameters a
 * browse page fixes itself, e.g. `category` on /c/mobiles).
 */
export function searchUrlParams(
  state: SearchState,
  view: SearchView = 'grid',
  omit: readonly string[] = [],
): Record<string, string> {
  const params = toListingSearchParams(state);
  if (state.sort === defaultSort(state.q)) Reflect.deleteProperty(params, 'sort');
  for (const name of omit) Reflect.deleteProperty(params, name);
  if (view !== 'grid') params.view = view;
  return params;
}

/** `?a=1&b=2` (or '' with no parameters). */
export function queryString(params: Readonly<Record<string, string>>): string {
  const text = new URLSearchParams(params).toString();
  return text === '' ? '' : `?${text}`;
}

/** Link to a search page. */
export function searchHref(
  basePath: string,
  state: SearchState,
  view: SearchView = 'grid',
  omit: readonly string[] = [],
): string {
  return `${basePath}${queryString(searchUrlParams(state, view, omit))}`;
}

/**
 * Parameters for GET /v1/search/listings. Without a location in the search, the buyer's location
 * is sent so results show distances (it does not filter).
 */
export function searchApiParams(
  state: SearchState,
  buyer: { lat: number; lng: number } | null,
  cursor: string | null = null,
  limit: number = DEFAULT_SEARCH_PAGE_SIZE,
): Record<string, string> {
  return toListingSearchParams({
    ...state,
    location: state.location ?? (buyer === null ? undefined : { lat: buyer.lat, lng: buyer.lng }),
    ...(cursor === null ? {} : { cursor }),
    limit,
  });
}

/** A stable text key of a parameter set (sorted), e.g. to tell whether a search changed. */
export function paramsKey(params: Readonly<Record<string, string>>): string {
  return new URLSearchParams(
    Object.entries(params).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  ).toString();
}

/** Which parts of the search a browse page fixes (they are not counted or cleared). */
export interface LockedSearch {
  readonly category: boolean;
  readonly location: boolean;
}

export const NOTHING_LOCKED: LockedSearch = { category: false, location: false };

/** How many filters are set (for the "Filters (3)" button). Text and sort are not filters. */
export function activeFilterCount(state: SearchState, locked: LockedSearch = NOTHING_LOCKED) {
  let count = 0;
  if (!locked.category && state.category !== undefined) count += 1;
  if (state.priceMin !== undefined || state.priceMax !== undefined) count += 1;
  if (!locked.location && state.radiusKm !== undefined) count += 1;
  if (state.conditions.length > 0) count += 1;
  if (state.postedWithin !== undefined) count += 1;
  if (state.verifiedOnly) count += 1;
  return count + state.attributes.length;
}
