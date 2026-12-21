'use client';

import {
  categoryPath,
  cityPath,
  type CategoryDetail,
  type CategoryTreeNode,
  type City,
  type ListingSearchResult,
} from '@bholtav/validation';
import Link from 'next/link';
import { LocationPicker } from '@/components/browse/LocationPicker';
import { SearchExperience } from '@/components/browse/SearchExperience';
import styles from '@/components/browse/Browse.module.css';
import { localizedText } from '@/lib/browse/format';
import type { BuyerLocation } from '@/lib/browse/location';
import type { LockedSearch, SearchState, SearchView } from '@/lib/browse/search-url';
import { useI18n } from '@/lib/i18n/I18nProvider';

export interface BrowseScreenProps {
  /** The page's category (category and city + category pages). */
  category: CategoryDetail | null;
  /** The page's city (city and city + category pages). */
  city: City | null;
  basePath: string;
  initialState: SearchState;
  initialView: SearchView;
  locked: LockedSearch;
  lockedParams: readonly string[];
  initialPage: ListingSearchResult | null;
  categories: readonly CategoryTreeNode[];
  buyerLocation: BuyerLocation | null;
}

/**
 * Category, city and city + category pages: breadcrumb, heading, links one level down, then the
 * results (first page rendered on the server for search engines) with the usual filters.
 */
export function BrowseScreen({
  category,
  city,
  basePath,
  initialState,
  initialView,
  locked,
  lockedParams,
  initialPage,
  categories,
  buyerLocation,
}: BrowseScreenProps) {
  const { t, language } = useI18n();
  const categoryName = category === null ? null : localizedText(category.name, language);
  const cityName = city === null ? null : localizedText(city.name, language);

  const title =
    categoryName !== null && cityName !== null
      ? t('browse.city_category.title', { category: categoryName, city: cityName })
      : cityName !== null
        ? t('browse.city.title', { city: cityName })
        : t('browse.category.title', { category: categoryName ?? '' });

  const crumbs: { label: string; href: string }[] = [{ label: t('tabs.home'), href: '/' }];
  if (city !== null && cityName !== null) {
    crumbs.push({ label: cityName, href: cityPath(city.slug) });
  }
  if (category !== null && categoryName !== null) {
    if (category.parent !== null) {
      crumbs.push({
        label: localizedText(category.parent.name, language),
        href:
          city === null
            ? categoryPath(category.parent.slug)
            : cityPath(city.slug, category.parent.slug),
      });
    }
    crumbs.push({
      label: categoryName,
      href: city === null ? categoryPath(category.slug) : cityPath(city.slug, category.slug),
    });
  }

  // One level down: sub-categories, or (on a city page) the city's categories.
  const below =
    category !== null
      ? {
          heading: t('browse.subcategories', { category: categoryName ?? '' }),
          links: category.children.map((child) => ({
            label: localizedText(child.name, language),
            href: city === null ? categoryPath(child.slug) : cityPath(city.slug, child.slug),
          })),
        }
      : city !== null
        ? {
            heading: t('browse.city.categories', { city: cityName ?? '' }),
            links: categories.map((top) => ({
              label: localizedText(top.name, language),
              href: cityPath(city.slug, top.slug),
            })),
          }
        : null;

  return (
    <div className={styles.page}>
      <nav className={styles.breadcrumb} aria-label={t('browse.breadcrumb')}>
        <ol>
          {crumbs.map((crumb, index) => (
            <li key={crumb.href}>
              {index === crumbs.length - 1 ? (
                <span aria-current="page">{crumb.label}</span>
              ) : (
                <Link href={crumb.href}>{crumb.label}</Link>
              )}
            </li>
          ))}
        </ol>
      </nav>
      <div className={styles.sectionHeader}>
        <h1 className={styles.h1}>{title}</h1>
        {city === null ? <LocationPicker location={buyerLocation} /> : null}
      </div>
      {below === null || below.links.length === 0 ? null : (
        <section className={styles.section} aria-label={below.heading}>
          <ul className={styles.chips}>
            {below.links.map((link) => (
              <li key={link.href}>
                <Link href={link.href} className={styles.chip}>
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <SearchExperience
        basePath={basePath}
        initialState={initialState}
        initialView={initialView}
        locked={locked}
        lockedParams={lockedParams}
        categories={categories}
        buyerLocation={buyerLocation}
        initialPage={initialPage}
        showDistance={city === null}
      />
    </div>
  );
}
