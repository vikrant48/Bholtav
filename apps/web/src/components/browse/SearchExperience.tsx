'use client';

import {
  SEARCH_SORTS,
  type CategoryTreeNode,
  type ListingSearchResult,
  type SearchSort,
} from '@bholtav/validation';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/Button';
import { Dialog } from '@/components/Dialog';
import { Notice } from '@/components/Notice';
import { SaveSearchDialog } from '@/components/saved-searches/SaveSearchDialog';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { formatCount } from '@/lib/browse/format';
import type { BuyerLocation } from '@/lib/browse/location';
import {
  activeFilterCount,
  defaultSort,
  paramsKey,
  parseSearchState,
  parseSearchView,
  searchApiParams,
  searchHref,
  searchUrlParams,
  SEARCH_VIEWS,
  type LockedSearch,
  type RawSearchParams,
  type SearchState,
  type SearchView,
} from '@/lib/browse/search-url';
import { useSearchResults } from '@/lib/browse/use-search-results';
import { LOGIN_PATH, safeNextPath, withNext } from '@/lib/auth/auth-state';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useSavedIds } from '@/lib/favorites/use-saved-ids';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { defaultSavedSearchName, savedSearchParams } from '@/lib/saved-searches/saved-search';
import { clearedState, FilterPanel } from './FilterPanel';
import { ListingCard, ListingSkeletonList } from './ListingCard';
import { ResultsMap } from './ResultsMap';
import { SearchBox } from './SearchBox';
import styles from './Browse.module.css';

/** Wide screens show the filters beside the results; narrower ones in a bottom sheet. */
const DESKTOP_QUERY = '(min-width: 1024px)';
const SKELETON_COUNT = 8;

export interface SearchExperienceProps {
  /** Path whose query string holds the search (`/search`, `/c/mobiles`, `/city/pune`). */
  basePath: string;
  /** The search from the URL (parsed on the server). */
  initialState: SearchState;
  initialView: SearchView;
  /** What the page fixes (category page, city page). */
  locked: LockedSearch;
  /** URL parameters the page fixes, left out of its query string. */
  lockedParams?: readonly string[];
  categories: readonly CategoryTreeNode[];
  /** The buyer's saved location (distances, "nearest", distance filter). */
  buyerLocation: BuyerLocation | null;
  /** First page rendered on the server for `initialState` (null: fetched in the browser). */
  initialPage?: ListingSearchResult | null;
  /** Show "x km away" on cards (off on city pages, whose location is the city centre). */
  showDistance?: boolean;
}

function rawParamsOf(search: string): RawSearchParams {
  const raw: Record<string, string | string[]> = {};
  for (const [name, value] of new URLSearchParams(search)) {
    const existing = raw[name];
    raw[name] =
      existing === undefined
        ? value
        : [...(Array.isArray(existing) ? existing : [existing]), value];
  }
  return raw;
}

/**
 * Search results with search box, sort, filters (side panel or bottom sheet), grid / list / map
 * views and infinite scroll. Every change is written to the URL (shareable, Back works) without a
 * server round trip; the server-rendered first page is used until the search changes.
 */
export function SearchExperience({
  basePath,
  initialState,
  initialView,
  locked,
  lockedParams = [],
  categories,
  buyerLocation,
  initialPage = null,
  showDistance = true,
}: SearchExperienceProps) {
  const { t, translateCode, language } = useI18n();
  const { client, status } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const id = useId();
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const [{ state, view }, setSearch] = useState({ state: initialState, view: initialView });
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [saveSearchOpen, setSaveSearchOpen] = useState(false);
  const [savedNotice, setSavedNotice] = useState<AppMessageKey | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  /** Keeps what the page fixes when a URL (Back / Forward) is read again. */
  const withLocked = useCallback(
    (next: SearchState): SearchState => ({
      ...next,
      ...(locked.category ? { category: initialState.category } : {}),
      ...(locked.location
        ? { location: initialState.location, radiusKm: initialState.radiusKm }
        : {}),
    }),
    [locked, initialState],
  );

  // Back / Forward: read the search from the URL again.
  useEffect(() => {
    const onPopState = () => {
      const raw = rawParamsOf(window.location.search);
      setSearch({ state: withLocked(parseSearchState(raw)), view: parseSearchView(raw) });
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
    };
  }, [withLocked]);

  const navigate = (next: SearchState, nextView: SearchView, mode: 'push' | 'replace') => {
    setSearch({ state: next, view: nextView });
    const href = searchHref(basePath, next, nextView, lockedParams);
    if (mode === 'push') window.history.pushState(null, '', href);
    else window.history.replaceState(null, '', href);
  };

  const apiParams = useMemo(() => searchApiParams(state, buyerLocation), [state, buyerLocation]);
  const initial = useMemo(
    () =>
      initialPage === null
        ? null
        : { key: paramsKey(searchApiParams(initialState, buyerLocation)), page: initialPage },
    [initialPage, initialState, buyerLocation],
  );
  const { state: results, loadMore, retry } = useSearchResults(client, apiParams, initial);
  const resultIds = useMemo(
    () => (results.status === 'ready' ? results.items.map((item) => item.id) : []),
    [results],
  );
  const favorites = useSavedIds(resultIds);

  /** "Save search": signed-out users sign in first and come back to this search. */
  const onSaveSearch = () => {
    setSavedNotice(null);
    if (status !== 'signed-in') {
      router.push(withNext(LOGIN_PATH, safeNextPath(`${pathname}${window.location.search}`)));
      return;
    }
    setSaveSearchOpen(true);
  };

  const canLoadMore =
    results.status === 'ready' &&
    results.nextCursor !== null &&
    !results.loadingMore &&
    results.moreError === null;

  // Infinite scroll: load the next page when the end of the list comes near.
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!canLoadMore || view === 'map' || sentinel === null) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: '600px 0px' },
    );
    observer.observe(sentinel);
    return () => {
      observer.disconnect();
    };
  }, [canLoadMore, view, loadMore]);

  const hasLocation = state.location !== undefined || buyerLocation !== null;
  const filterCount = activeFilterCount(state, locked);
  const facets = results.status === 'ready' ? results.facets : null;

  const onSearchText = (q: string) => {
    const text = q === '' ? undefined : q;
    const sort = state.sort === defaultSort(state.q) ? defaultSort(text) : state.sort;
    navigate({ ...state, q: text, sort }, view, 'push');
  };

  const onSort = (sort: SearchSort) => {
    const location =
      sort === 'nearest'
        ? (state.location ??
          (buyerLocation === null ? undefined : { lat: buyerLocation.lat, lng: buyerLocation.lng }))
        : state.location;
    navigate({ ...state, sort, location }, view, 'push');
  };

  const onApplyFilters = (next: SearchState) => {
    setFiltersOpen(false);
    navigate(next, view, 'push');
  };

  const filterPanel = (showTitle: boolean) => (
    <FilterPanel
      key={paramsKey(searchUrlParams(state))}
      state={state}
      categories={categories}
      locked={locked}
      facets={facets}
      buyerLocation={buyerLocation}
      client={client}
      onApply={onApplyFilters}
      showTitle={showTitle}
    />
  );

  const listClass = view === 'list' ? styles.list : styles.grid;

  const renderResults = () => {
    switch (results.status) {
      case 'loading':
        return (
          <ListingSkeletonList count={SKELETON_COUNT} layout={view === 'list' ? 'list' : 'grid'} />
        );
      case 'error':
        return (
          <div className={styles.empty}>
            <Notice tone="error">{translateCode(results.key, 'search.unavailable')}</Notice>
            <Button inline variant="secondary" onClick={retry}>
              {t('common.retry')}
            </Button>
          </div>
        );
      case 'ready':
        break;
    }
    if (results.items.length === 0) {
      return (
        <div className={styles.empty}>
          <h2 className={styles.emptyTitle}>{t('search.results.empty.title')}</h2>
          <p className={styles.muted}>{t('search.results.empty.body')}</p>
          {filterCount > 0 ? (
            <Button
              inline
              variant="secondary"
              onClick={() => {
                onApplyFilters(clearedState(state, locked));
              }}
            >
              {t('search.filters.clear')}
            </Button>
          ) : null}
        </div>
      );
    }
    const moreButton =
      results.nextCursor === null ? null : (
        <Button
          variant="secondary"
          busy={results.loadingMore}
          onClick={() => {
            void loadMore();
          }}
        >
          {results.loadingMore
            ? t('search.results.loading_more')
            : view === 'map'
              ? t('search.map.load_more')
              : t('search.results.load_more')}
        </Button>
      );
    const moreError =
      results.moreError === null ? null : (
        <Notice tone="error">{translateCode(results.moreError, 'search.unavailable')}</Notice>
      );
    if (view === 'map') {
      return (
        <div className={styles.section}>
          <ResultsMap items={results.items} />
          <div className={styles.mapBar}>
            <p className={styles.small} role="status">
              {t('search.map.showing', { count: formatCount(results.items.length, language) })}
            </p>
            {moreButton}
          </div>
          {moreError}
        </div>
      );
    }
    return (
      <>
        <ul className={listClass}>
          {results.items.map((item, index) => (
            <li key={item.id}>
              <ListingCard
                item={item}
                showDistance={showDistance}
                priority={index < 4}
                save={
                  favorites.enabled
                    ? {
                        saved: favorites.isSaved(item.id),
                        onToggle: () => {
                          favorites.toggle(item.id);
                        },
                      }
                    : undefined
                }
              />
            </li>
          ))}
        </ul>
        {results.loadingMore ? (
          <ListingSkeletonList count={4} layout={view === 'list' ? 'list' : 'grid'} />
        ) : null}
        <div ref={sentinelRef} className={styles.sentinel} aria-hidden="true" />
        {moreError}
        {moreButton}
        {results.nextCursor === null ? (
          <p className={styles.end}>{t('search.results.end')}</p>
        ) : null}
      </>
    );
  };

  return (
    <div className={styles.searchLayout}>
      {desktop ? <aside className={styles.filtersAside}>{filterPanel(true)}</aside> : null}
      <div className={styles.results}>
        <SearchBox key={state.q ?? ''} initialQuery={state.q ?? ''} onSearch={onSearchText} />
        <div className={styles.toolbar}>
          <p className={styles.small} aria-live="polite">
            {results.status === 'ready'
              ? t(results.total.exact ? 'search.results.count' : 'search.results.count_more', {
                  count: formatCount(results.total.value, language),
                })
              : ''}
          </p>
          <div className={styles.toolbarGroup}>
            <Button inline variant="secondary" aria-haspopup="dialog" onClick={onSaveSearch}>
              {t('savedSearches.save_this_search')}
            </Button>
            {desktop ? null : (
              <Button
                inline
                variant="secondary"
                aria-haspopup="dialog"
                onClick={() => {
                  setFiltersOpen(true);
                }}
              >
                {filterCount === 0
                  ? t('search.filters.open')
                  : t('search.filters.open_count', { count: filterCount })}
              </Button>
            )}
            <span className={styles.inlineField}>
              <label className={styles.label} htmlFor={`${id}-sort`}>
                {t('search.sort.title')}
              </label>
              <select
                id={`${id}-sort`}
                className={styles.select}
                value={state.sort}
                aria-describedby={hasLocation ? undefined : `${id}-sort-hint`}
                onChange={(event) => {
                  const sort = SEARCH_SORTS.find((value) => value === event.target.value);
                  if (sort !== undefined) onSort(sort);
                }}
              >
                {SEARCH_SORTS.map((sort) => (
                  <option key={sort} value={sort} disabled={sort === 'nearest' && !hasLocation}>
                    {t(`search.sort.${sort}`)}
                  </option>
                ))}
              </select>
            </span>
            <div className={styles.segmented} role="group" aria-label={t('search.view.label')}>
              {SEARCH_VIEWS.map((item) => (
                <button
                  key={item}
                  type="button"
                  className={styles.segment}
                  aria-pressed={view === item}
                  onClick={() => {
                    navigate(state, item, 'replace');
                  }}
                >
                  {t(`search.view.${item}`)}
                </button>
              ))}
            </div>
          </div>
        </div>
        {hasLocation ? null : (
          <p id={`${id}-sort-hint`} className={styles.visuallyHidden}>
            {t('search.sort.nearest_needs_location')}
          </p>
        )}
        {savedNotice === null ? null : <Notice tone="success">{t(savedNotice)}</Notice>}
        {favorites.error === null ? null : (
          <Notice tone="error">{translateCode(favorites.error)}</Notice>
        )}
        {renderResults()}
      </div>
      {saveSearchOpen ? (
        <SaveSearchDialog
          defaultName={defaultSavedSearchName(state, categories, language, t)}
          params={savedSearchParams(state, buyerLocation)}
          onClose={() => {
            setSaveSearchOpen(false);
          }}
          onSaved={(alertsEnabled) => {
            setSaveSearchOpen(false);
            setSavedNotice(alertsEnabled ? 'savedSearches.saved' : 'savedSearches.saved_no_alerts');
          }}
        />
      ) : null}
      {filtersOpen && !desktop ? (
        <Dialog
          title={t('search.filters.title')}
          closeLabel={t('common.close')}
          variant="sheet"
          onClose={() => {
            setFiltersOpen(false);
          }}
        >
          {filterPanel(false)}
        </Dialog>
      ) : null}
    </div>
  );
}
