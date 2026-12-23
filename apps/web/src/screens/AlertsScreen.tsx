'use client';

import {
  notificationsList,
  notificationsMarkRead,
  savedSearchesList,
  type Client,
  type Notification,
} from '@bholtav/api-client';
import { SavedSearchErrorCode } from '@bholtav/validation';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import browseStyles from '@/components/browse/Browse.module.css';
import { Button, LinkButton } from '@/components/Button';
import styles from '@/components/favorites/Favorites.module.css';
import { Notice } from '@/components/Notice';
import { alertHref, alertText, announceAlertsChanged } from '@/lib/alerts/alerts';
import { apiError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/AuthProvider';
import { relativeTime } from '@/lib/browse/format';
import { useChatEvent } from '@/lib/chat/ChatRealtimeProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { openSavedSearch } from '@/lib/saved-searches/saved-search';

/** Alerts per page. */
const PAGE_SIZE = 20;

type PageResult =
  | { ok: true; items: readonly Notification[]; nextCursor: string | null; unreadCount: number }
  | { ok: false; key: string };

async function fetchPage(client: Client, cursor: string | null): Promise<PageResult> {
  try {
    const { data, error } = await notificationsList({
      client,
      query: { limit: String(PAGE_SIZE), ...(cursor === null ? {} : { cursor }) },
    });
    if (data === undefined) return { ok: false, key: apiError(error).key };
    return { ok: true, ...data };
  } catch (thrown) {
    return { ok: false, key: apiError(thrown).key };
  }
}

/** Marks alerts as read (`ids`) or all of them (`'all'`). Returns an error key or null. */
async function markRead(client: Client, which: readonly string[] | 'all'): Promise<string | null> {
  try {
    const { error, response } = await notificationsMarkRead({
      client,
      body: which === 'all' ? { all: true } : { ids: [...which] },
    });
    if (response?.ok === true) {
      announceAlertsChanged();
      return null;
    }
    return apiError(error).key;
  } catch (thrown) {
    return apiError(thrown).key;
  }
}

type ListState =
  | { status: 'loading' }
  | { status: 'error'; key: string }
  | {
      status: 'ready';
      items: readonly Notification[];
      nextCursor: string | null;
      unreadCount: number;
      loadingMore: boolean;
      moreError: string | null;
    };

/**
 * "Alerts", the notification center: new items for saved searches, price drops on favourites,
 * offer updates and order updates (Step 17), newest first. Chat messages are push only and
 * never listed here (user decision). Opening an alert marks it read and opens its chat, order,
 * product page or saved search. New alerts appear live (`notification:created` on the realtime
 * connection). Push and its settings (Step 16) work on these same rows.
 */
export function AlertsScreen() {
  const { t, translateCode, language } = useI18n();
  const { client } = useAuth();
  const router = useRouter();
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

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
              unreadCount: result.unreadCount,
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
      const shown = new Set(current.items.map((item) => item.id));
      return {
        ...current,
        items: [...current.items, ...result.items.filter((item) => !shown.has(item.id))],
        nextCursor: result.nextCursor,
        unreadCount: result.unreadCount,
        loadingMore: false,
      };
    });
  }, [client, cursor]);

  // A new alert was created: add the newest ones on top (the list may be scrolled further).
  useChatEvent('notification', () => {
    void fetchPage(client, null).then((result) => {
      if (!result.ok) return;
      setList((current) => {
        if (current.status !== 'ready') return current;
        const shown = new Set(current.items.map((item) => item.id));
        const added = result.items.filter((item) => !shown.has(item.id));
        return { ...current, items: [...added, ...current.items], unreadCount: result.unreadCount };
      });
    });
  });

  const canLoadMore = cursor !== null && list.status === 'ready' && list.moreError === null;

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

  /** Shows alerts as read here at once (the API call runs alongside). */
  const markReadLocally = (ids: ReadonlySet<string> | 'all') => {
    const now = new Date().toISOString();
    setList((current) => {
      if (current.status !== 'ready') return current;
      let changed = 0;
      const items = current.items.map((item) => {
        if (item.readAt !== null || (ids !== 'all' && !ids.has(item.id))) return item;
        changed += 1;
        return { ...item, readAt: now };
      });
      return {
        ...current,
        items,
        unreadCount: ids === 'all' ? 0 : Math.max(0, current.unreadCount - changed),
      };
    });
  };

  const onMarkAllRead = async () => {
    setBusy(true);
    setActionError(null);
    const key = await markRead(client, 'all');
    setBusy(false);
    if (key === null) markReadLocally('all');
    else setActionError(key);
  };

  const onOpen = async (alert: Notification) => {
    setActionError(null);
    if (alert.readAt === null) {
      markReadLocally(new Set([alert.id]));
      void markRead(client, [alert.id]);
    }
    if (alert.type !== 'saved_search.new_matches' || alert.data.count === 1) {
      const href = alertHref(alert);
      if (href !== '/alerts') router.push(href);
      return;
    }
    // Several new matches: the alert only names its saved search: look up its parameters (at most 20 searches).
    try {
      const { data, error } = await savedSearchesList({ client });
      if (data === undefined) {
        setActionError(apiError(error).key);
        return;
      }
      const search = data.items.find((item) => item.id === alert.data.savedSearchId);
      if (search === undefined) {
        setActionError(SavedSearchErrorCode.NotFound);
        return;
      }
      await openSavedSearch(client, search, (href) => {
        router.push(href);
      });
    } catch (thrown) {
      setActionError(apiError(thrown).key);
    }
  };

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <h1 className={styles.title}>{t('alerts.title')}</h1>
        {list.status === 'ready' && list.unreadCount > 0 ? (
          <div className={styles.actions}>
            <span className={styles.meta}>
              {t('alerts.unread_count', { count: list.unreadCount })}
            </span>
            <Button
              inline
              variant="secondary"
              busy={busy}
              onClick={() => {
                void onMarkAllRead();
              }}
            >
              {t('alerts.mark_all_read')}
            </Button>
          </div>
        ) : null}
      </div>
      <div className={styles.actions}>
        <LinkButton href="/saved-searches" inline variant="secondary">
          {t('savedSearches.title')}
        </LinkButton>
        <LinkButton href="/favorites" inline variant="secondary">
          {t('favorites.title')}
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
          <h2 className={browseStyles.emptyTitle}>{t('alerts.empty.title')}</h2>
          <p className={browseStyles.muted}>{t('alerts.empty.body')}</p>
        </div>
      ) : null}
      {list.status === 'ready' && list.items.length > 0 ? (
        <ul className={styles.items}>
          {list.items.map((alert) => (
            <li
              key={alert.id}
              className={[styles.item, alert.readAt === null ? styles.unread : null]
                .filter(Boolean)
                .join(' ')}
            >
              <button
                type="button"
                className={styles.alertButton}
                onClick={() => {
                  void onOpen(alert);
                }}
              >
                <span className={alert.readAt === null ? styles.price : undefined}>
                  {alertText(alert, t, language)}
                </span>
                <span className={styles.meta}>
                  <time dateTime={alert.createdAt} suppressHydrationWarning>
                    {relativeTime(alert.createdAt, language)}
                  </time>
                </span>
              </button>
            </li>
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
        <p className={browseStyles.end}>{t('alerts.end')}</p>
      ) : null}
    </div>
  );
}
