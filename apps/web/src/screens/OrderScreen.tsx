'use client';

import { listingPath, type DisputeRequest, type Order } from '@bholtav/validation';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Button, LinkButton } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Notice } from '@/components/Notice';
import styles from '@/components/orders/Orders.module.css';
import { TicketDialog } from '@/components/orders/TicketDialog';
import { Screen } from '@/components/Screen';
import { OrderReviewSection } from '@/components/trust/OrderReviewSection';
import { useAuth } from '@/lib/auth/AuthProvider';
import { chatPath } from '@/lib/chat/chat';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { momentText } from '@/lib/offers/offers';
import { useIdempotencyKeys, useNow } from '@/lib/offers/use-offer-action';
import {
  fetchOrder,
  openTicket,
  runOrderAction,
  startCheckout,
  type OrderResult,
  type SimpleOrderAction,
} from '@/lib/orders/order-api';
import {
  longDurationText,
  ORDER_CONFIRM,
  orderConfirmBody,
  orderCountdowns,
  orderHintKey,
  ordersHref,
  orderTimeline,
  visibleOrderActions,
} from '@/lib/orders/orders';
import { formatPrice } from '@/lib/sell/format';
import { useClientSettings } from '@/lib/settings/client-settings';

const SAFETY_TIPS = [
  'buy.safety.public_place',
  'buy.safety.check_item',
  'buy.safety.no_advance',
  'buy.safety.bring_someone',
] as const;

type State =
  { status: 'loading' } | { status: 'error'; key: string } | { status: 'ready'; order: Order };

export interface OrderScreenProps {
  orderId: string;
}

/**
 * One order (Step 17), as its buyer or seller sees it: status and what happens next, amounts (the
 * buyer sees the fee and total, the seller the price), countdowns, timeline, meetup safety tips,
 * refund and support ticket status, and only the actions the server allows (`allowedActions`),
 * each confirmed first. A completed order shows the review form (Step 18, double-blind). The order is read again when the page becomes visible.
 */
export function OrderScreen({ orderId }: OrderScreenProps) {
  const { t, translateCode, language } = useI18n();
  const { client } = useAuth();
  const settings = useClientSettings(client);
  const router = useRouter();
  const now = useNow();
  const keys = useIdempotencyKeys();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [confirming, setConfirming] = useState<SimpleOrderAction | null>(null);
  const confirmBody = confirming === null ? null : orderConfirmBody(confirming, settings);
  const [ticket, setTicket] = useState<'dispute' | 'report_problem' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<
    'order.updated_toast' | 'order.ticket.created' | 'review.sent' | null
  >(null);

  const load = useCallback(
    () =>
      fetchOrder(client, orderId).then((result) => {
        setState((current) => {
          if (result.ok) return { status: 'ready', order: result.data };
          // A failed refresh keeps the order on screen.
          return current.status === 'ready' ? current : { status: 'error', key: result.key };
        });
      }),
    [client, orderId],
  );

  useEffect(() => {
    void load();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  const closeDialogs = () => {
    setConfirming(null);
    setTicket(null);
  };

  const applied = (result: OrderResult<Order>, message: NonNullable<typeof done>) => {
    setBusy(false);
    if (!result.ok) {
      setError(result.key);
      // The order may have changed meanwhile: show its latest state.
      void load();
      return;
    }
    setState({ status: 'ready', order: result.data });
    closeDialogs();
    setDone(message);
  };

  const runSimple = async (action: SimpleOrderAction) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setDone(null);
    const result = await runOrderAction(
      client,
      orderId,
      action,
      keys.keyFor(`${orderId}:${action}`),
    );
    keys.settle(result.ok ? null : result.key);
    applied(result, 'order.updated_toast');
  };

  const sendTicket = async (kind: 'dispute' | 'report_problem', body: DisputeRequest) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setDone(null);
    const result = await openTicket(
      client,
      orderId,
      kind,
      body,
      keys.keyFor(`${orderId}:${kind}:${JSON.stringify(body)}`),
    );
    keys.settle(result.ok ? null : result.key);
    applied(result, 'order.ticket.created');
  };

  const pay = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setDone(null);
    const session = await startCheckout(client, orderId, keys.keyFor(`${orderId}:pay`));
    keys.settle(session.ok ? null : session.key);
    if (!session.ok) {
      setBusy(false);
      setError(session.key);
      return;
    }
    router.push(session.data.url);
  };

  if (state.status === 'loading') {
    return (
      <Screen title={t('order.title')}>
        <p role="status">{t('common.loading')}</p>
      </Screen>
    );
  }

  if (state.status === 'error') {
    return (
      <Screen title={t('order.not_found_title')}>
        <Notice tone="error">{translateCode(state.key)}</Notice>
        <LinkButton href={ordersHref('buyer')} variant="secondary">
          {t('orders.all')}
        </LinkButton>
      </Screen>
    );
  }

  const { order } = state;
  const buyer = order.role === 'buyer';
  const price = (paise: number) => formatPrice(paise, language);
  const otherName = order.otherUser.displayName ?? t('chat.deleted_user');
  const actions = visibleOrderActions(order);
  const countdowns = orderCountdowns(order);
  const timeline = orderTimeline(order);
  const meetupOpen = order.method === 'meet_in_person' && order.status === 'awaiting_meetup';

  return (
    <Screen title={t('order.title')}>
      <section className={styles.section}>
        <div className={styles.header}>
          <span className={styles.thumb}>
            {order.listing.thumbnailUrl === null ? null : (
              // Public CDN thumbnail.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={order.listing.thumbnailUrl} alt="" decoding="async" />
            )}
          </span>
          <div className={styles.itemBody}>
            <h2 className={styles.itemTitle}>{order.listing.title}</h2>
            <span className={styles.muted}>
              {t(`order.method.${order.method}`)} · {t(`order.source.${order.source}`)}
            </span>
            <span className={styles.badge}>{t(`order.status.${order.status}`)}</span>
          </div>
        </div>
        <p>{t(orderHintKey(order))}</p>
        {order.status === 'cancelled' && order.cancelReason !== null ? (
          <p className={styles.muted}>{t(`order.cancel_reason.${order.cancelReason}`)}</p>
        ) : null}
        {countdowns.map((countdown) => (
          <p key={countdown.key} className={styles.methodTitle}>
            {t(countdown.key, { time: longDurationText(countdown.until, now, t) })}
          </p>
        ))}
        <p className={styles.muted}>
          {buyer
            ? t('order.other.seller', { name: otherName })
            : t('order.other.buyer', { name: otherName })}
        </p>
      </section>

      {done === null ? null : <Notice tone="success">{t(done)}</Notice>}
      {error === null || confirming !== null || ticket !== null ? null : (
        <Notice tone="error">{translateCode(error)}</Notice>
      )}

      {actions.length === 0 ? null : (
        <div className={styles.actions} role="group" aria-label={t('order.actions_label')}>
          {actions.map((action) => {
            switch (action) {
              case 'pay':
                return (
                  <Button
                    key={action}
                    busy={busy}
                    onClick={() => {
                      void pay();
                    }}
                  >
                    {t('order.action.pay', { amount: price(order.totalPaise) })}
                  </Button>
                );
              case 'dispute':
              case 'report_problem':
                return (
                  <Button
                    key={action}
                    variant="secondary"
                    disabled={busy}
                    onClick={() => {
                      setError(null);
                      setTicket(action);
                    }}
                  >
                    {t(`order.action.${action}`)}
                  </Button>
                );
              case 'cancel':
              case 'mark_handed_over':
              case 'confirm_received':
              case 'mark_completed':
                return (
                  <Button
                    key={action}
                    variant={action === 'cancel' ? 'ghost' : 'primary'}
                    disabled={busy}
                    onClick={() => {
                      setError(null);
                      setConfirming(action);
                    }}
                  >
                    {t(`order.action.${action}`)}
                  </Button>
                );
            }
          })}
        </div>
      )}

      <OrderReviewSection
        order={order}
        now={now}
        onReviewed={() => {
          setError(null);
          setDone('review.sent');
          void load();
        }}
      />

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>{t('order.amounts_title')}</h2>
        <dl className={styles.amounts}>
          <dt>{t('order.amount.price')}</dt>
          <dd>{price(order.pricePaise)}</dd>
          {buyer && order.buyerFeePaise > 0 ? (
            <>
              <dt>{t('order.amount.fee')}</dt>
              <dd>{price(order.buyerFeePaise)}</dd>
            </>
          ) : null}
          {buyer ? (
            <>
              <dt className={styles.total}>
                {order.status === 'awaiting_payment' || order.method === 'meet_in_person'
                  ? t('order.amount.total_due')
                  : t('order.amount.total')}
              </dt>
              <dd className={styles.total}>{price(order.totalPaise)}</dd>
            </>
          ) : (
            <>
              <dt className={styles.total}>{t('order.amount.you_receive')}</dt>
              <dd className={styles.total}>{price(order.pricePaise)}</dd>
            </>
          )}
        </dl>
      </section>

      {meetupOpen ? (
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>{t('buy.safety.title')}</h2>
          <ul className={styles.tips}>
            {SAFETY_TIPS.map((tip) => (
              <li key={tip}>{t(tip)}</li>
            ))}
          </ul>
        </section>
      ) : null}

      {order.refundStatus === null ? null : (
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>{t('order.refund_title')}</h2>
          <p>{t(`order.refund_status.${order.refundStatus}`)}</p>
          {buyer && order.refundStatus === 'pending' ? (
            <p className={styles.muted}>{t('order.refund.note')}</p>
          ) : null}
        </section>
      )}

      {order.openTicket === null ? null : (
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>{t('order.ticket_title')}</h2>
          <p>
            {t(`order.ticket.kind.${order.openTicket.kind}`)} ·{' '}
            {t('order.ticket.label', {
              status: t(`order.ticket.status.${order.openTicket.status}`),
            })}
          </p>
        </section>
      )}

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>{t('order.timeline.title')}</h2>
        <ol className={styles.timeline}>
          {timeline.map((entry) => (
            <li key={entry.key}>
              <span>{t(entry.key)}</span>
              <time dateTime={entry.at} className={styles.muted}>
                {momentText(entry.at, language, new Date(now))}
              </time>
            </li>
          ))}
        </ol>
      </section>

      <div className={styles.links}>
        <LinkButton href={chatPath(order.conversationId)} inline variant="secondary">
          {t('order.open_chat')}
        </LinkButton>
        <LinkButton
          href={listingPath({ id: order.listing.id, title: order.listing.title })}
          inline
          variant="secondary"
        >
          {t('order.view_listing')}
        </LinkButton>
        <LinkButton href={ordersHref(order.role)} inline variant="ghost">
          {t('orders.all')}
        </LinkButton>
      </div>

      <ConfirmDialog
        open={confirming !== null}
        title={confirming === null ? '' : t(ORDER_CONFIRM[confirming].title)}
        body={confirmBody === null ? '' : t(confirmBody.key, confirmBody.params)}
        confirmLabel={confirming === null ? '' : t(`order.action.${confirming}`)}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onConfirm={() => {
          if (confirming !== null) void runSimple(confirming);
        }}
        onCancel={() => {
          if (!busy) setConfirming(null);
        }}
      >
        {error === null ? null : (
          <p className={styles.error} role="alert">
            {translateCode(error)}
          </p>
        )}
      </ConfirmDialog>

      {ticket === null ? null : (
        <TicketDialog
          kind={ticket}
          busy={busy}
          error={error}
          onSubmit={(body) => {
            void sendTicket(ticket, body);
          }}
          onClose={() => {
            setTicket(null);
          }}
        />
      )}
    </Screen>
  );
}
