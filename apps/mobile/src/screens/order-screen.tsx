import {
  type DisputeRequest,
  isOpenOrderStatus,
  type Order,
  type OrderAction,
} from '@bholtav/validation';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Alert, Image, Pressable, Text, View } from 'react-native';
import { Button } from '@/components/button';
import { CenteredMessage } from '@/components/centered-message';
import { Heading } from '@/components/heading';
import { Notice, type NoticeTone } from '@/components/notice';
import { SafetyTips } from '@/components/orders/buy-sheet';
import { OrderReview } from '@/components/orders/order-review';
import { TicketSheet } from '@/components/orders/ticket-sheet';
import { Screen } from '@/components/screen';
import { ApiRequestError, useApiErrorReader } from '@/lib/api-error';
import { useI18n } from '@/lib/i18n/i18n-context';
import { deadlineText } from '@/lib/offers/format';
import { useNow } from '@/lib/offers/use-now';
import {
  CONFIRMED_ACTIONS,
  confirmBody,
  orderActionLabel,
  orderCountdown,
  orderHintKey,
  orderTimeline,
  visibleOrderActions,
} from '@/lib/orders/format';
import { useOrder, useOrderAction } from '@/lib/orders/queries';
import { CheckoutUnavailableError, useSecurePay } from '@/lib/orders/use-secure-pay';
import { formatPrice } from '@/lib/sell/format';
import { useClientSettings } from '@/lib/settings/queries';

function actionVariant(kind: OrderAction): 'primary' | 'secondary' | 'ghost' {
  if (kind === 'cancel') return 'secondary';
  if (kind === 'dispute' || kind === 'report_problem') return 'ghost';
  return 'primary';
}

function AmountRow({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  const weight = strong ? 'font-semibold' : '';
  return (
    <View className="flex-row justify-between gap-3">
      <Text className={`text-base text-text dark:text-text-dark ${weight}`}>{label}</Text>
      <Text className={`text-base text-text dark:text-text-dark ${weight}`}>{value}</Text>
    </View>
  );
}

/** Price, fee and total for the buyer; the price they receive for the seller. */
function Amounts({ order }: { order: Order }) {
  const { t, language } = useI18n();
  const price = formatPrice(order.pricePaise, language);
  return (
    <View testID="order-amounts" className="gap-2 rounded-lg bg-surface p-3 dark:bg-surface-dark">
      <AmountRow label={t('order.amount.price')} value={price} />
      {order.role === 'buyer' ? (
        <>
          {order.method === 'secure_pay' ? (
            <AmountRow
              label={t('order.amount.fee')}
              value={formatPrice(order.buyerFeePaise, language)}
            />
          ) : null}
          <AmountRow
            label={
              order.status === 'awaiting_payment' || order.method === 'meet_in_person'
                ? t('order.amount.total_due')
                : t('order.amount.total')
            }
            value={formatPrice(order.totalPaise, language)}
            strong
          />
        </>
      ) : (
        <AmountRow label={t('order.amount.you_receive')} value={price} strong />
      )}
    </View>
  );
}

function Timeline({ order }: { order: Order }) {
  const { t, language } = useI18n();
  return (
    <View className="gap-1">
      <Text accessibilityRole="header" className="text-lg font-bold text-text dark:text-text-dark">
        {t('order.timeline.title')}
      </Text>
      {orderTimeline(order).map((entry) => (
        <View key={entry.key} className="flex-row justify-between gap-3 py-1">
          <Text className="flex-1 text-sm text-text dark:text-text-dark">{t(entry.key)}</Text>
          <Text className="text-sm text-text-muted dark:text-text-muted-dark">
            {deadlineText(entry.at, language)}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** Status details: refund progress, cancel reason and the support ticket. */
function StatusDetails({ order }: { order: Order }) {
  const { t } = useI18n();
  const lines: string[] = [];
  if (order.refundStatus !== null) {
    lines.push(t(`order.refund_status.${order.refundStatus}`));
    if (order.role === 'buyer' && order.refundStatus === 'pending')
      lines.push(t('order.refund.note'));
  }
  if (order.status === 'cancelled' && order.cancelReason !== null) {
    lines.push(t(`order.cancel_reason.${order.cancelReason}`));
  }
  if (order.openTicket !== null) {
    lines.push(
      `${t(`order.ticket.kind.${order.openTicket.kind}`)} · ${t('order.ticket.label', {
        status: t(`order.ticket.status.${order.openTicket.status}`),
      })}`,
    );
  }
  if (lines.length === 0) return null;
  return (
    <View testID="order-status-details" className="gap-1">
      {lines.map((line) => (
        <Text key={line} className="text-sm text-text dark:text-text-dark">
          {line}
        </Text>
      ))}
    </View>
  );
}

/**
 * One order (`/orders/<id>`), for its buyer or seller: status with an explanation and countdown
 * (payment, hand-over, release, auto-complete), amounts (the buyer sees the fee and total, the
 * seller the price they receive), the actions the server allows (`allowedActions`, with confirms),
 * the report-a-problem form, refund and ticket status, the review form and reviews of a completed
 * order (Step 18, double-blind), meetup safety tips, the timeline and a link to the chat. Secure Pay is paid on the website checkout page opened in an in-app browser; with
 * `autoPay` (right after Buy now) it opens at once.
 */
export function OrderScreen({
  orderId,
  autoPay = false,
  onBack,
  onOpenChat,
  onOpenListing,
  newKey,
}: {
  orderId: string;
  /** Open the checkout page as soon as the order is loaded (only if it can be paid). */
  autoPay?: boolean;
  onBack: () => void;
  onOpenChat: (conversationId: string) => void;
  onOpenListing: (listing: { id: string; title: string }) => void;
  /** A new unique key (UUID) per action: its `Idempotency-Key`. */
  newKey: () => string;
}) {
  const { t, language, translateCode } = useI18n();
  const readError = useApiErrorReader();
  const order = useOrder(orderId);
  const settings = useClientSettings();
  const action = useOrderAction(orderId, newKey);
  const securePay = useSecurePay(newKey);
  const [notice, setNotice] = useState<{ tone: NoticeTone; message: string } | null>(null);
  const [ticket, setTicket] = useState<'dispute' | 'report_problem' | null>(null);
  const [ticketError, setTicketError] = useState<string | null>(null);
  /** Checkout opens by itself at most once (when the order first loads). */
  const autoPayStarted = useRef(!autoPay);
  const data = order.data;
  const now = useNow(data !== undefined && isOpenOrderStatus(data.status));

  const pay = async () => {
    setNotice(null);
    try {
      const outcome = await securePay.pay(orderId);
      if (outcome === 'not_paid') setNotice({ tone: 'info', message: t('pay.dismissed') });
    } catch (error) {
      setNotice({
        tone: 'error',
        message:
          error instanceof CheckoutUnavailableError
            ? t('common.error.unexpected')
            : readError(error).message,
      });
    }
  };

  const startAutoPay = useEffectEvent((loaded: Order) => {
    if (loaded.allowedActions.includes('pay')) void pay();
  });

  useEffect(() => {
    if (autoPayStarted.current || data === undefined) return;
    autoPayStarted.current = true;
    startAutoPay(data);
  }, [data]);

  if (order.isPending) return <CenteredMessage message={t('common.loading')} loading />;
  if (order.isError) {
    const notFound = order.error instanceof ApiRequestError && order.error.status === 404;
    return (
      <CenteredMessage
        message={notFound ? translateCode('order.not_found') : readError(order.error).message}
        actionLabel={notFound ? t('common.back') : t('common.retry')}
        onAction={
          notFound
            ? onBack
            : () => {
                void order.refetch();
              }
        }
      />
    );
  }

  const current = order.data;
  const busy = action.isPending || securePay.busy;
  const countdown = orderCountdown(current, now, t);
  const actions = visibleOrderActions(current, now);

  const send = (request: Parameters<typeof action.mutate>[0], success?: string) => {
    setNotice(null);
    action.mutate(request, {
      onSuccess: () => {
        setTicket(null);
        setTicketError(null);
        setNotice({ tone: 'success', message: success ?? t('order.updated_toast') });
      },
      onError: (error) => {
        const message = readError(error).message;
        if (request.action === 'dispute' || request.action === 'report_problem') {
          setTicketError(message);
        } else {
          setNotice({ tone: 'error', message });
        }
      },
    });
  };

  const onAction = (kind: OrderAction) => {
    switch (kind) {
      case 'pay':
        void pay();
        return;
      case 'dispute':
      case 'report_problem':
        setTicketError(null);
        setTicket(kind);
        return;
      case 'cancel':
      case 'mark_handed_over':
      case 'confirm_received':
      case 'mark_completed': {
        const [title] = CONFIRMED_ACTIONS[kind];
        const body = confirmBody(kind, settings.data?.escrowAutoReleaseHours);
        Alert.alert(t(title), t(body.key, body.params), [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t(orderActionLabel(kind)),
            style: kind === 'cancel' ? 'destructive' : 'default',
            onPress: () => {
              send({ action: kind });
            },
          },
        ]);
        return;
      }
    }
  };

  const submitTicket = (body: DisputeRequest) => {
    if (ticket === null) return;
    send({ action: ticket, body }, t('order.ticket.created'));
  };

  const otherName = current.otherUser.displayName ?? t('chat.deleted_user');

  return (
    <Screen testID="order-screen">
      <View className="flex-row">
        <Button label={t('common.back')} variant="ghost" onPress={onBack} />
      </View>
      <Heading title={t('order.title')} />
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${t('order.view_listing')}: ${current.listing.title}`}
        onPress={() => {
          onOpenListing({ id: current.listing.id, title: current.listing.title });
        }}
        className="flex-row items-center gap-3 active:opacity-80"
      >
        {current.listing.thumbnailUrl === null ? (
          <View className="h-16 w-16 rounded-md bg-surface dark:bg-surface-dark" />
        ) : (
          <Image
            source={{ uri: current.listing.thumbnailUrl }}
            accessibilityIgnoresInvertColors
            className="h-16 w-16 rounded-md bg-surface dark:bg-surface-dark"
          />
        )}
        <View className="flex-1 gap-0.5">
          <Text numberOfLines={2} className="text-base font-semibold text-text dark:text-text-dark">
            {current.listing.title}
          </Text>
          <Text className="text-sm text-text-muted dark:text-text-muted-dark">
            {[t(`order.method.${current.method}`), t(`order.source.${current.source}`)].join(' · ')}
          </Text>
          <Text className="text-sm text-text-muted dark:text-text-muted-dark">
            {current.role === 'buyer'
              ? t('order.other.seller', { name: otherName })
              : t('order.other.buyer', { name: otherName })}
          </Text>
        </View>
      </Pressable>

      <View className="gap-1">
        <Text
          testID="order-status"
          accessibilityLiveRegion="polite"
          className="text-lg font-bold text-text dark:text-text-dark"
        >
          {t(`order.status.${current.status}`)}
        </Text>
        <Text className="text-base text-text dark:text-text-dark">{t(orderHintKey(current))}</Text>
        {countdown === null ? null : (
          <Text
            testID="order-countdown"
            className="text-sm font-medium text-primary dark:text-primary-dark"
          >
            {countdown}
          </Text>
        )}
      </View>
      <StatusDetails order={current} />
      {notice === null ? null : <Notice tone={notice.tone} message={notice.message} />}

      {actions.length === 0 ? null : (
        <View testID="order-actions" className="gap-2">
          {actions.map((kind) => (
            <Button
              key={kind}
              label={
                kind === 'pay'
                  ? t('order.action.pay', { amount: formatPrice(current.totalPaise, language) })
                  : t(orderActionLabel(kind))
              }
              variant={actionVariant(kind)}
              loading={
                busy && (kind === 'pay' ? securePay.busy : action.variables?.action === kind)
              }
              disabled={busy}
              onPress={() => {
                onAction(kind);
              }}
            />
          ))}
        </View>
      )}

      <OrderReview order={current} now={now} newKey={newKey} />
      <Amounts order={current} />
      {current.method === 'meet_in_person' && current.status === 'awaiting_meetup' ? (
        <SafetyTips />
      ) : null}
      <Button
        label={t('order.open_chat')}
        variant="secondary"
        onPress={() => {
          onOpenChat(current.conversationId);
        }}
      />
      <Timeline order={current} />

      {ticket === null ? null : (
        <TicketSheet
          kind={ticket}
          submitting={action.isPending}
          error={ticketError}
          onSubmit={submitTicket}
          onClose={() => {
            if (action.isPending) return;
            setTicket(null);
            setTicketError(null);
          }}
        />
      )}
    </Screen>
  );
}
