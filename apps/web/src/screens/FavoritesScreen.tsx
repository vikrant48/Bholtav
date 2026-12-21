'use client';

import { favoritesList, type Client, type Favorite } from '@bholtav/api-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import browseStyles from '@/components/browse/Browse.module.css';
import { Button, LinkButton } from '@/components/Button';
import styles from '@/components/favorites/Favorites.module.css';
import { SavedListingItem } from '@/components/favorites/SavedListingItem';
import { Notice } from '@/components/Notice';
import { apiError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/AuthProvider';
import { setFavorite } from '@/lib/favorites/favorites';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { formatPrice } from '@/lib/sell/format';

/** Favourites per page. */
const PAGE_SIZE = 20;

type PageResult =
  { ok: true; items: readonly Favorite[]; nextCursor: string | null } | { ok: false; key: string };

async function fetchPage(client: Client, cursor: string | null): Promise<PageResult> {
  try {
    const { data, error } = await favoritesList({
      client,
      query: { limit: String(PAGE_SIZE), ...(cursor === null ? {} : { cursor }) },
    });
    if (data === undefined) return { ok: false, key: apiError(error).key };
    return { ok: true, items: data.items, nextCursor: data.nextCursor };
  } catch (thrown) {
    return { ok: false, key: apiError(thrown).key };
  }
}

type ListState =
  | { status: 'loading' }
  | { status: 'error'; key: string }
  | {
      status: 'ready';
      items: readonly Favorite[];
      nextCursor: string | null;
      loadingMore: boolean;
      moreError: string | null;
    };

/** "Favourites": the saved listings, newest first, with price drops and a Remove button. */
export function FavoritesScreen() {
  const { t, translateCode, language } = useI18n();
  const { client } = useAuth();
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchPage(client, null).then((result) => {
      if (!active) return;
      setList(
        result.ok
          ? {
              status: 'ready',
              items: result.items,
              nextCursor: result.nextCursor,
              loadingMore: false,
              moreError: null,
            }
          : { status: 'error', key: result.key },
      );
    });
    return () => {
      active = false;
    };
  }, [client, reload]);

  const sentinelRef = useRef<HTMLDivElement>(null);
  const cursor = list.status === 'ready' && !list.loadingMore ? list.nextCursor : null;

  const loadMore = useCallback(async () => {
    if (cursor === null) return;
    setList((current) =>
      current.status === 'ready' ? { ...current, loadingMore: true, moreError: null } : current,
    );
    const result = await fetchPage(client, cursor);
    setList((current) => {
      if (current.status !== 'ready') return current;
      if (!result.ok) return { ...current, loadingMore: false, moreError: result.key };
      // A listing removed meanwhile can shift the pages: skip ones already shown.
      const shown = new Set(current.items.map((item) => item.listing.id));
      return {
        ...current,
        items: [...current.items, ...result.items.filter((item) => !shown.has(item.listing.id))],
        nextCursor: result.nextCursor,
        loadingMore: false,
      };
    });
  }, [client, cursor]);

  const canLoadMore = cursor !== null && list.status === 'ready' && list.moreError === null;

  // Infinite scroll: load the next page when the end of the list comes near.
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!canLoadMore || sentinel === null || typeof IntersectionObserver === 'undefined') return;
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
  }, [canLoadMore, loadMore]);

  const remove = async (favorite: Favorite) => {
    setBusy(favorite.listing.id);
    setActionError(null);
    const result = await setFavorite(client, favorite.listing.id, false);
    setBusy(null);
    if (!result.ok) {
      setActionError(result.key);
      return;
    }
    setList((current) =>
      current.status === 'ready'
        ? {
            ...current,
            items: current.items.filter((item) => item.listing.id !== favorite.listing.id),
          }
        : current,
    );
  };

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <h1 className={styles.title}>{t('favorites.title')}</h1>
        <LinkButton href="/recently-viewed" inline variant="secondary">
          {t('recentlyViewed.title')}
        </LinkButton>
      </div>
      {actionError === null ? null : <Notice tone="error">{translateCode(actionError)}</Notice>}
      {list.status === 'loading' ? <p role="status">{t('common.loading')}</p> : null}
      {list.status === 'error' ? (
        <>
          <Notice tone="error">{translateCode(list.key)}</Notice>
          <Button
            inline
            variant="secondary"
            onClick={() => {
              setList({ status: 'loading' });
              setReload((value) => value + 1);
            }}
          >
            {t('common.retry')}
          </Button>
        </>
      ) : null}
      {list.status === 'ready' && list.items.length === 0 ? (
        <div className={browseStyles.empty}>
          <h2 className={browseStyles.emptyTitle}>{t('favorites.empty.title')}</h2>
          <p className={browseStyles.muted}>{t('favorites.empty.body')}</p>
          <LinkButton href="/search" inline variant="secondary">
            {t('tabs.search')}
          </LinkButton>
        </div>
      ) : null}
      {list.status === 'ready' && list.items.length > 0 ? (
        <ul className={styles.items}>
          {list.items.map((favorite) => (
            <SavedListingItem
              key={favorite.listing.id}
              listing={favorite.listing}
              badges={
                favorite.priceDropped && favorite.listing.status !== 'unavailable' ? (
                  <span className={[browseStyles.badge, browseStyles.badgeSuccess].join(' ')}>
                    {t('favorites.price_dropped', {
                      price: formatPrice(favorite.priceAtSavePaise, language),
                    })}
                  </span>
                ) : null
              }
              actions={
                <Button
                  inline
                  variant="ghost"
                  busy={busy === favorite.listing.id}
                  disabled={busy !== null}
                  aria-label={t('favorites.unsave_label', { title: favorite.listing.title })}
                  onClick={() => {
                    void remove(favorite);
                  }}
                >
                  {t('favorites.remove')}
                </Button>
              }
            />
          ))}
        </ul>
      ) : null}
      <div ref={sentinelRef} className={browseStyles.sentinel} aria-hidden="true" />
      {list.status === 'ready' && list.moreError !== null ? (
        <Notice tone="error">{translateCode(list.moreError)}</Notice>
      ) : null}
      {list.status === 'ready' && list.nextCursor !== null ? (
        <Button
          variant="secondary"
          busy={list.loadingMore}
          onClick={() => {
            void loadMore();
          }}
        >
          {list.loadingMore ? t('common.loading') : t('search.results.load_more')}
        </Button>
      ) : null}
      {list.status === 'ready' && list.items.length > 0 && list.nextCursor === null ? (
        <p className={browseStyles.end}>{t('favorites.end')}</p>
      ) : null}
    </div>
  );
}
