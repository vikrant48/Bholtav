'use client';

import { orderPath, orderSystemDataSchema, type ChatMessage } from '@bholtav/validation';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { OfferCard } from '@/components/offers/OfferCard';
import { receiptFor, systemText, timeOfDay } from '@/lib/chat/chat';
import { useI18n } from '@/lib/i18n/I18nProvider';
import styles from './Chat.module.css';

/** DOM id of a message's row (the screen watches the newest incoming one to mark it read). */
export function messageDomId(messageId: string): string {
  return `message-${messageId}`;
}

/** ✓ sent / ✓✓ read, with the words for screen readers. */
function Receipt({ state }: { state: 'sent' | 'read' }) {
  const { t } = useI18n();
  const label = t(state === 'read' ? 'chat.receipt.read' : 'chat.receipt.sent');
  return (
    <span title={label} data-receipt={state}>
      <span aria-hidden="true">{state === 'read' ? '✓✓' : '✓'}</span>
      <span className={styles.visuallyHidden}>{label}</span>
    </span>
  );
}

export interface MessageItemProps {
  message: ChatMessage;
  mine: boolean;
  /** For read receipts on my messages. */
  otherLastReadAt: string | null;
}

/**
 * One saved message: a bubble (text, photo, offer card) on my side or the other side, or a
 * centred system notice. Offer cards show their live state and the viewer's buttons (Step 15).
 */
export function MessageItem({ message, mine, otherLastReadAt }: MessageItemProps) {
  const { t, language } = useI18n();
  const id = messageDomId(message.id);

  if (message.type === 'system') {
    // Order notices (Step 17) link to the order screen.
    const order =
      message.system !== null && message.system.code.startsWith('order.')
        ? orderSystemDataSchema.safeParse(message.system.params)
        : null;
    return (
      <li id={id} className={styles.system}>
        {message.system === null ? t('chat.system.unknown') : systemText(message.system, t)}
        {order?.success === true ? (
          <>
            {' '}
            <Link href={orderPath(order.data.orderId)}>{t('chat.system.order.view')}</Link>
          </>
        ) : null}
      </li>
    );
  }

  let content: ReactNode;
  if (message.type === 'image' && message.image !== null) {
    const image = message.image;
    content = (
      // Signed, short-lived links: never sent on as a referrer.
      <a
        className={styles.bubbleImage}
        href={image.url}
        target="_blank"
        rel="noopener noreferrer"
        referrerPolicy="no-referrer"
        aria-label={t('chat.photo.open')}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- private signed URL, not optimisable */}
        <img
          src={image.thumbUrl}
          width={image.width}
          height={image.height}
          alt={t('chat.photo.alt')}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
        />
      </a>
    );
  } else if (message.type === 'offer' && message.offer !== null) {
    content = <OfferCard offer={message.offer} />;
  } else {
    content = <span>{message.text ?? ''}</span>;
  }

  return (
    <li id={id} className={[styles.row, mine ? styles.rowMine : null].filter(Boolean).join(' ')}>
      <div className={styles.bubble}>
        {content}
        <span className={styles.bubbleMeta}>
          <time dateTime={message.createdAt} suppressHydrationWarning>
            {timeOfDay(message.createdAt, language)}
          </time>
          {mine ? <Receipt state={receiptFor(message, otherLastReadAt)} /> : null}
        </span>
      </div>
    </li>
  );
}

/** A message being sent (or that failed), shown on my side until the server has it. */
export interface PendingView {
  key: string;
  kind: 'text' | 'image';
  text: string | null;
  /** Local preview of a photo (object URL), when the browser can make one. */
  previewUrl: string | null;
  /** 0..1 while a photo uploads. */
  progress: number | null;
  status: 'sending' | 'failed';
  /** Error code of the last try. */
  error: string | null;
}

export function PendingItem({ item, onRetry }: { item: PendingView; onRetry: () => void }) {
  const { t, translateCode } = useI18n();
  return (
    <li className={[styles.row, styles.rowMine].join(' ')} data-pending={item.status}>
      <div
        className={[styles.bubble, item.status === 'failed' ? styles.bubbleFailed : null]
          .filter(Boolean)
          .join(' ')}
      >
        {item.kind === 'image' ? (
          item.previewUrl === null ? (
            <span>{t('chat.preview.image')}</span>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- local preview (object URL)
            <img src={item.previewUrl} alt={t('chat.photo.alt')} className={styles.bubbleImage} />
          )
        ) : (
          <span>{item.text}</span>
        )}
        <span className={styles.bubbleMeta} role={item.status === 'failed' ? 'alert' : undefined}>
          {item.status === 'sending' ? (
            <span>
              {item.kind === 'image' && item.progress !== null && item.progress < 1
                ? t('chat.photo.uploading', { percent: Math.round(item.progress * 100) })
                : t('chat.message.sending')}
            </span>
          ) : (
            <>
              <span>
                {t('chat.message.failed')}
                {item.error === null ? null : ` ${translateCode(item.error)}`}
              </span>
              <button type="button" className={styles.retry} onClick={onRetry}>
                {t('chat.message.retry')}
              </button>
            </>
          )}
        </span>
      </div>
    </li>
  );
}
