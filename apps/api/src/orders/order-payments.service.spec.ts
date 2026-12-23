import type { OrderRow, Reservation, Tx } from '@bholtav/db';
import type { PaymentGateway, RazorpayPayment } from '@bholtav/payments';
import type { OrderSettings } from '@bholtav/validation';
import type { Env } from '../config/env.js';
import type { OfferListing } from '../offers/offers.repository.js';
import type { CheckoutTokens } from './checkout-tokens.js';
import { OrderEffects, type OrderLifecycle } from './order-lifecycle.service.js';
import { OrderPaymentsService } from './order-payments.service.js';

const ORDER = '0193f1a2-0000-7000-8000-0000000000d1';
const LISTING = '0193f1a2-0000-7000-8000-000000000001';
const RESERVATION = '0193f1a2-0000-7000-8000-0000000000e1';
const NOW = new Date('2026-12-23T10:00:00.000Z');
const tx = {} as unknown as Tx;

const settings: OrderSettings = {
  buyerProtectionFeeBps: 200,
  escrowAutoReleaseHours: 48,
  handoverDays: 7,
  meetupConfirmHours: 72,
  meetupDays: 7,
};

function order(overrides: Partial<OrderRow> = {}): OrderRow {
  return {
    id: ORDER,
    listingId: LISTING,
    reservationId: RESERVATION,
    buyerId: '0193f1a2-0000-7000-8000-000000000b01',
    sellerId: '0193f1a2-0000-7000-8000-0000000000aa',
    conversationId: '0193f1a2-0000-7000-8000-0000000000c1',
    method: 'secure_pay',
    status: 'awaiting_payment',
    totalPaise: 1_530_000,
    pricePaise: 1_500_000,
    razorpayOrderId: 'order_TEST123456',
    razorpayPaymentId: null,
    refundId: null,
    paymentDeadlineAt: new Date(NOW.getTime() + 3_600_000),
    paidAt: null,
    handedOverAt: null,
    buyerConfirmedAt: null,
    releaseAt: null,
    releasedAt: null,
    ...overrides,
  } as OrderRow;
}

function payment(overrides: Partial<RazorpayPayment> = {}): RazorpayPayment {
  return {
    id: 'pay_TEST123456',
    entity: 'payment',
    amount: 1_530_000,
    currency: 'INR',
    status: 'captured',
    order_id: 'order_TEST123456',
    created_at: 1_766_484_000,
    ...overrides,
  };
}

function setup(state: { order: OrderRow; listingStatus?: OfferListing['status'] }) {
  const gateway = {
    keyId: 'rzp_test_KEY',
    capturePayment: vi.fn(),
    refundPayment: vi.fn().mockResolvedValue({
      id: 'rfnd_TEST123456',
      amount: 1_530_000,
      status: 'pending',
    }),
  };
  const lifecycle = {
    orders: {
      findOrderByRazorpayOrderId: vi.fn().mockResolvedValue(state.order),
      updateOrder: vi.fn().mockResolvedValue(state.order),
    },
    lock: vi.fn().mockResolvedValue({
      order: state.order,
      listing: { id: LISTING, status: state.listingStatus ?? 'reserved' },
      reservation: { id: RESERVATION, status: 'active' } as Reservation,
      settings,
      now: NOW,
    }),
    apply: vi.fn(
      (
        _tx: Tx,
        _effects: OrderEffects,
        locked: { order: OrderRow },
        _transition: unknown,
        _by: string,
        _extra: Partial<OrderRow>,
      ) => Promise.resolve({ ...locked.order, status: 'paid' }),
    ),
    event: vi.fn().mockResolvedValue(undefined),
    notice: vi.fn(),
    logPayment: vi.fn().mockResolvedValue(undefined),
  };
  const service = new OrderPaymentsService(
    lifecycle as unknown as OrderLifecycle,
    {} as unknown as CheckoutTokens,
    gateway as unknown as PaymentGateway,
    {} as unknown as Env,
  );
  return { service, gateway, lifecycle };
}

describe('OrderPaymentsService.markPaid', () => {
  it('marks the order paid once; the same payment again changes nothing', async () => {
    const first = setup({ order: order() });
    await expect(
      first.service.markPaid(tx, new OrderEffects(), { payment: payment() }),
    ).resolves.toBe('paid');
    expect(first.lifecycle.apply).toHaveBeenCalledOnce();
    expect(first.lifecycle.apply.mock.calls[0]?.[5]).toEqual({
      razorpayPaymentId: 'pay_TEST123456',
    });
    expect(first.lifecycle.event).toHaveBeenCalledWith(
      tx,
      'order.paid',
      expect.anything(),
      'buyer',
    );

    // Verify and the webhooks report the same payment: the second report is a no-op.
    const again = setup({
      order: order({ status: 'paid', razorpayPaymentId: 'pay_TEST123456', paidAt: NOW }),
    });
    await expect(
      again.service.markPaid(tx, new OrderEffects(), { payment: payment() }),
    ).resolves.toBe('already_paid');
    expect(again.lifecycle.apply).not.toHaveBeenCalled();
    expect(again.lifecycle.logPayment).not.toHaveBeenCalled();
    expect(again.gateway.refundPayment).not.toHaveBeenCalled();
  });

  it('refunds a payment that arrives after the order was cancelled', async () => {
    const { service, gateway, lifecycle } = setup({
      order: order({ status: 'cancelled', cancelReason: 'buyer', cancelledAt: NOW }),
      listingStatus: 'active',
    });
    await expect(service.markPaid(tx, new OrderEffects(), { payment: payment() })).resolves.toBe(
      'late',
    );
    expect(gateway.refundPayment).toHaveBeenCalledWith(
      'pay_TEST123456',
      expect.objectContaining({ reverseAll: true }),
    );
    expect(lifecycle.orders.updateOrder).toHaveBeenCalledWith(tx, ORDER, {
      refundId: 'rfnd_TEST123456',
      refundStatus: 'pending',
    });
    expect(lifecycle.logPayment).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ kind: 'late_payment_refunded' }),
    );
    expect(lifecycle.apply).not.toHaveBeenCalled();
  });

  it('refunds a payment of the wrong amount', async () => {
    const { service, gateway, lifecycle } = setup({ order: order() });
    await expect(
      service.markPaid(tx, new OrderEffects(), { payment: payment({ amount: 100 }) }),
    ).resolves.toBe('mismatch');
    expect(gateway.refundPayment).toHaveBeenCalledOnce();
    expect(lifecycle.logPayment).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ kind: 'amount_mismatch' }),
    );
  });
});
