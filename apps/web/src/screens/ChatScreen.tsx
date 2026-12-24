'use client';

import {
  chatGet,
  chatMarkRead,
  chatMessages,
  chatSend,
  MediaUploadError,
  type Client,
} from '@bholtav/api-client';
import {
  ChatErrorCode,
  IMAGE_CONTENT_TYPES,
  UserBlockedCode,
  listingPath,
  MAX_CHAT_PAGE_SIZE,
  MAX_IMAGE_BYTES,
  MAX_MESSAGE_LENGTH,
  TYPING_DISPLAY_MS,
  TYPING_SEND_INTERVAL_MS,
  type ChatMessage,
  type Conversation,
  type MessagesPage,
  type NegotiationView,
  type SendMessageRequest,
} from '@bholtav/validation';
import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type SubmitEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Button, LinkButton } from '@/components/Button';
import styles from '@/components/chat/Chat.module.css';
import { ConnectionIndicator } from '@/components/chat/ConnectionIndicator';
import {
  MessageItem,
  messageDomId,
  PendingItem,
  type PendingView,
} from '@/components/chat/MessageItem';
import { UserSafetyActions } from '@/components/moderation/UserSafetyActions';
import { Notice } from '@/components/Notice';
import { OfferCardContext, type OfferCardContextValue } from '@/components/offers/OfferCardContext';
import { ReservationBanner } from '@/components/offers/ReservationBanner';
import { apiError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/AuthProvider';
import {
  announceChatsChanged,
  blocksContactDetails,
  dayKey,
  dayLabel,
  isLater,
  mergeMessages,
  newestIncoming,
  otherUserName,
} from '@/lib/chat/chat';
import { useChatEvent, useChatRealtime } from '@/lib/chat/ChatRealtimeProvider';
import { uploadChatImage } from '@/lib/chat/upload-chat-image';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { fetchNegotiation, useMarketplaceSettings } from '@/lib/offers/offer-api';
import {
  applyNegotiationToMessages,
  latestNegotiationId,
  newerNegotiation,
  reservationBanner,
} from '@/lib/offers/offers';
import { formatPrice } from '@/lib/sell/format';

/** Messages per page (first load and "load older"). */
const PAGE_SIZE = 30;
/** Resync pages after a reconnect, at most (each up to MAX_CHAT_PAGE_SIZE messages). */
const MAX_RESYNC_PAGES = 10;
/** New messages scroll into view when the reader is this close to the bottom. */
const NEAR_BOTTOM_PX = 160;

/** A message being sent: its Idempotency-Key, content and state. */
interface Pending extends PendingView {
  file: File | null;
  /** The uploaded photo (kept so a retry sends it without uploading again). */
  mediaId: string | null;
}

type ScreenState =
  | { status: 'loading' }
  | { status: 'error'; key: string }
  | { status: 'ready'; conversation: Conversation };

interface OlderState {
  cursor: string | null;
  loading: boolean;
  error: string | null;
}

function newKey(): string {
  return crypto.randomUUID();
}

function objectUrl(file: File): string | null {
  return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null;
}

function revoke(url: string | null): void {
  if (url !== null && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
}

function scrollRoot(): Element {
  return document.scrollingElement ?? document.documentElement;
}

async function loadConversation(
  client: Client,
  id: string,
): Promise<
  | { ok: true; conversation: Conversation; messages: ChatMessage[]; cursor: string | null }
  | { ok: false; key: string }
> {
  try {
    const [conversation, page] = await Promise.all([
      chatGet({ client, path: { id } }),
      chatMessages({ client, path: { id }, query: { limit: String(PAGE_SIZE) } }),
    ]);
    if (conversation.data === undefined)
      return { ok: false, key: apiError(conversation.error).key };
    if (page.data === undefined) return { ok: false, key: apiError(page.error).key };
    return {
      ok: true,
      conversation: conversation.data,
      messages: mergeMessages([], page.data.items),
      cursor: page.data.nextCursor,
    };
  } catch (thrown) {
    return { ok: false, key: apiError(thrown).key };
  }
}

/**
 * One conversation: header (other member, listing), messages oldest → newest with day separators
 * and "load older", read receipts, the other member's typing indicator, and the composer (text and
 * photos, optimistic bubbles with retry). New messages arrive over the realtime connection; after
 * a reconnect, missed messages are fetched with `?after=`. The newest incoming message is marked
 * read once it is on screen while the page has focus.
 *
 * Offers (Step 15): offer cards act through OfferCardContext and update from `offer:updated`; the
 * chat's latest negotiation drives the reservation banner (with "Cancel reservation").
 */
export function ChatScreen({ conversationId }: { conversationId: string }) {
  const { t, translateCode, language } = useI18n();
  const { client, session } = useAuth();
  const realtime = useChatRealtime();
  const myId = session?.user.id ?? '';

  const [state, setState] = useState<ScreenState>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [older, setOlder] = useState<OlderState>({ cursor: null, loading: false, error: null });
  const [pending, setPending] = useState<Pending[]>([]);
  const [text, setText] = useState('');
  const [composerError, setComposerError] = useState<string | null>(null);
  const [typingUntil, setTypingUntil] = useState<number | null>(null);
  /** The chat's latest negotiation (reservation banner), from its newest offer card. */
  const [negotiation, setNegotiation] = useState<NegotiationView | null>(null);
  const settings = useMarketplaceSettings(client);

  const conversation = state.status === 'ready' ? state.conversation : null;
  const dealAccepted = conversation?.dealAccepted ?? false;
  /** A block in either direction (Step 19): no new messages; never says who blocked whom. */
  const blocked = conversation?.blocked ?? false;

  const messagesRef = useRef<ChatMessage[]>([]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // ── Load ────────────────────────────────────────────────────────────────

  const lastMarked = useRef<string | null>(null);
  useEffect(() => {
    // Which messages are incoming (read markers, unread) depends on the signed-in user: wait for it
    // instead of loading twice and marking the chat read again.
    if (myId === '') return;
    let active = true;
    void loadConversation(client, conversationId).then((result) => {
      if (!active) return;
      if (!result.ok) {
        setState({ status: 'error', key: result.key });
        return;
      }
      // Nothing unread: no need to mark the current newest message read again.
      lastMarked.current =
        result.conversation.unreadCount === 0
          ? (newestIncoming(result.messages, myId)?.id ?? null)
          : null;
      setMessages(result.messages);
      setOlder({ cursor: result.cursor, loading: false, error: null });
      setState({ status: 'ready', conversation: result.conversation });
      const negotiationId = latestNegotiationId(result.messages);
      if (negotiationId !== null) {
        void fetchNegotiation(client, negotiationId).then((loaded) => {
          if (active && loaded.ok) setNegotiation(loaded.data);
        });
      }
    });
    return () => {
      active = false;
    };
  }, [client, conversationId, myId, reload]);

  const updateConversation = useCallback((update: (current: Conversation) => Conversation) => {
    setState((current) =>
      current.status === 'ready'
        ? { status: 'ready', conversation: update(current.conversation) }
        : current,
    );
  }, []);

  const refreshConversation = useCallback(async () => {
    try {
      const { data } = await chatGet({ client, path: { id: conversationId } });
      if (data !== undefined) updateConversation(() => data);
    } catch {
      // Offline: the next resync tries again.
    }
  }, [client, conversationId, updateConversation]);

  // ── Offers ──────────────────────────────────────────────────────────────

  /** A newer state of a negotiation: its cards and (if it is the latest) the banner. */
  const applyNegotiation = useCallback((next: NegotiationView) => {
    setMessages((current) => applyNegotiationToMessages(current, next));
    setNegotiation((current) => newerNegotiation(current, next));
  }, []);

  const reloadNegotiation = useCallback(
    async (negotiationId: string | null) => {
      if (negotiationId === null) return;
      const loaded = await fetchNegotiation(client, negotiationId);
      if (loaded.ok) applyNegotiation(loaded.data);
    },
    [applyNegotiation, client],
  );

  // ── Scrolling ───────────────────────────────────────────────────────────

  const nearBottom = useRef(true);
  /** Distance from the bottom to keep while older messages are added above. */
  const keepFromBottom = useRef<number | null>(null);
  const scrollToBottom = useRef(true);

  useEffect(() => {
    const onScroll = () => {
      const root = scrollRoot();
      nearBottom.current = root.scrollHeight - root.scrollTop - root.clientHeight < NEAR_BOTTOM_PX;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  useLayoutEffect(() => {
    const root = scrollRoot();
    if (keepFromBottom.current !== null) {
      root.scrollTop = root.scrollHeight - keepFromBottom.current;
      keepFromBottom.current = null;
      return;
    }
    if (scrollToBottom.current || nearBottom.current) {
      root.scrollTop = root.scrollHeight;
      scrollToBottom.current = false;
    }
  }, [messages, pending, state.status]);

  const loadOlder = async () => {
    if (older.cursor === null || older.loading) return;
    setOlder((current) => ({ ...current, loading: true, error: null }));
    try {
      const { data, error } = await chatMessages({
        client,
        path: { id: conversationId },
        query: { cursor: older.cursor, limit: String(PAGE_SIZE) },
      });
      if (data === undefined) {
        setOlder((current) => ({ ...current, loading: false, error: apiError(error).key }));
        return;
      }
      const root = scrollRoot();
      keepFromBottom.current = root.scrollHeight - root.scrollTop;
      setMessages((current) => mergeMessages(current, data.items));
      setOlder({ cursor: data.nextCursor, loading: false, error: null });
    } catch (thrown) {
      setOlder((current) => ({ ...current, loading: false, error: apiError(thrown).key }));
    }
  };

  // ── Live events ─────────────────────────────────────────────────────────

  useChatEvent('message', ({ conversationId: target, message }) => {
    if (target !== conversationId) return;
    setMessages((current) => mergeMessages(current, [message]));
    if (message.senderId !== myId) setTypingUntil(null);
    // A notice (sold, removed, deal accepted, reservation ended…) changes the header and banner.
    if (message.type === 'system') {
      void refreshConversation();
      void reloadNegotiation(latestNegotiationId(messagesRef.current));
    }
  });

  useChatEvent('offer', ({ conversationId: target, negotiation: next }) => {
    if (target !== conversationId) return;
    applyNegotiation(next);
    if (next.status === 'accepted') void refreshConversation();
  });

  useChatEvent('read', ({ conversationId: target, readerId, readAt }) => {
    if (target !== conversationId || readerId === myId) return;
    updateConversation((current) =>
      isLater(readAt, current.otherLastReadAt) ? { ...current, otherLastReadAt: readAt } : current,
    );
  });

  useChatEvent('typing', ({ conversationId: target, userId, isTyping }) => {
    if (target !== conversationId || userId === myId) return;
    setTypingUntil(isTyping ? Date.now() + TYPING_DISPLAY_MS : null);
  });

  useEffect(() => {
    if (typingUntil === null) return;
    const timer = setTimeout(
      () => {
        setTypingUntil(null);
      },
      Math.max(0, typingUntil - Date.now()),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [typingUntil]);

  /** Fetches the messages newer than the newest one shown (or the first page). */
  const fetchNewer = useCallback(async () => {
    let after: string | undefined = messagesRef.current.at(-1)?.createdAt;
    try {
      if (after === undefined) {
        const { data } = await chatMessages({
          client,
          path: { id: conversationId },
          query: { limit: String(PAGE_SIZE) },
        });
        if (data !== undefined) setMessages((current) => mergeMessages(current, data.items));
        return;
      }
      for (let page = 0; page < MAX_RESYNC_PAGES; page += 1) {
        const since: string = after;
        const { data }: { data?: MessagesPage | undefined } = await chatMessages({
          client,
          path: { id: conversationId },
          query: { after: since, limit: String(MAX_CHAT_PAGE_SIZE) },
        });
        if (data === undefined) return;
        setMessages((current) => mergeMessages(current, data.items));
        const newest: ChatMessage | undefined = data.items.at(-1);
        if (data.nextCursor === null || newest === undefined) return;
        after = newest.createdAt;
      }
    } catch {
      // Offline again: the next reconnect resyncs.
    }
  }, [client, conversationId]);

  useChatEvent('resync', () => {
    void refreshConversation();
    void fetchNewer();
    void reloadNegotiation(latestNegotiationId(messagesRef.current));
  });

  // ── Mark read ───────────────────────────────────────────────────────────

  const incoming = newestIncoming(messages, myId);
  const incomingId = incoming?.id ?? null;
  useEffect(() => {
    if (incomingId === null || state.status !== 'ready') return;
    let visible = typeof IntersectionObserver === 'undefined';
    const tryMark = () => {
      if (!visible || lastMarked.current === incomingId) return;
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
      lastMarked.current = incomingId;
      updateConversation((current) => ({ ...current, unreadCount: 0 }));
      void chatMarkRead({
        client,
        path: { id: conversationId },
        body: { lastReadMessageId: incomingId },
      })
        .then(({ response }) => {
          if (response?.ok === true) announceChatsChanged();
          else if (lastMarked.current === incomingId) lastMarked.current = null;
        })
        .catch(() => {
          if (lastMarked.current === incomingId) lastMarked.current = null;
        });
    };
    let observer: IntersectionObserver | null = null;
    const element = document.getElementById(messageDomId(incomingId));
    if (!visible && element !== null) {
      observer = new IntersectionObserver((entries) => {
        visible = entries.some((entry) => entry.isIntersecting);
        tryMark();
      });
      observer.observe(element);
    }
    tryMark();
    window.addEventListener('focus', tryMark);
    document.addEventListener('visibilitychange', tryMark);
    return () => {
      observer?.disconnect();
      window.removeEventListener('focus', tryMark);
      document.removeEventListener('visibilitychange', tryMark);
    };
  }, [client, conversationId, incomingId, state.status, updateConversation]);

  // ── Typing (mine) ───────────────────────────────────────────────────────

  const typingSentAt = useRef<number | null>(null);
  const typingStopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopTyping = useCallback(() => {
    if (typingStopTimer.current !== null) clearTimeout(typingStopTimer.current);
    typingStopTimer.current = null;
    if (typingSentAt.current === null) return;
    typingSentAt.current = null;
    void realtime?.sendTyping(conversationId, false);
  }, [conversationId, realtime]);

  const noteTyping = () => {
    if (realtime === null) return;
    const now = Date.now();
    if (typingSentAt.current === null || now - typingSentAt.current >= TYPING_SEND_INTERVAL_MS) {
      typingSentAt.current = now;
      void realtime.sendTyping(conversationId, true);
    }
    if (typingStopTimer.current !== null) clearTimeout(typingStopTimer.current);
    typingStopTimer.current = setTimeout(stopTyping, TYPING_SEND_INTERVAL_MS);
  };

  useEffect(() => stopTyping, [stopTyping]);

  // ── Sending ─────────────────────────────────────────────────────────────

  const updatePending = useCallback((key: string, update: Partial<Pending>) => {
    setPending((current) =>
      current.map((item) => (item.key === key ? { ...item, ...update } : item)),
    );
  }, []);

  const removePending = useCallback((key: string) => {
    setPending((current) => {
      const removed = current.find((item) => item.key === key);
      if (removed !== undefined) revoke(removed.previewUrl);
      return current.filter((item) => item.key !== key);
    });
  }, []);

  const send = async (item: Pending) => {
    updatePending(item.key, { status: 'sending', error: null });
    let body: SendMessageRequest;
    if (item.kind === 'image') {
      let mediaId = item.mediaId;
      if (mediaId === null) {
        if (item.file === null) return;
        try {
          const media = await uploadChatImage({
            client,
            file: item.file,
            onProgress: (fraction) => {
              updatePending(item.key, { progress: fraction });
            },
          });
          mediaId = media.id;
          updatePending(item.key, { mediaId, progress: 1 });
        } catch (thrown) {
          updatePending(item.key, {
            status: 'failed',
            error: thrown instanceof MediaUploadError ? thrown.code : 'common.error.unexpected',
          });
          return;
        }
      }
      body = { type: 'image', mediaId };
    } else {
      body = { type: 'text', text: item.text ?? '' };
    }
    try {
      const { data, error } = await chatSend({
        client,
        path: { id: conversationId },
        headers: { 'Idempotency-Key': item.key },
        body,
      });
      if (data === undefined) {
        const { key } = apiError(error);
        if (key === UserBlockedCode) {
          // Blocked meanwhile: drop the message (text back into the composer) and show the block.
          removePending(item.key);
          if (item.kind === 'text') {
            setText((current) => (current === '' ? (item.text ?? '') : current));
          }
          void refreshConversation();
          return;
        }
        if (key === ChatErrorCode.ContactDetailsBlocked && item.kind === 'text') {
          // Refused for good: back into the composer with the explanation.
          removePending(item.key);
          setText((current) => (current === '' ? (item.text ?? '') : current));
          setComposerError('chat.contact_blocked');
          return;
        }
        updatePending(item.key, { status: 'failed', error: key });
        return;
      }
      removePending(item.key);
      setMessages((current) => mergeMessages(current, [data]));
    } catch (thrown) {
      updatePending(item.key, { status: 'failed', error: apiError(thrown).key });
    }
  };

  const enqueue = (item: Pending) => {
    scrollToBottom.current = true;
    setPending((current) => [...current, item]);
    void send(item);
  };

  const onSubmit = (event?: SubmitEvent<HTMLFormElement>) => {
    event?.preventDefault();
    const trimmed = text.trim();
    if (trimmed === '' || conversation === null || blocked) return;
    if (blocksContactDetails(trimmed, dealAccepted)) {
      setComposerError('chat.contact_blocked');
      return;
    }
    setComposerError(null);
    setText('');
    stopTyping();
    enqueue({
      key: newKey(),
      kind: 'text',
      text: trimmed,
      previewUrl: null,
      progress: null,
      status: 'sending',
      error: null,
      file: null,
      mediaId: null,
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      onSubmit();
    }
  };

  const fileInput = useRef<HTMLInputElement>(null);
  const onPhotoChosen = (file: File | undefined) => {
    if (file === undefined || conversation === null || blocked) return;
    if (!(IMAGE_CONTENT_TYPES as readonly string[]).includes(file.type)) {
      setComposerError('validation.media.type_not_allowed');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setComposerError('validation.media.too_large');
      return;
    }
    setComposerError(null);
    enqueue({
      key: newKey(),
      kind: 'image',
      text: null,
      previewUrl: objectUrl(file),
      progress: 0,
      status: 'sending',
      error: null,
      file,
      mediaId: null,
    });
  };

  // Free the photo previews when leaving.
  const pendingRef = useRef<Pending[]>([]);
  useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);
  useEffect(
    () => () => {
      for (const item of pendingRef.current) revoke(item.previewUrl);
    },
    [],
  );

  // ── Offer cards ─────────────────────────────────────────────────────────

  const offerContext = useMemo<OfferCardContextValue | null>(() => {
    if (conversation === null) return null;
    return {
      role: conversation.role,
      askingPaise:
        conversation.listing.status === 'unavailable' ? null : conversation.listing.pricePaise,
      dealAccepted: conversation.dealAccepted,
      settings,
      onNegotiation: (next) => {
        applyNegotiation(next);
        // The new card / notices also arrive live; fetch them in case the connection is down.
        void fetchNewer();
        if (next.status === 'accepted') void refreshConversation();
      },
      onStale: (negotiationId) => {
        void reloadNegotiation(negotiationId);
      },
    };
  }, [
    applyNegotiation,
    conversation,
    fetchNewer,
    refreshConversation,
    reloadNegotiation,
    settings,
  ]);

  // ── Render ──────────────────────────────────────────────────────────────

  if (state.status === 'loading') {
    return (
      <div className={styles.chat}>
        <p role="status">{t('common.loading')}</p>
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className={styles.chat}>
        <Notice tone="error">{translateCode(state.key)}</Notice>
        {state.key === ChatErrorCode.ConversationNotFound ? null : (
          <Button
            inline
            variant="secondary"
            onClick={() => {
              setState({ status: 'loading' });
              setReload((value) => value + 1);
            }}
          >
            {t('common.retry')}
          </Button>
        )}
        <LinkButton href="/chats" inline variant="secondary">
          {t('chat.list.title')}
        </LinkButton>
      </div>
    );
  }

  const { listing, otherUser } = state.conversation;
  const banner = reservationBanner(negotiation);
  const name = otherUserName(otherUser, t);
  const typing = typingUntil !== null;
  const now = new Date();
  // Rows oldest → newest, with a day separator before the first message of each day.
  const rows: ReactNode[] = [];
  let previousDay: string | null = null;
  const addDay = (iso: string) => {
    const key = dayKey(iso);
    if (key === previousDay) return;
    previousDay = key;
    rows.push(
      <li key={`day-${key}`} className={styles.daySeparator}>
        {dayLabel(iso, language, t, now)}
      </li>,
    );
  };
  for (const message of messages) {
    addDay(message.createdAt);
    rows.push(
      <MessageItem
        key={message.id}
        message={message}
        mine={message.senderId === myId}
        otherLastReadAt={state.conversation.otherLastReadAt}
      />,
    );
  }
  for (const item of pending) {
    addDay(now.toISOString());
    rows.push(
      <PendingItem
        key={item.key}
        item={item}
        onRetry={() => {
          void send(item);
        }}
      />,
    );
  }

  return (
    <div className={styles.chat}>
      <header className={styles.header}>
        <span className={styles.thumb}>
          {listing.coverThumbUrl === null ? null : (
            // Public CDN thumbnail.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={listing.coverThumbUrl} alt="" decoding="async" />
          )}
        </span>
        <div className={styles.headerBody}>
          <h1 className={styles.headerName}>{name}</h1>
          <span className={styles.headerListing}>
            {listing.status === 'unavailable' ? (
              <>
                {listing.title} · {t('chat.listing.unavailable')}
              </>
            ) : (
              <>
                <Link href={listingPath(listing)}>{listing.title}</Link>
                {listing.pricePaise === null
                  ? null
                  : ` · ${formatPrice(listing.pricePaise, language)}`}
              </>
            )}
          </span>
        </div>
        {otherUser.displayName === null ? null : (
          <UserSafetyActions
            userId={otherUser.id}
            name={otherUser.displayName}
            variant="menu"
            onBlockChange={() => {
              void refreshConversation();
            }}
          />
        )}
      </header>
      {blocked ? <Notice tone="error">{t('chat.blocked')}</Notice> : null}
      {banner === null ? null : (
        <ReservationBanner
          banner={banner}
          listingId={listing.id}
          onCancelled={() => {
            void refreshConversation();
            void fetchNewer();
            void reloadNegotiation(negotiation?.id ?? null);
          }}
        />
      )}
      <ConnectionIndicator />
      {older.cursor === null ? (
        <Notice tone="info">{t('chat.safety_tip')}</Notice>
      ) : (
        <Button
          inline
          variant="ghost"
          busy={older.loading}
          onClick={() => {
            void loadOlder();
          }}
        >
          {older.loading ? t('common.loading') : t('chat.load_older')}
        </Button>
      )}
      {older.error === null ? null : <Notice tone="error">{translateCode(older.error)}</Notice>}
      <OfferCardContext.Provider value={offerContext}>
        <div role="log" aria-label={t('chat.messages_label')}>
          <ol className={styles.log}>{rows}</ol>
        </div>
      </OfferCardContext.Provider>
      <p className={styles.typing} aria-live="polite">
        {typing ? t('chat.typing', { name }) : null}
      </p>
      <form className={styles.composer} onSubmit={onSubmit}>
        <div className={styles.composerRow}>
          <input
            ref={fileInput}
            type="file"
            accept={IMAGE_CONTENT_TYPES.join(',')}
            className={styles.visuallyHidden}
            tabIndex={-1}
            aria-label={t('chat.photo.choose_label')}
            onChange={(event) => {
              onPhotoChosen(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <Button
            inline
            variant="secondary"
            disabled={blocked}
            onClick={() => {
              fileInput.current?.click();
            }}
          >
            {t('chat.attach_photo')}
          </Button>
          <label className={styles.visuallyHidden} htmlFor="chat-composer">
            {t('chat.composer.label')}
          </label>
          <textarea
            id="chat-composer"
            className={styles.composerInput}
            rows={1}
            value={text}
            maxLength={MAX_MESSAGE_LENGTH}
            disabled={blocked}
            placeholder={blocked ? t('chat.blocked.composer') : t('chat.composer.placeholder')}
            aria-invalid={composerError === null ? undefined : true}
            aria-describedby={composerError === null ? undefined : 'chat-composer-error'}
            onChange={(event) => {
              setText(event.target.value);
              if (composerError !== null) setComposerError(null);
              if (event.target.value.trim() === '') stopTyping();
              else noteTyping();
            }}
            onKeyDown={onKeyDown}
            onBlur={stopTyping}
          />
          <Button inline type="submit" disabled={blocked || text.trim() === ''}>
            {t('chat.send')}
          </Button>
        </div>
        {composerError === null ? null : (
          <p id="chat-composer-error" className={styles.composerError} role="alert">
            {translateCode(composerError)}
          </p>
        )}
        <div className={styles.composerMeta}>
          <span />
          <span>{t('chat.composer.counter', { count: text.length, max: MAX_MESSAGE_LENGTH })}</span>
        </div>
      </form>
    </div>
  );
}
