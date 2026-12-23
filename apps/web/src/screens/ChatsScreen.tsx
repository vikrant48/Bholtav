'use client';

import { chatGet, chatList, type Client } from '@bholtav/api-client';
import type { Conversation } from '@bholtav/validation';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import browseStyles from '@/components/browse/Browse.module.css';
import { Button } from '@/components/Button';
import styles from '@/components/chat/Chat.module.css';
import { ConnectionIndicator } from '@/components/chat/ConnectionIndicator';
import { Notice } from '@/components/Notice';
import { badgeText } from '@/lib/alerts/alerts';
import { apiError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/AuthProvider';
import {
  applyMessage,
  chatPath,
  conversationPreview,
  listTime,
  otherUserName,
  upsertConversations,
} from '@/lib/chat/chat';
import { useChatEvent } from '@/lib/chat/ChatRealtimeProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';

/** Conversations per page. */
const PAGE_SIZE = 20;
const SKELETON_ROWS = 4;

type PageResult =
  | { ok: true; items: readonly Conversation[]; nextCursor: string | null }
  | { ok: false; key: string };

async function fetchPage(client: Client, cursor: string | null): Promise<PageResult> {
  try {
    const { data, error } = await chatList({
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
      items: readonly Conversation[];
      nextCursor: string | null;
      loadingMore: boolean;
      moreError: string | null;
    };

function ConversationItem({ conversation, myId }: { conversation: Conversation; myId: string }) {
  const { t, language } = useI18n();
  const name = otherUserName(conversation.otherUser, t);
  const unread = conversation.unreadCount;
  const preview = conversationPreview(conversation, myId, t);
  return (
    <li className={unread > 0 ? styles.itemUnread : undefined}>
      <Link
        href={chatPath(conversation.id)}
        className={styles.itemLink}
        aria-label={
          unread > 0 ? `${name}, ${t('chat.unread_badge', { count: unread })}` : undefined
        }
      >
        <span className={styles.thumb}>
          {conversation.listing.coverThumbUrl === null ? (
            <span>{t('myListings.card.no_photo')}</span>
          ) : (
            // Public CDN thumbnail; next/image adds nothing here.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={conversation.listing.coverThumbUrl} alt="" loading="lazy" decoding="async" />
          )}
        </span>
        <span className={styles.itemBody}>
          <span className={styles.itemTop}>
            <span className={styles.itemName}>{name}</span>
            {conversation.lastMessage === null ? null : (
              <time
                className={styles.itemTime}
                dateTime={conversation.lastMessage.createdAt}
                suppressHydrationWarning
              >
                {listTime(conversation.lastMessage.createdAt, language)}
              </time>
            )}
          </span>
          <span className={styles.itemTitle}>
            {conversation.listing.title}
            {conversation.listing.status === 'unavailable'
              ? ` · ${t('chat.listing.unavailable')}`
              : null}
          </span>
          <span className={styles.itemTop}>
            <span className={styles.itemPreview}>{preview}</span>
            {unread > 0 ? (
              <span className={styles.badge} aria-hidden="true">
                {badgeText(unread)}
              </span>
            ) : null}
          </span>
        </span>
      </Link>
    </li>
  );
}

function SkeletonList() {
  return (
    <ul className={styles.items} aria-hidden="true">
      {Array.from({ length: SKELETON_ROWS }, (_, index) => (
        <li key={index} className={styles.skeletonItem}>
          <span className={[browseStyles.skeleton, styles.skeletonThumb].join(' ')} />
          <span className={styles.skeletonLines}>
            <span className={[browseStyles.skeleton, browseStyles.skeletonLine].join(' ')} />
            <span
              className={[
                browseStyles.skeleton,
                browseStyles.skeletonLine,
                browseStyles.skeletonShort,
              ].join(' ')}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * "Chats": the signed-in user's conversations as buyer and as seller, newest message first, with
 * unread counts. Kept up to date by the realtime connection (new messages, chats read in another
 * tab, a resync after reconnecting).
 */
export function ChatsScreen() {
  const { t, translateCode } = useI18n();
  const { client, session } = useAuth();
  const myId = session?.user.id ?? '';
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [reload, setReload] = useState(0);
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
        loadingMore: false,
      };
    });
  }, [client, cursor]);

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

  /** Adds conversations fetched again (a new chat, or the first page after reconnecting). */
  const upsert = useCallback((items: readonly Conversation[]) => {
    setList((current) =>
      current.status === 'ready'
        ? { ...current, items: upsertConversations(current.items, items) }
        : current,
    );
  }, []);

  useChatEvent('message', ({ conversationId, message }) => {
    if (list.status !== 'ready') return;
    if (list.items.some((item) => item.id === conversationId)) {
      setList((current) => {
        if (current.status !== 'ready') return current;
        const updated = current.items
          .filter((item) => item.id === conversationId)
          .map((item) => applyMessage(item, message, myId));
        return { ...current, items: upsertConversations(current.items, updated) };
      });
      return;
    }
    // A chat not shown yet (new, or on a later page): fetch it.
    void chatGet({ client, path: { id: conversationId } })
      .then(({ data }) => {
        if (data !== undefined) upsert([data]);
      })
      .catch(() => undefined);
  });

  useChatEvent('read', ({ conversationId, readerId, readAt }) => {
    setList((current) => {
      if (current.status !== 'ready') return current;
      return {
        ...current,
        items: current.items.map((item) => {
          if (item.id !== conversationId) return item;
          return readerId === myId
            ? { ...item, unreadCount: 0 }
            : { ...item, otherLastReadAt: readAt };
        }),
      };
    });
  });

  useChatEvent('resync', () => {
    void fetchPage(client, null).then((result) => {
      if (result.ok) upsert(result.items);
    });
  });

  return (
    <div className={styles.page}>
      <h1 className={styles.title}>{t('chat.list.title')}</h1>
      <ConnectionIndicator />
      {list.status === 'loading' ? (
        <>
          <p role="status" className={styles.visuallyHidden}>
            {t('common.loading')}
          </p>
          <SkeletonList />
        </>
      ) : null}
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
          <h2 className={browseStyles.emptyTitle}>{t('chat.list.empty.title')}</h2>
          <p className={browseStyles.muted}>{t('chat.list.empty.body')}</p>
        </div>
      ) : null}
      {list.status === 'ready' && list.items.length > 0 ? (
        <ul className={styles.items}>
          {list.items.map((conversation) => (
            <ConversationItem key={conversation.id} conversation={conversation} myId={myId} />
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
        <p className={browseStyles.end}>{t('chat.list.end')}</p>
      ) : null}
    </div>
  );
}
