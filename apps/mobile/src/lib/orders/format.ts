import type { Order, OrderAction, Review } from '@bholtav/validation';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import type { I18n } from '@/lib/i18n/i18n-context';
import { timeLeftText } from '@/lib/offers/format';

type T = I18n['t'];

/** The order the action buttons are shown in (main action first, cancel last). */
const ACTION_ORDER: readonly OrderAction[] = [
  'pay',
  'mark_handed_over',
  'confirm_received',
  'mark_completed',
  'dispute',
  'report_problem',
  'cancel',
];

/**
 * The buttons the order screen shows: exactly the server's `allowedActions`, in a fixed order.
 * `pay` is dropped once the payment deadline has passed on this device's clock.
 */
export function visibleOrderActions(order: Order, now: number): OrderAction[] {
  return ACTION_ORDER.filter((action) => {
    if (!order.allowedActions.includes(action)) return false;
    if (action === 'pay' && order.paymentDeadlineAt !== null) {
      return Date.parse(order.paymentDeadlineAt) > now;
    }
    return true;
  });
}

/** The label of an action button. */
export function orderActionLabel(action: OrderAction): AppMessageKey {
  return `order.action.${action}`;
}

/** Actions that ask "Are you sure?" first (title, body). */
export const CONFIRMED_ACTIONS = {
  cancel: ['order.confirm.cancel_title', 'order.confirm.cancel_body'],
  mark_handed_over: ['order.confirm.mark_handed_over_title', 'order.confirm.mark_handed_over_body'],
  confirm_received: ['order.confirm.confirm_received_title', 'order.confirm.confirm_received_body'],
  mark_completed: ['order.confirm.mark_completed_title', 'order.confirm.mark_completed_body'],
} as const satisfies Partial<Record<OrderAction, readonly [AppMessageKey, AppMessageKey]>>;

/**
 * The confirmation text of an action. "Handed over" names the escrow release time from the client
 * settings (`escrowAutoReleaseHours`, Step 20), or a text without the number while they load.
 */
export function confirmBody(
  kind: keyof typeof CONFIRMED_ACTIONS,
  escrowAutoReleaseHours: number | undefined,
): { key: AppMessageKey; params?: { hours: number } } {
  if (kind !== 'mark_handed_over') return { key: CONFIRMED_ACTIONS[kind][1] };
  return escrowAutoReleaseHours === undefined
    ? { key: 'order.confirm.mark_handed_over_body_short' }
    : { key: CONFIRMED_ACTIONS[kind][1], params: { hours: escrowAutoReleaseHours } };
}

/** The explanation under the status, for the viewer's side. */
export function orderHintKey(order: Order): AppMessageKey {
  const { role, status } = order;
  switch (status) {
    case 'awaiting_meetup': {
      const mine = role === 'buyer' ? order.buyerMarkedCompletedAt : order.sellerMarkedCompletedAt;
      const theirs =
        role === 'buyer' ? order.sellerMarkedCompletedAt : order.buyerMarkedCompletedAt;
      if (mine !== null) return 'order.hint.marked_by_you';
      if (theirs !== null) return 'order.hint.marked_by_other';
      return 'order.hint.awaiting_meetup';
    }
    case 'awaiting_payment':
      return `order.hint.awaiting_payment.${role}`;
    case 'paid':
      return order.handedOverAt === null
        ? `order.hint.paid.${role}`
        : `order.hint.handed_over.${role}`;
    default:
      return `order.hint.${status}`;
  }
}

/** The running countdown of an open order ("Money is released to the seller in 5 h"), or null. */
export function orderCountdown(order: Order, now: number, t: T): string | null {
  const left = (iso: string) => timeLeftText(iso, now, t);
  switch (order.status) {
    case 'awaiting_payment':
      return order.role === 'buyer' && order.paymentDeadlineAt !== null
        ? t('order.countdown.payment', { time: left(order.paymentDeadlineAt) })
        : null;
    case 'awaiting_meetup':
      if (order.autoCompleteAt !== null) {
        return t('order.countdown.auto_complete', { time: left(order.autoCompleteAt) });
      }
      return order.meetupDeadlineAt === null
        ? null
        : t('order.countdown.meetup', { time: left(order.meetupDeadlineAt) });
    case 'paid':
      if (order.releaseAt !== null) {
        return t('order.countdown.release', { time: left(order.releaseAt) });
      }
      if (order.handedOverAt === null && order.handoverDeadlineAt !== null) {
        return t(
          order.role === 'seller' ? 'order.countdown.handover' : 'order.countdown.handover_buyer',
          { time: left(order.handoverDeadlineAt) },
        );
      }
      return null;
    default:
      return null;
  }
}

export interface TimelineEntry {
  key: AppMessageKey;
  at: string;
}

/** What happened to the order so far, oldest first. */
export function orderTimeline(order: Order): TimelineEntry[] {
  const entries: [AppMessageKey, string | null][] = [
    ['order.timeline.created', order.createdAt],
    ['order.timeline.paid', order.paidAt],
    ['order.timeline.handed_over', order.handedOverAt],
    ['order.timeline.buyer_confirmed', order.buyerConfirmedAt],
    ['order.timeline.released', order.releasedAt],
    ['order.timeline.seller_marked', order.sellerMarkedCompletedAt],
    ['order.timeline.buyer_marked', order.buyerMarkedCompletedAt],
    ['order.timeline.completed', order.completedAt],
    ['order.timeline.refunded', order.refundedAt],
    ['order.timeline.cancelled', order.cancelledAt],
  ];
  return entries
    .filter((entry): entry is [AppMessageKey, string] => entry[1] !== null)
    .map(([key, at]) => ({ key, at }))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/**
 * Listings whose latest order (orders come newest first) ended refunded: the seller may relist
 * them (POST /v1/listings/{id}/relist; the server checks the same rule).
 */
export function relistableListingIds(orders: readonly Order[]): Set<string> {
  const seen = new Set<string>();
  const relistable = new Set<string>();
  for (const order of orders) {
    if (seen.has(order.listingId)) continue;
    seen.add(order.listingId);
    if (order.status === 'refunded') relistable.add(order.listingId);
  }
  return relistable;
}

/**
 * The website checkout page for a checkout session (`/pay/<orderId>?token=…`), marked as opened
 * from the app so the page sends the buyer back through the app link afterwards.
 */
export function checkoutPageUrl(siteUrl: string, sessionPath: string): string {
  // String building: React Native's URL polyfill does not implement `searchParams.set`.
  const base = siteUrl.replace(/\/+$/, '');
  return `${base}${sessionPath}${sessionPath.includes('?') ? '&' : '?'}return=app`;
}

/** The app link the checkout page returns to (`bholtav://orders/<id>`). */
export function orderReturnUrl(scheme: string, orderId: string): string {
  return `${scheme}://orders/${orderId}`;
}

/**
 * The order right after the viewer sent their review: it is theirs to see at once, they cannot
 * rate again, and it stays hidden from others until the other side rates (the reload that follows
 * shows both when the other side had already rated).
 */
export function withSentReview(order: Order, review: Review): Order {
  return {
    ...order,
    allowedActions: order.allowedActions.filter((action) => action !== 'review'),
    review: {
      ...order.review,
      canReview: false,
      mine: review,
      waitingForOther: order.review.theirs === null,
    },
  };
}
