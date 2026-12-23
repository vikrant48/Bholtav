import type { OrderSettings, OrderState } from '@bholtav/validation';
import { MAX_RETRY_DELAY_MS, retryDelayMs, retryDue, timerTransition } from './order-timers.js';

const NOW = new Date('2026-12-23T10:00:00.000Z');
const HOUR = 3_600_000;
const past = new Date(NOW.getTime() - HOUR);
const future = new Date(NOW.getTime() + HOUR);

const SETTINGS: OrderSettings = {
  buyerProtectionFeeBps: 200,
  escrowAutoReleaseHours: 48,
  handoverDays: 7,
  meetupConfirmHours: 72,
  meetupDays: 7,
};

const BLANK: OrderState = {
  method: 'secure_pay',
  status: 'awaiting_payment',
  paymentDeadlineAt: null,
  paidAt: null,
  handoverDeadlineAt: null,
  handedOverAt: null,
  releaseAt: null,
  releasedAt: null,
  buyerConfirmedAt: null,
  sellerMarkedCompletedAt: null,
  buyerMarkedCompletedAt: null,
  autoCompleteAt: null,
  meetupDeadlineAt: null,
};

function order(values: Partial<OrderState>): OrderState {
  return { ...BLANK, ...values };
}

describe('timerTransition', () => {
  it('cancels an unpaid order only after its payment deadline', () => {
    const due = timerTransition(
      'payment_deadline',
      order({ paymentDeadlineAt: past }),
      NOW,
      SETTINGS,
    );
    expect(due).toMatchObject({
      ok: true,
      transition: { status: 'cancelled', cancelReason: 'payment_timeout' },
    });
    expect(
      timerTransition('payment_deadline', order({ paymentDeadlineAt: future }), NOW, SETTINGS).ok,
    ).toBe(false);
    // Paid meanwhile (webhook raced the timer): nothing to do.
    expect(
      timerTransition(
        'payment_deadline',
        order({ status: 'paid', paymentDeadlineAt: past, paidAt: past }),
        NOW,
        SETTINGS,
      ).ok,
    ).toBe(false);
  });

  it('auto-completes a marked meetup and sells the listing; expires an unmarked one', () => {
    const meetup = { method: 'meet_in_person', status: 'awaiting_meetup' } as const;
    const marked = order({ ...meetup, sellerMarkedCompletedAt: past, autoCompleteAt: past });
    expect(timerTransition('meetup_auto_complete', marked, NOW, SETTINGS)).toMatchObject({
      ok: true,
      transition: { status: 'completed', effects: ['mark_listing_sold'] },
    });
    // A reported problem cleared the auto-complete.
    expect(
      timerTransition('meetup_auto_complete', { ...marked, autoCompleteAt: null }, NOW, SETTINGS)
        .ok,
    ).toBe(false);
    expect(
      timerTransition(
        'meetup_deadline',
        order({ ...meetup, meetupDeadlineAt: past }),
        NOW,
        SETTINGS,
      ),
    ).toMatchObject({ ok: true, transition: { cancelReason: 'meetup_timeout' } });
    // One side marked: the auto-complete decides, never the meetup deadline.
    expect(
      timerTransition('meetup_deadline', { ...marked, meetupDeadlineAt: past }, NOW, SETTINGS).ok,
    ).toBe(false);
  });

  it('releases escrow when due unless disputed; refunds when never handed over', () => {
    const paid = order({ status: 'paid', paidAt: past, handoverDeadlineAt: future });
    expect(
      timerTransition(
        'escrow_release',
        { ...paid, handedOverAt: past, releaseAt: past },
        NOW,
        SETTINGS,
      ),
    ).toMatchObject({ ok: true, transition: { status: 'completed' } });
    expect(
      timerTransition(
        'escrow_release',
        { ...paid, status: 'disputed', handedOverAt: past, releaseAt: past },
        NOW,
        SETTINGS,
      ).ok,
    ).toBe(false);
    expect(
      timerTransition('handover_deadline', { ...paid, handoverDeadlineAt: past }, NOW, SETTINGS),
    ).toMatchObject({ ok: true, transition: { status: 'refunded', effects: ['refund_payment'] } });
    expect(
      timerTransition(
        'handover_deadline',
        { ...paid, handoverDeadlineAt: past, handedOverAt: past },
        NOW,
        SETTINGS,
      ).ok,
    ).toBe(false);
  });
});

describe('retry backoff', () => {
  it('doubles from one minute up to an hour', () => {
    expect(retryDelayMs(0)).toBe(0);
    expect(retryDelayMs(1)).toBe(60_000);
    expect(retryDelayMs(3)).toBe(4 * 60_000);
    expect(retryDelayMs(30)).toBe(MAX_RETRY_DELAY_MS);
  });

  it('waits after the last failure', () => {
    expect(retryDue({ count: 0, lastAt: null }, NOW)).toBe(true);
    const lastAt = new Date(NOW.getTime() - 90_000);
    expect(retryDue({ count: 1, lastAt }, NOW)).toBe(true);
    expect(retryDue({ count: 2, lastAt }, NOW)).toBe(false);
  });
});
