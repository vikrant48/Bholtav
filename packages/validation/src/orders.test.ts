import { describe, expect, it } from 'vitest';
import {
  allowedOrderActions,
  buyerProtectionFeePaise,
  canResubmitPayoutAccount,
  createPayoutAccountSchema,
  isTicketOutcomeAllowed,
  type OrderSettings,
  type OrderState,
  orderTotals,
  orderTransition,
  verifyPaymentSchema,
} from './orders.js';

const SETTINGS: OrderSettings = {
  buyerProtectionFeeBps: 200,
  escrowAutoReleaseHours: 48,
  handoverDays: 7,
  meetupConfirmHours: 72,
  meetupDays: 7,
};
const HOUR = 3_600_000;
const NOW = new Date('2026-12-23T10:00:00.000Z');
const later = (hours: number) => new Date(NOW.getTime() + hours * HOUR);

const BLANK = {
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
} as const;

const awaitingPayment: OrderState = {
  ...BLANK,
  method: 'secure_pay',
  status: 'awaiting_payment',
  paymentDeadlineAt: later(24),
};
const paid: OrderState = {
  ...BLANK,
  method: 'secure_pay',
  status: 'paid',
  paidAt: NOW,
  handoverDeadlineAt: later(7 * 24),
};
const meetup: OrderState = {
  ...BLANK,
  method: 'meet_in_person',
  status: 'awaiting_meetup',
  meetupDeadlineAt: later(7 * 24),
};

describe('amounts', () => {
  it('rounds the buyer protection fee half up to the paisa', () => {
    expect(buyerProtectionFeePaise(1_000_000, 200)).toBe(20_000);
    expect(buyerProtectionFeePaise(12_525, 200)).toBe(251); // 250.5 → 251
    expect(buyerProtectionFeePaise(12_475, 200)).toBe(250); // 249.5 → 250
    expect(buyerProtectionFeePaise(100, 0)).toBe(0);
  });

  it('charges no fee for meet in person', () => {
    expect(orderTotals(1_000_000, 'secure_pay', 200)).toEqual({
      pricePaise: 1_000_000,
      buyerFeePaise: 20_000,
      totalPaise: 1_020_000,
      feeBps: 200,
    });
    expect(orderTotals(1_000_000, 'meet_in_person', 200).totalPaise).toBe(1_000_000);
  });
});

describe('orderTransition', () => {
  it('runs the Secure Pay happy path', () => {
    const pay = orderTransition(paid, 'mark_handed_over', 'seller', NOW, SETTINGS);
    expect(pay).toEqual({
      ok: true,
      transition: {
        status: 'paid',
        set: { handedOverAt: NOW, releaseAt: later(48) },
        cancelReason: null,
        effects: [],
      },
    });
    const handedOver: OrderState = { ...paid, handedOverAt: NOW, releaseAt: later(48) };
    expect(orderTransition(handedOver, 'complete_release', 'system', later(47), SETTINGS)).toEqual({
      ok: false,
      code: 'order.invalid_state',
    });
    const released = orderTransition(handedOver, 'complete_release', 'system', later(48), SETTINGS);
    expect(released.ok && released.transition.status).toBe('completed');
  });

  it('marks paid, sells the listing and starts the hand-over clock', () => {
    const result = orderTransition(awaitingPayment, 'mark_paid', 'system', NOW, SETTINGS);
    expect(result.ok && result.transition).toEqual({
      status: 'paid',
      set: { paidAt: NOW, handoverDeadlineAt: later(7 * 24) },
      cancelReason: null,
      effects: ['mark_listing_sold'],
    });
  });

  it('refunds when the seller never hands over, and lets the buyer dispute before release', () => {
    const refund = orderTransition(paid, 'handover_timeout', 'system', later(7 * 24), SETTINGS);
    expect(refund.ok && refund.transition.effects).toEqual(['refund_payment']);
    const dispute = orderTransition(paid, 'dispute', 'buyer', NOW, SETTINGS);
    expect(dispute.ok && dispute.transition.status).toBe('disputed');
    const released: OrderState = { ...paid, handedOverAt: NOW, releaseAt: later(48) };
    expect(orderTransition(released, 'dispute', 'buyer', later(49), SETTINGS).ok).toBe(false);
  });

  it('refuses the wrong actor and past deadlines', () => {
    expect(orderTransition(paid, 'confirm_received', 'seller', NOW, SETTINGS)).toEqual({
      ok: false,
      code: 'order.not_allowed',
    });
    expect(orderTransition(awaitingPayment, 'pay', 'buyer', later(25), SETTINGS)).toEqual({
      ok: false,
      code: 'order.payment_deadline_passed',
    });
    expect(orderTransition(paid, 'resolve_refund', 'system', NOW, SETTINGS).ok).toBe(false);
  });

  it('lets support resolve a meetup problem by completing or cancelling the order', () => {
    const reported: OrderState = { ...meetup, sellerMarkedCompletedAt: NOW };
    const complete = orderTransition(reported, 'resolve_complete', 'admin', later(1), SETTINGS);
    expect(complete.ok && complete.transition.status).toBe('completed');
    expect(complete.ok && complete.transition.effects).toEqual(['mark_listing_sold']);
    const cancel = orderTransition(reported, 'resolve_cancel', 'admin', later(1), SETTINGS);
    expect(cancel.ok && cancel.transition.cancelReason).toBe('support');
    expect(cancel.ok && cancel.transition.effects).toEqual(['release_listing']);
    expect(orderTransition(reported, 'resolve_cancel', 'buyer', NOW, SETTINGS).ok).toBe(false);
    expect(orderTransition(paid, 'resolve_complete', 'admin', NOW, SETTINGS).ok).toBe(false);
    expect(isTicketOutcomeAllowed('meetup_problem', 'complete')).toBe(true);
    expect(isTicketOutcomeAllowed('meetup_problem', 'refund')).toBe(false);
    expect(isTicketOutcomeAllowed('order_dispute', 'cancel')).toBe(false);
    expect(canResubmitPayoutAccount('needs_clarification')).toBe(true);
    expect(canResubmitPayoutAccount('activated')).toBe(false);
  });

  it('completes a meetup on the second mark, or after the confirm window', () => {
    const first = orderTransition(meetup, 'mark_completed', 'seller', NOW, SETTINGS);
    expect(first.ok && first.transition.set).toEqual({
      sellerMarkedCompletedAt: NOW,
      autoCompleteAt: later(72),
    });
    const marked: OrderState = {
      ...meetup,
      sellerMarkedCompletedAt: NOW,
      autoCompleteAt: later(72),
    };
    const second = orderTransition(marked, 'mark_completed', 'buyer', later(1), SETTINGS);
    expect(second.ok && second.transition.status).toBe('completed');
    expect(second.ok && second.transition.effects).toEqual(['mark_listing_sold']);
    const auto = orderTransition(marked, 'auto_complete', 'system', later(72), SETTINGS);
    expect(auto.ok && auto.transition.status).toBe('completed');
    const problem = orderTransition(marked, 'report_problem', 'buyer', later(1), SETTINGS);
    expect(problem.ok && problem.transition.set).toEqual({ autoCompleteAt: null });
    expect(
      orderTransition(meetup, 'expire_meetup', 'system', later(7 * 24), SETTINGS),
    ).toMatchObject({
      ok: true,
      transition: { status: 'cancelled', cancelReason: 'meetup_timeout' },
    });
  });
});

describe('allowedOrderActions', () => {
  it('lists exactly the actions of each side', () => {
    expect(allowedOrderActions(awaitingPayment, 'buyer', NOW)).toEqual(['pay', 'cancel']);
    expect(allowedOrderActions(awaitingPayment, 'seller', NOW)).toEqual(['cancel']);
    expect(allowedOrderActions(paid, 'buyer', NOW)).toEqual(['confirm_received', 'dispute']);
    expect(allowedOrderActions(paid, 'seller', NOW)).toEqual(['mark_handed_over']);
    expect(allowedOrderActions(meetup, 'buyer', NOW)).toEqual(['cancel', 'mark_completed']);
    expect(allowedOrderActions({ ...paid, status: 'completed' }, 'buyer', NOW)).toEqual([]);
  });
});

describe('request schemas', () => {
  it('validates and normalises the payout form', () => {
    const parsed = createPayoutAccountSchema.parse({
      legalName: 'Asha Verma',
      email: 'Asha@Example.com',
      pan: 'abcde1234f',
      addressLine1: '12 MG Road',
      city: 'Pune',
      state: 'Maharashtra',
      postalCode: '411001',
      bankAccountNumber: '123456789012',
      ifsc: 'hdfc0001234',
      beneficiaryName: 'Asha Verma',
      acceptTerms: true,
    });
    expect(parsed.pan).toBe('ABCDE1234F');
    expect(parsed.ifsc).toBe('HDFC0001234');
    const bad = createPayoutAccountSchema.safeParse({
      ...parsed,
      pan: 'ABCD1234F',
      acceptTerms: false,
    });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues.map((issue) => issue.message).sort()).toEqual([
      'validation.payout.pan_invalid',
      'validation.payout.terms_required',
    ]);
  });

  it('accepts only Razorpay-shaped checkout results', () => {
    const valid = {
      razorpayOrderId: 'order_IluGWxBm9U8zJ8',
      razorpayPaymentId: 'pay_IluGWxBm9U8zJ9',
      razorpaySignature: 'a'.repeat(64),
    };
    expect(verifyPaymentSchema.safeParse(valid).success).toBe(true);
    expect(verifyPaymentSchema.safeParse({ ...valid, razorpaySignature: 'xyz' }).success).toBe(
      false,
    );
  });
});
