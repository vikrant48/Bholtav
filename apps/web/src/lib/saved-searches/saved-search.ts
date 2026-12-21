import { savedSearchesMarkSeen, type Client, type SavedSearch } from '@bholtav/api-client';
import {
  SAVED_SEARCH_NAME_MAX,
  type CategoryTreeNode,
  type SupportedLanguage,
} from '@bholtav/validation';
import { findCategoryByRef } from '@/lib/browse/categories';
import { localizedText } from '@/lib/browse/format';
import { queryString, searchApiParams, type SearchState } from '@/lib/browse/search-url';
import type { I18nContextValue } from '@/lib/i18n/I18nProvider';

/** Parameters that belong to one page of results, never to a saved search. */
const PAGE_PARAMS = ['cursor', 'limit'] as const;

/**
 * The search to save, as GET /v1/search/listings parameters without paging. The buyer's location
 * is included only when the search depends on it (a distance filter or "nearest" sort); otherwise
 * the same search saved from two places would count as two different searches.
 */
export function savedSearchParams(
  state: SearchState,
  buyer: { lat: number; lng: number } | null,
): Record<string, string> {
  const needsLocation = state.radiusKm !== undefined || state.sort === 'nearest';
  const params = searchApiParams(state, needsLocation ? buyer : null);
  for (const name of PAGE_PARAMS) Reflect.deleteProperty(params, name);
  return params;
}

/** Cuts `text` to the saved-search name limit (by characters, not UTF-16 units). */
export function clampName(text: string): string {
  const chars = Array.from(text.trim());
  return chars.length <= SAVED_SEARCH_NAME_MAX
    ? chars.join('')
    : `${chars.slice(0, SAVED_SEARCH_NAME_MAX - 1).join('')}…`;
}

/** A readable default name: the search text, the category, both, or "All items". */
export function defaultSavedSearchName(
  state: Pick<SearchState, 'q' | 'category'>,
  categories: readonly CategoryTreeNode[],
  language: SupportedLanguage,
  t: I18nContextValue['t'],
): string {
  const place = findCategoryByRef(categories, state.category);
  const category = place === null ? null : localizedText(place.category.name, language);
  const query = state.q?.trim() ?? '';
  if (query !== '' && category !== null) {
    return clampName(t('savedSearches.default_name.query_in_category', { query, category }));
  }
  if (query !== '') return clampName(query);
  if (category !== null) return clampName(category);
  return t('savedSearches.default_name.all');
}

/** The search page of a saved search. */
export function savedSearchHref(params: Readonly<Record<string, string>>): string {
  return `/search${queryString(params)}`;
}

/** Opens a saved search: marks its matches as seen (best effort), then shows its results. */
export async function openSavedSearch(
  client: Client,
  search: Pick<SavedSearch, 'id' | 'params'>,
  push: (href: string) => void,
): Promise<void> {
  try {
    await savedSearchesMarkSeen({ client, path: { id: search.id } });
  } catch {
    // The "new" count simply stays until the next visit.
  }
  push(savedSearchHref(search.params));
}
