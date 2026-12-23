import {
  type OrderSettings,
  type OrderState,
  type OrderSystemEvent,
  type OrderTransitionResult,
  orderTransition,
} from '@bholtav/validation';
import type { OrderTimer, ProviderFailures } from './orders.repository.js';

/** The system event each timer applies (the state machine decides whether it still may). */
export const TIMER_EVENTS: Readonly<Record<OrderTimer, OrderSystemEvent>> = {
  payment_deadline: 'expire_payment',
  meetup_auto_complete: 'auto_complete',
  meetup_deadline: 'expire_meetup',
  escrow_release: 'complete_release',
  handover_deadline: 'handover_timeout',
};

/**
 * What a timer does to an order now, decided again under the locks with the database clock: a
 * member's action (paid, handed over, disputed, marked…) or another run may have changed it since
 * the order was found due. Not ok → nothing to do.
 */
export function timerTransition(
  timer: OrderTimer,
  order: OrderState,
  now: Date,
  settings: OrderSettings,
): OrderTransitionResult {
  return orderTransition(order, TIMER_EVENTS[timer], 'system', now, settings);
}

const MINUTE_MS = 60_000;
/** Longest wait between two attempts of a failing Razorpay call. */
export const MAX_RETRY_DELAY_MS = 60 * MINUTE_MS;

/** Wait before the next attempt after `failures` failed ones: 1, 2, 4 … 60 minutes. */
export function retryDelayMs(failures: number): number {
  if (failures <= 0) return 0;
  return Math.min(MINUTE_MS * 2 ** Math.min(failures - 1, 16), MAX_RETRY_DELAY_MS);
}

/** Whether a failing provider call (release, refund) may be tried again now. */
export function retryDue(failures: ProviderFailures, now: Date): boolean {
  if (failures.count === 0 || failures.lastAt === null) return true;
  return now.getTime() - failures.lastAt.getTime() >= retryDelayMs(failures.count);
}
