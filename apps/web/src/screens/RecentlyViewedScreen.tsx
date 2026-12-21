'use client';

import type { RecentlyViewedItem } from '@bholtav/api-client';
import { useEffect, useState } from 'react';
import browseStyles from '@/components/browse/Browse.module.css';
import { Button, LinkButton } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import styles from '@/components/favorites/Favorites.module.css';
import { SavedListingItem } from '@/components/favorites/SavedListingItem';
import { Notice } from '@/components/Notice';
import { useAuth } from '@/lib/auth/AuthProvider';
import { relativeTime } from '@/lib/browse/format';
import { clearRecentlyViewed, loadRecentlyViewed } from '@/lib/favorites/recently-viewed';
import { useI18n } from '@/lib/i18n/I18nProvider';

type ListState =
  | { status: 'loading' }
  | { status: 'error'; key: string }
  | { status: 'ready'; items: readonly RecentlyViewedItem[] };

/**
 * "Recently viewed": the listings the user opened (newest first, the same on every device), with
 * "Clear". The history is kept on the account (TODO(DPDP export): include it in the data export).
 */
export function RecentlyViewedScreen() {
  const { t, translateCode, language } = useI18n();
  const { client } = useAuth();
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cleared, setCleared] = useState(false);

  useEffect(() => {
    let active = true;
    void loadRecentlyViewed(client).then((result) => {
      if (!active) return;
      setList(
        result.ok ? { status: 'ready', items: result.items } : { status: 'error', key: result.key },
      );
    });
    return () => {
      active = false;
    };
  }, [client, reload]);

  const onClear = async () => {
    setBusy(true);
    setError(null);
    const key = await clearRecentlyViewed(client);
    setBusy(false);
    if (key !== null) {
      setError(key);
      return;
    }
    setConfirming(false);
    setCleared(true);
    setList({ status: 'ready', items: [] });
  };

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <h1 className={styles.title}>{t('recentlyViewed.title')}</h1>
        {list.status === 'ready' && list.items.length > 0 ? (
          <Button
            inline
            variant="secondary"
            onClick={() => {
              setError(null);
              setCleared(false);
              setConfirming(true);
            }}
          >
            {t('recentlyViewed.clear')}
          </Button>
        ) : null}
      </div>
      {cleared ? <Notice tone="success">{t('recentlyViewed.cleared')}</Notice> : null}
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
          <h2 className={browseStyles.emptyTitle}>{t('recentlyViewed.empty.title')}</h2>
          <p className={browseStyles.muted}>{t('recentlyViewed.empty.body')}</p>
          <LinkButton href="/search" inline variant="secondary">
            {t('tabs.search')}
          </LinkButton>
        </div>
      ) : null}
      {list.status === 'ready' && list.items.length > 0 ? (
        <ul className={styles.items}>
          {list.items.map((item) => (
            <SavedListingItem
              key={item.listing.id}
              listing={item.listing}
              badges={
                <span className={styles.meta}>
                  <time dateTime={item.viewedAt} suppressHydrationWarning>
                    {relativeTime(item.viewedAt, language)}
                  </time>
                </span>
              }
            />
          ))}
        </ul>
      ) : null}
      <ConfirmDialog
        open={confirming}
        title={t('recentlyViewed.clear')}
        body={t('recentlyViewed.clear_confirm')}
        confirmLabel={t('recentlyViewed.clear')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onConfirm={() => {
          void onClear();
        }}
        onCancel={() => {
          setConfirming(false);
        }}
      >
        {error === null ? null : <Notice tone="error">{translateCode(error)}</Notice>}
      </ConfirmDialog>
    </div>
  );
}
