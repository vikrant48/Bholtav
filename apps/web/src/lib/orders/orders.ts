import {
  createPayoutAccountSchema,
  type ClientSettings,
  ORDER_ROLES,
  type OrderRole,
  type CreatePayoutAccountInput,
  type CreatePayoutAccountRequest,
  type Order,
  type OrderAction,
  type SupportedLanguage,
} from '@bholtav/validation';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import type { I18nContextValue } from '@/lib/i18n/I18nProvider';
import { durationText } from '@/lib/offers/offers';
import { formatPrice } from '@/lib/sell/format';
import { fieldErrors } from '@/lib/validation';

/*
 * Orders + payments on the website (Step 17): texts and small pure rules for the buy sheet, the
 * order screen, the checkout page and the Secure Pay setup form. The server decides every rule
 * again (the order screen shows only the actions in `allowedActions`).
 */

type Translate = I18nContextValue['t'];

/** The mobile app's URL scheme (apps/mobile app.json `scheme`). */
export const APP_SCHEME = 'bhavbol';

/** Where the checkout page sends the buyer back to the app after paying. */
export function appOrderUrl(orderId: string): string {
  return `${APP_SCHEME}://orders/${orderId}`;
}

/** `/orders?role=seller` (the Buying tab is the default). */
export function ordersHref(role: OrderRole): string {
  return role === 'buyer' ? '/orders' : '/orders?role=seller';
}

export function isOrderRole(value: unknown): value is OrderRole {
  return typeof value === 'string' && (ORDER_ROLES as readonly string[]).includes(value);
}

/** `2` for 200 basis points, `2.5` for 250. */
export function feePercentText(feeBps: number): string {
  return String(feeBps / 100);
}

/** `Item ₹35,000 + buyer protection ₹700 = ₹35,700`. */
export function feeBreakdownText(
  amounts: { pricePaise: number; buyerFeePaise: number; totalPaise: number },
  language: SupportedLanguage,
  t: Translate,
): string {
  return t('buy.fee_breakdown', {
    price: formatPrice(amounts.pricePaise, language),
    fee: formatPrice(amounts.buyerFeePaise, language),
    total: formatPrice(amounts.totalPaise, language),
  });
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** `2 d 5 h` for longer waits (hand-over, meetup), otherwise `5 h 20 min` / `12 min`. */
export function longDurationText(untilIso: string, now: number, t: Translate): string {
  const left = Math.max(0, Date.parse(untilIso) - now);
  if (left < DAY_MS) return durationText(untilIso, now, t);
  return t('order.duration.days_hours', {
    days: Math.floor(left / DAY_MS),
    hours: Math.floor((left % DAY_MS) / HOUR_MS),
  });
}

/** The line under the status explaining what happens next, for the viewer's side. */
export function orderHintKey(order: Order): AppMessageKey {
  const buyer = order.role === 'buyer';
  switch (order.status) {
    case 'awaiting_meetup': {
      const own = buyer ? order.buyerMarkedCompletedAt : order.sellerMarkedCompletedAt;
      const other = buyer ? order.sellerMarkedCompletedAt : order.buyerMarkedCompletedAt;
      if (own !== null) return 'order.hint.marked_by_you';
      if (other !== null) return 'order.hint.marked_by_other';
      return 'order.hint.awaiting_meetup';
    }
    case 'awaiting_payment':
      return buyer ? 'order.hint.awaiting_payment.buyer' : 'order.hint.awaiting_payment.seller';
    case 'paid':
      if (order.handedOverAt !== null) {
        return buyer ? 'order.hint.handed_over.buyer' : 'order.hint.handed_over.seller';
      }
      return buyer ? 'order.hint.paid.buyer' : 'order.hint.paid.seller';
    case 'disputed':
      return 'order.hint.disputed';
    case 'completed':
      return 'order.hint.completed';
    case 'refunded':
      return 'order.hint.refunded';
    case 'cancelled':
      return 'order.hint.cancelled';
  }
}

export interface OrderCountdown {
  readonly key: AppMessageKey;
  readonly until: string;
}

/** The running deadlines of an open order, shown as "… in 5 h 20 min". */
export function orderCountdowns(order: Order): OrderCountdown[] {
  const list: OrderCountdown[] = [];
  switch (order.status) {
    case 'awaiting_payment':
      if (order.paymentDeadlineAt !== null) {
        list.push({ key: 'order.countdown.payment', until: order.paymentDeadlineAt });
      }
      break;
    case 'awaiting_meetup':
      if (order.autoCompleteAt !== null) {
        list.push({ key: 'order.countdown.auto_complete', until: order.autoCompleteAt });
      } else if (
        order.meetupDeadlineAt !== null &&
        order.buyerMarkedCompletedAt === null &&
        order.sellerMarkedCompletedAt === null
      ) {
        list.push({ key: 'order.countdown.meetup', until: order.meetupDeadlineAt });
      }
      break;
    case 'paid':
      if (
        order.handedOverAt === null &&
        order.buyerConfirmedAt === null &&
        order.handoverDeadlineAt !== null
      ) {
        list.push({
          key:
            order.role === 'seller' ? 'order.countdown.handover' : 'order.countdown.handover_buyer',
          until: order.handoverDeadlineAt,
        });
      }
      if (
        order.releaseAt !== null &&
        order.releasedAt === null &&
        order.buyerConfirmedAt === null
      ) {
        list.push({ key: 'order.countdown.release', until: order.releaseAt });
      }
      break;
    default:
      break;
  }
  return list;
}

export interface OrderTimelineEntry {
  readonly key: AppMessageKey;
  readonly at: string;
}

/** What happened so far, oldest first. */
export function orderTimeline(order: Order): OrderTimelineEntry[] {
  const entries: [AppMessageKey, string | null][] = [
    ['order.timeline.created', order.createdAt],
    ['order.timeline.paid', order.paidAt],
    ['order.timeline.handed_over', order.handedOverAt],
    ['order.timeline.buyer_confirmed', order.buyerConfirmedAt],
    ['order.timeline.seller_marked', order.sellerMarkedCompletedAt],
    ['order.timeline.buyer_marked', order.buyerMarkedCompletedAt],
    ['order.timeline.released', order.releasedAt],
    ['order.timeline.completed', order.completedAt],
    ['order.timeline.refunded', order.refundedAt],
    ['order.timeline.cancelled', order.cancelledAt],
  ];
  return entries
    .filter((entry): entry is [AppMessageKey, string] => entry[1] !== null)
    .map(([key, at]) => ({ key, at }))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** The order actions shown as buttons, in display order (only those in `allowedActions`). */
const ACTION_ORDER: readonly OrderAction[] = [
  'pay',
  'mark_handed_over',
  'confirm_received',
  'mark_completed',
  'dispute',
  'report_problem',
  'cancel',
];

export function visibleOrderActions(order: Pick<Order, 'allowedActions'>): OrderAction[] {
  return ACTION_ORDER.filter((action) => order.allowedActions.includes(action));
}

/** Confirmation texts of the actions that change the order without a form. */
export const ORDER_CONFIRM: Readonly<
  Record<
    'mark_handed_over' | 'confirm_received' | 'mark_completed' | 'cancel',
    { title: AppMessageKey; body: AppMessageKey }
  >
> = {
  mark_handed_over: {
    title: 'order.confirm.mark_handed_over_title',
    // Shown only until the client settings are loaded (see `orderConfirmBody`).
    body: 'order.confirm.mark_handed_over_body_short',
  },
  confirm_received: {
    title: 'order.confirm.confirm_received_title',
    body: 'order.confirm.confirm_received_body',
  },
  mark_completed: {
    title: 'order.confirm.mark_completed_title',
    body: 'order.confirm.mark_completed_body',
  },
  cancel: { title: 'order.confirm.cancel_title', body: 'order.confirm.cancel_body' },
};

/**
 * The confirmation text of an action. "Handed over" names the escrow release time from the client
 * settings (`escrowAutoReleaseHours`, changeable in the admin panel) once they are loaded.
 */
export function orderConfirmBody(
  action: keyof typeof ORDER_CONFIRM,
  settings: Pick<ClientSettings, 'escrowAutoReleaseHours'> | null,
): { key: AppMessageKey; params?: { hours: number } } {
  if (action === 'mark_handed_over' && settings !== null) {
    return {
      key: 'order.confirm.mark_handed_over_body',
      params: { hours: settings.escrowAutoReleaseHours },
    };
  }
  return { key: ORDER_CONFIRM[action].body };
}

// ── Secure Pay setup form ────────────────────────────────────────────────────

export type PayoutFormField = keyof CreatePayoutAccountInput;

export type PayoutFormValues = Record<Exclude<PayoutFormField, 'acceptTerms'>, string> & {
  acceptTerms: boolean;
};

export const EMPTY_PAYOUT_FORM: PayoutFormValues = {
  legalName: '',
  email: '',
  pan: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  state: '',
  postalCode: '',
  bankAccountNumber: '',
  ifsc: '',
  beneficiaryName: '',
  acceptTerms: false,
};

export type PayoutFormResult =
  | { ok: true; body: CreatePayoutAccountRequest }
  | { ok: false; errors: Partial<Record<PayoutFormField, string>> };

/** Checks the form with the shared schema (the server checks again; Razorpay checks the rest). */
export function validatePayoutForm(values: PayoutFormValues): PayoutFormResult {
  const addressLine2 = values.addressLine2.trim();
  const parsed = createPayoutAccountSchema.safeParse({
    ...values,
    addressLine2: addressLine2 === '' ? undefined : addressLine2,
  });
  if (parsed.success) return { ok: true, body: parsed.data };
  return { ok: false, errors: fieldErrors(parsed.error) };
}
