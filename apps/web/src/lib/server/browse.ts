import 'server-only';
import {
  categoryPath,
  categorySlugSchema,
  cityPath,
  type CategoryDetail,
  type CategoryTreeNode,
  type City,
  type ListingSearchResult,
} from '@bholtav/validation';
import type { Metadata } from 'next';
import { localizedText } from '@/lib/browse/format';
import type { BuyerLocation } from '@/lib/browse/location';
import { getRequestLanguage, getServerTranslator } from '@/lib/i18n/server';
import { breadcrumbJsonLd, type BreadcrumbItem } from '@/lib/seo/json-ld';
import { browseMetadata } from '@/lib/seo/metadata';
import { absoluteUrl } from '@/lib/seo/site-url';
import {
  parseSearchState,
  parseSearchView,
  searchApiParams,
  type LockedSearch,
  type RawSearchParams,
  type SearchState,
  type SearchView,
} from '@/lib/browse/search-url';
import { getCategory, getCategoryTree, searchListingsOnServer } from './api';
import { getBuyerLocation } from './buyer-location';

/** A category page's category: by slug (null when the slug is not a known category). */
export async function loadCategory(slug: string): Promise<CategoryDetail | null> {
  if (!categorySlugSchema.safeParse(slug).success) return null;
  return getCategory(slug);
}

export interface BrowseTarget {
  readonly category: CategoryDetail | null;
  readonly city: City | null;
}

/** The canonical path of a browse page (without filters). */
export function browsePath({ category, city }: BrowseTarget): string {
  if (city !== null) return cityPath(city.slug, category?.slug);
  return categoryPath(category?.slug ?? '');
}

/**
 * Title, description, canonical URL and Open Graph of a browse page, plus its BreadcrumbList
 * structured data (in the request's language).
 */
export async function browseSeo(
  target: BrowseTarget,
): Promise<{ metadata: Metadata; breadcrumb: Record<string, unknown> }> {
  const [t, { language }] = await Promise.all([getServerTranslator(), getRequestLanguage()]);
  const { category, city } = target;
  const categoryName = category === null ? '' : localizedText(category.name, language);
  const cityName = city === null ? '' : localizedText(city.name, language);
  const state = city?.state ?? '';
  const [title, description] =
    category !== null && city !== null
      ? [
          t('browse.city_category.title', { category: categoryName, city: cityName }),
          t('browse.city_category.description', { category: categoryName, city: cityName, state }),
        ]
      : city !== null
        ? [
            t('browse.city.title', { city: cityName }),
            t('browse.city.description', { city: cityName, state }),
          ]
        : [
            t('browse.category.title', { category: categoryName }),
            t('browse.category.description', { category: categoryName }),
          ];

  const crumbs: BreadcrumbItem[] = [{ name: t('tabs.home'), url: absoluteUrl('/') }];
  if (city !== null) crumbs.push({ name: cityName, url: absoluteUrl(cityPath(city.slug)) });
  if (category !== null) {
    if (category.parent !== null) {
      crumbs.push({
        name: localizedText(category.parent.name, language),
        url: absoluteUrl(
          city === null
            ? categoryPath(category.parent.slug)
            : cityPath(city.slug, category.parent.slug),
        ),
      });
    }
    crumbs.push({ name: categoryName, url: absoluteUrl(browsePath(target)) });
  }

  return {
    metadata: browseMetadata({
      title,
      description,
      url: absoluteUrl(browsePath(target)),
      siteName: t('app.name'),
    }),
    breadcrumb: breadcrumbJsonLd(crumbs),
  };
}

/** Everything a category / city page renders on the server. */
export interface BrowseData {
  readonly state: SearchState;
  readonly view: SearchView;
  readonly locked: LockedSearch;
  /** URL parameters the page fixes (left out of its query string). */
  readonly lockedParams: readonly string[];
  /** First page of results (null when search was unavailable: the browser retries). */
  readonly page: ListingSearchResult | null;
  readonly categories: readonly CategoryTreeNode[];
  readonly buyerLocation: BuyerLocation | null;
}

/**
 * The search of a browse page: the page's category and/or city (centre + radius) are fixed, and
 * any other filters come from the query string (`/c/mobiles?condition=good`).
 */
export async function loadBrowse(target: BrowseTarget, raw: RawSearchParams): Promise<BrowseData> {
  const lockedParams = [
    ...(target.category === null ? [] : ['category']),
    ...(target.city === null ? [] : ['lat', 'lng', 'radiusKm']),
  ];
  const params: Record<string, string | readonly string[] | undefined> = { ...raw };
  for (const name of lockedParams) Reflect.deleteProperty(params, name);
  if (target.category !== null) params.category = target.category.slug;
  if (target.city !== null) {
    params.lat = String(target.city.lat);
    params.lng = String(target.city.lng);
    params.radiusKm = String(target.city.radiusKm);
  }
  const state = parseSearchState(params);
  const buyerLocation = await getBuyerLocation();
  const [page, categories] = await Promise.all([
    searchListingsOnServer(searchApiParams(state, buyerLocation)).catch(
      (): ListingSearchResult | null => null,
    ),
    getCategoryTree().catch((): CategoryTreeNode[] => []),
  ]);
  return {
    state,
    view: parseSearchView(raw),
    locked: { category: target.category !== null, location: target.city !== null },
    lockedParams,
    page,
    categories,
    buyerLocation,
  };
}
