'use client';

import { feedHome, type Client } from '@bholtav/api-client';
import {
  categoryPath,
  CITIES,
  cityPath,
  type CategoryTreeNode,
  type HomeFeed,
  type HomeFeedSectionId,
} from '@bholtav/validation';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ListingCard, ListingSkeletonList } from '@/components/browse/ListingCard';
import { LocationPicker } from '@/components/browse/LocationPicker';
import { SearchBox } from '@/components/browse/SearchBox';
import styles from '@/components/browse/Browse.module.css';
import { Button } from '@/components/Button';
import { RecentlyViewedRow } from '@/components/favorites/RecentlyViewedRow';
import { Notice } from '@/components/Notice';
import { apiError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/AuthProvider';
import { localizedText } from '@/lib/browse/format';
import { useSavedIds } from '@/lib/favorites/use-saved-ids';
import type { BuyerLocation } from '@/lib/browse/location';
import { queryString } from '@/lib/browse/search-url';
import { useI18n } from '@/lib/i18n/I18nProvider';

/** Cities linked from the home page (the most populous first). */
const POPULAR_CITY_COUNT = 16;
const ROW_SKELETONS = 5;

export interface HomeScreenProps {
  /** The feed rendered on the server for an anonymous visitor (null when it failed). */
  initialFeed: HomeFeed | null;
  /** Top-level categories (with their sub-categories). */
  categories: readonly CategoryTreeNode[];
  /** The buyer location from the cookie (null: all of India). */
  location: BuyerLocation | null;
}

type FeedState =
  { status: 'loading' } | { status: 'ready'; feed: HomeFeed } | { status: 'error'; key: string };

async function loadFeed(client: Client, location: BuyerLocation | null): Promise<FeedState> {
  try {
    const { data, error } = await feedHome({
      client,
      query: location === null ? {} : { lat: String(location.lat), lng: String(location.lng) },
    });
    return data === undefined
      ? { status: 'error', key: apiError(error).key }
      : { status: 'ready', feed: data };
  } catch (thrown) {
    return { status: 'error', key: apiError(thrown).key };
  }
}

/** "See all" link of a feed section. */
function sectionHref(id: HomeFeedSectionId, feed: HomeFeed): string {
  switch (id) {
    case 'near_you':
      return feed.location === null
        ? '/search'
        : `/search${queryString({
            sort: 'nearest',
            lat: String(feed.location.lat),
            lng: String(feed.location.lng),
          })}`;
    case 'recommended':
      return '/search';
    case 'new':
      return '/search';
  }
}

/**
 * Home: search, categories, feed rows (near you, recommended, just listed) and city links.
 * The server renders it for everyone (indexed); a signed-in user's browser fetches the feed again
 * with their session, so their own listings are left out and their default location is used.
 */
export function HomeScreen({ initialFeed, categories, location }: HomeScreenProps) {
  const { t, translateCode, language } = useI18n();
  const { status, session, profile, client } = useAuth();
  const userId = status === 'signed-in' ? (session?.user.id ?? null) : null;
  const [personal, setPersonal] = useState<{ key: string; state: FeedState } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const locationKey = location === null ? '' : `${String(location.lat)},${String(location.lng)}`;
  /** Whose feed this is (anonymous visitors use the server's). */
  const feedKey =
    userId === null && initialFeed !== null
      ? null
      : `${userId ?? ''}|${locationKey}|${String(attempt)}`;

  const locationRef = useRef(location);
  useEffect(() => {
    locationRef.current = location;
  });

  useEffect(() => {
    if (feedKey === null) return;
    let active = true;
    void loadFeed(client, locationRef.current).then((state) => {
      if (active) setPersonal({ key: feedKey, state });
    });
    return () => {
      active = false;
    };
    // The location is part of feedKey.
  }, [client, feedKey]);

  const state: FeedState =
    feedKey === null
      ? initialFeed === null
        ? { status: 'loading' }
        : { status: 'ready', feed: initialFeed }
      : personal?.key === feedKey
        ? personal.state
        : userId !== null && initialFeed !== null
          ? // Until the personal feed arrives, keep showing the public one.
            { status: 'ready', feed: initialFeed }
          : { status: 'loading' };

  const sections =
    state.status === 'ready'
      ? state.feed.sections.filter((section) => section.items.length > 0)
      : [];
  const readyFeed = state.status === 'ready' ? state.feed : null;
  const feedIds = useMemo(
    () =>
      readyFeed === null
        ? []
        : readyFeed.sections.flatMap((section) => section.items.map((item) => item.id)),
    [readyFeed],
  );
  const favorites = useSavedIds(feedIds);

  return (
    <div className={styles.page}>
      <section className={styles.hero}>
        <h1 className={styles.heroTitle}>{t('app.name')}</h1>
        <p className={styles.heroTagline}>{t('app.tagline')}</p>
        {profile === null ? null : (
          <p className={styles.muted}>{t('home.greeting', { name: profile.displayName })}</p>
        )}
        <SearchBox />
        <LocationPicker location={location} />
      </section>

      {categories.length === 0 ? null : (
        <section className={styles.section} aria-labelledby="home-categories">
          <h2 id="home-categories" className={styles.sectionTitle}>
            {t('browse.home.categories')}
          </h2>
          <ul className={styles.tiles}>
            {categories.map((category) => (
              <li key={category.id}>
                <Link href={categoryPath(category.slug)} className={styles.tile}>
                  {localizedText(category.name, language)}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <RecentlyViewedRow />

      {favorites.error === null ? null : (
        <Notice tone="error">{translateCode(favorites.error)}</Notice>
      )}

      {state.status === 'loading' ? (
        <section className={styles.section}>
          <ListingSkeletonList count={ROW_SKELETONS} layout="row" />
        </section>
      ) : null}
      {state.status === 'error' ? (
        <section className={styles.section}>
          <Notice tone="error">{translateCode(state.key, 'search.unavailable')}</Notice>
          <Button
            inline
            variant="secondary"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
          >
            {t('common.retry')}
          </Button>
        </section>
      ) : null}
      {state.status === 'ready' && sections.length === 0 ? (
        <p className={styles.muted}>{t('browse.home.empty')}</p>
      ) : null}
      {state.status === 'ready'
        ? sections.map((section) => (
            <section
              key={section.id}
              className={styles.section}
              aria-labelledby={`home-${section.id}`}
            >
              <div className={styles.sectionHeader}>
                <h2 id={`home-${section.id}`} className={styles.sectionTitle}>
                  {t(`browse.home.${section.id}`)}
                </h2>
                <Link href={sectionHref(section.id, state.feed)}>{t('common.see_all')}</Link>
              </div>
              <ul className={styles.row}>
                {section.items.map((item) => (
                  <li key={item.id}>
                    <ListingCard
                      item={item}
                      headingLevel={3}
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
            </section>
          ))
        : null}

      <section className={styles.section} aria-labelledby="home-cities">
        <h2 id="home-cities" className={styles.sectionTitle}>
          {t('browse.cities')}
        </h2>
        <ul className={styles.chips}>
          {CITIES.slice(0, POPULAR_CITY_COUNT).map((city) => (
            <li key={city.slug}>
              <Link href={cityPath(city.slug)} className={styles.chip}>
                {localizedText(city.name, language)}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
