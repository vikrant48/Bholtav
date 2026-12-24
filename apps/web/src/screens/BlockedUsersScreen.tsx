'use client';

import type { BlockedUser } from '@bholtav/validation';
import { useEffect, useState } from 'react';
import { Button } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import styles from '@/components/moderation/Moderation.module.css';
import { Notice } from '@/components/Notice';
import { Screen, screenStyles } from '@/components/Screen';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { loadBlockedUsers, unblockUser } from '@/lib/moderation/moderation-api';
import { formatDate } from '@/lib/sell/format';

type ListState =
  | { status: 'loading' }
  | { status: 'error'; key: string }
  | {
      status: 'ready';
      items: readonly BlockedUser[];
      nextCursor: string | null;
      loadingMore: boolean;
      moreError: string | null;
    };

/**
 * "Blocked users" (settings, Step 19): the people the caller blocked, newest first, with Unblock
 * (asks first). Cursor paging with "Show more". Only the caller's own blocks are listed.
 */
export function BlockedUsersScreen() {
  const { t, translateCode, language } = useI18n();
  const { client } = useAuth();
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  const [confirming, setConfirming] = useState<BlockedUser | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unblocked, setUnblocked] = useState(false);

  useEffect(() => {
    let active = true;
    void loadBlockedUsers(client, null).then((result) => {
      if (!active) return;
      setList(
        result.ok
          ? {
              status: 'ready',
              items: result.data.items,
              nextCursor: result.data.nextCursor,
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

  const loadMore = async () => {
    if (list.status !== 'ready' || list.nextCursor === null || list.loadingMore) return;
    const cursor = list.nextCursor;
    setList({ ...list, loadingMore: true, moreError: null });
    const result = await loadBlockedUsers(client, cursor);
    setList((current) => {
      if (current.status !== 'ready') return current;
      if (!result.ok) return { ...current, loadingMore: false, moreError: result.key };
      const known = new Set(current.items.map((item) => item.id));
      return {
        ...current,
        items: [...current.items, ...result.data.items.filter((item) => !known.has(item.id))],
        nextCursor: result.data.nextCursor,
        loadingMore: false,
      };
    });
  };

  const onUnblock = async () => {
    if (confirming === null || busy) return;
    const target = confirming;
    setBusy(true);
    setError(null);
    const result = await unblockUser(client, target.id);
    setBusy(false);
    if (!result.ok) {
      setError(result.key);
      return;
    }
    setConfirming(null);
    setUnblocked(true);
    setList((current) =>
      current.status === 'ready'
        ? { ...current, items: current.items.filter((item) => item.id !== target.id) }
        : current,
    );
  };

  const nameOf = (user: BlockedUser) => user.displayName ?? t('block.deleted_user');

  return (
    <Screen title={t('block.list.title')}>
      <p className={screenStyles.subtitle}>{t('block.list.intro')}</p>
      {unblocked ? <Notice tone="success">{t('block.unblocked')}</Notice> : null}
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
        <p className={styles.muted}>{t('block.list.empty')}</p>
      ) : null}
      {list.status === 'ready' && list.items.length > 0 ? (
        <ul className={styles.list}>
          {list.items.map((user) => {
            const name = nameOf(user);
            return (
              <li key={user.id} className={styles.item}>
                <span className={styles.avatar} aria-hidden="true">
                  {user.avatarUrl === null ? (
                    (Array.from(name.trim())[0]?.toUpperCase() ?? '?')
                  ) : (
                    // Processed CDN avatar; next/image adds nothing here.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={user.avatarUrl} alt="" width={40} height={40} loading="lazy" />
                  )}
                </span>
                <div className={styles.itemBody}>
                  <p className={styles.itemName}>{name}</p>
                  <p className={styles.muted}>
                    {t('block.list.blocked_on', { date: formatDate(user.blockedAt, language) })}
                  </p>
                </div>
                <Button
                  inline
                  variant="secondary"
                  aria-label={t('block.list.unblock_named', { name })}
                  onClick={() => {
                    setError(null);
                    setUnblocked(false);
                    setConfirming(user);
                  }}
                >
                  {t('block.action.unblock')}
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {list.status === 'ready' && list.moreError !== null ? (
        <Notice tone="error">{translateCode(list.moreError)}</Notice>
      ) : null}
      {list.status === 'ready' && list.nextCursor !== null ? (
        <Button
          inline
          variant="secondary"
          busy={list.loadingMore}
          onClick={() => {
            void loadMore();
          }}
        >
          {list.loadingMore ? t('block.list.loading_more') : t('block.list.load_more')}
        </Button>
      ) : null}
      {list.status === 'ready' && list.items.length > 0 && list.nextCursor === null ? (
        <p className={styles.muted}>{t('block.list.end')}</p>
      ) : null}
      <ConfirmDialog
        open={confirming !== null}
        title={
          confirming === null || confirming.displayName === null
            ? t('block.unblock_confirm.title_generic')
            : t('block.unblock_confirm.title', { name: confirming.displayName })
        }
        body={t('block.unblock_confirm.body')}
        confirmLabel={t('block.unblock_confirm.confirm')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onConfirm={() => {
          void onUnblock();
        }}
        onCancel={() => {
          setConfirming(null);
        }}
      >
        {error === null ? null : <Notice tone="error">{translateCode(error)}</Notice>}
      </ConfirmDialog>
    </Screen>
  );
}
