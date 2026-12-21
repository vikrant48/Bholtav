'use client';

import { searchListings, type Client, type SearchListingsData } from '@bholtav/api-client';
import type { ListingCard, ListingSearchFacets, ListingSearchResult } from '@bholtav/validation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiError } from '@/lib/api-error';
import { paramsKey } from './search-url';

export type SearchResultsState =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly key: string }
  | {
      readonly status: 'ready';
      readonly items: readonly ListingCard[];
      readonly nextCursor: string | null;
      readonly total: ListingSearchResult['total'];
      /** Filter counts of the first page. */
      readonly facets: ListingSearchFacets | null;
      readonly loadingMore: boolean;
      /** Message key when the last "load more" failed. */
      readonly moreError: string | null;
    };

/** A first page rendered on the server, with the key of the parameters it was fetched with. */
export interface InitialSearchPage {
  readonly key: string;
  readonly page: ListingSearchResult;
}

type PageResult = { ok: true; page: ListingSearchResult } | { ok: false; key: string };

/**
 * One page of GET /v1/search/listings. The generated query type cannot describe the `attr.*`
 * filters, so the parameters (built by toListingSearchParams and checked by the API) are cast.
 */
async function fetchPage(
  client: Client,
  params: Readonly<Record<string, string>>,
  cursor: string | null,
): Promise<PageResult> {
  try {
    const query = (cursor === null ? params : { ...params, cursor }) as NonNullable<
      SearchListingsData['query']
    >;
    const { data, error } = await searchListings({ client, query });
    if (data === undefined) return { ok: false, key: apiError(error).key };
    return { ok: true, page: data };
  } catch (thrown) {
    return { ok: false, key: apiError(thrown).key };
  }
}

function readyState(page: ListingSearchResult): SearchResultsState {
  return {
    status: 'ready',
    items: page.items,
    nextCursor: page.nextCursor,
    total: page.total,
    facets: page.facets,
    loadingMore: false,
    moreError: null,
  };
}

export interface SearchResults {
  readonly state: SearchResultsState;
  /** Fetches the next page (no-op while loading or at the end). */
  readonly loadMore: () => Promise<void>;
  /** Fetches the first page again (after an error, e.g. 503 search.unavailable). */
  readonly retry: () => void;
}

/**
 * Cursor-paged search results for `params` (without `cursor`). A new parameter set starts again
 * from page 1; the server-rendered first page is used while it matches.
 */
export function useSearchResults(
  client: Client,
  params: Readonly<Record<string, string>>,
  initial: InitialSearchPage | null = null,
): SearchResults {
  const key = paramsKey(params);
  const [loaded, setLoaded] = useState<{ key: string; state: SearchResultsState } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const paramsRef = useRef(params);
  const initialRef = useRef(initial);

  useEffect(() => {
    paramsRef.current = params;
    initialRef.current = initial;
  });

  useEffect(() => {
    const seed = initialRef.current;
    if (attempt === 0 && seed !== null && seed.key === key) return;
    let active = true;
    void fetchPage(client, paramsRef.current, null).then((result) => {
      if (!active) return;
      setLoaded({
        key,
        state: result.ok ? readyState(result.page) : { status: 'error', key: result.key },
      });
    });
    return () => {
      active = false;
    };
  }, [client, key, attempt]);

  const state: SearchResultsState =
    loaded?.key === key
      ? loaded.state
      : attempt === 0 && initial !== null && initial.key === key
        ? readyState(initial.page)
        : { status: 'loading' };

  const stateRef = useRef(state);
  /** The cursor being fetched (guards against a second trigger before the next render). */
  const inFlightRef = useRef<string | null>(null);
  useEffect(() => {
    stateRef.current = state;
  });

  const loadMore = useCallback(async () => {
    const current = stateRef.current;
    if (current.status !== 'ready' || current.nextCursor === null || current.loadingMore) return;
    if (inFlightRef.current === current.nextCursor) return;
    inFlightRef.current = current.nextCursor;
    setLoaded({ key, state: { ...current, loadingMore: true, moreError: null } });
    const result = await fetchPage(client, paramsRef.current, current.nextCursor);
    inFlightRef.current = null;
    setLoaded((previous) => {
      if (previous?.key !== key || previous.state.status !== 'ready') return previous;
      if (!result.ok) {
        return { key, state: { ...previous.state, loadingMore: false, moreError: result.key } };
      }
      const seen = new Set(previous.state.items.map((item) => item.id));
      return {
        key,
        state: {
          ...previous.state,
          items: [
            ...previous.state.items,
            ...result.page.items.filter((item) => !seen.has(item.id)),
          ],
          nextCursor: result.page.nextCursor,
          loadingMore: false,
        },
      };
    });
  }, [client, key]);

  const retry = useCallback(() => {
    setLoaded(null);
    setAttempt((value) => value + 1);
  }, []);

  return { state, loadMore, retry };
}
