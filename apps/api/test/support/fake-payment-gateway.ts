import {
  type CreateOrderInput,
  type PaymentGateway,
  RazorpayError,
  type RazorpayLinkedAccount,
  type RazorpayOrder,
  type RazorpayPayment,
  type RazorpayRefund,
  type RazorpayRouteProduct,
  type RazorpayStakeholder,
  type RazorpayTransfer,
  type RefundPaymentInput,
} from '@bholtav/payments';

/** Razorpay's answer for an unknown ID. */
function notFound(id: string): RazorpayError {
  return new RazorpayError({
    statusCode: 400,
    code: 'BAD_REQUEST_ERROR',
    description: `The id provided does not exist: ${id}`,
    retryable: false,
  });
}

/**
 * An in-memory Razorpay for the e2e tests (TEST CODE ONLY): orders, payments the test "makes" with
 * `pay`, captures, Route transfers created on capture (held), releases and refunds.
 */
export class FakePaymentGateway implements PaymentGateway {
  readonly keyId = 'rzp_test_E2EKEY';
  readonly orders = new Map<
    string,
    RazorpayOrder & { transferAccount: string; transferPaise: number }
  >();
  readonly payments = new Map<string, RazorpayPayment>();
  readonly transfers = new Map<string, RazorpayTransfer>();
  readonly refunds: RazorpayRefund[] = [];
  readonly released: string[] = [];
  private sequence = 0;

  private nextId(prefix: string): string {
    this.sequence += 1;
    return `${prefix}_E2E${String(this.sequence).padStart(10, '0')}`;
  }

  private now(): number {
    return Math.floor(Date.now() / 1000);
  }

  /** The buyer pays an order in Razorpay Checkout (test helper). */
  pay(
    razorpayOrderId: string,
    options: { status?: 'authorized' | 'captured' | 'failed'; amount?: number } = {},
  ): RazorpayPayment {
    const order = this.orders.get(razorpayOrderId);
    if (order === undefined) throw notFound(razorpayOrderId);
    const payment: RazorpayPayment = {
      id: this.nextId('pay'),
      entity: 'payment',
      amount: options.amount ?? order.amount,
      currency: 'INR',
      status: options.status ?? 'captured',
      order_id: razorpayOrderId,
      method: 'upi',
      captured: options.status === undefined || options.status === 'captured',
      error_code: options.status === 'failed' ? 'BAD_REQUEST_ERROR' : null,
      error_reason: options.status === 'failed' ? 'payment_failed' : null,
      created_at: this.now(),
    };
    this.payments.set(payment.id, payment);
    if (payment.status === 'captured') this.transferOnCapture(payment);
    return payment;
  }

  private transferOnCapture(payment: RazorpayPayment): void {
    const orderId = payment.order_id ?? null;
    const order = orderId === null ? undefined : this.orders.get(orderId);
    if (order === undefined) return;
    const transfer: RazorpayTransfer = {
      id: this.nextId('trf'),
      entity: 'transfer',
      status: 'processed',
      source: payment.id,
      recipient: order.transferAccount,
      amount: order.transferPaise,
      currency: 'INR',
      on_hold: true,
      notes: {},
      created_at: this.now(),
    };
    this.transfers.set(transfer.id, transfer);
  }

  createOrder(input: CreateOrderInput): Promise<RazorpayOrder> {
    const transfer = input.transfers[0];
    if (transfer === undefined) throw new Error('Secure Pay orders always have a transfer');
    const order = {
      id: this.nextId('order'),
      entity: 'order' as const,
      amount: input.amountPaise,
      amount_paid: 0,
      amount_due: input.amountPaise,
      currency: 'INR',
      receipt: input.receipt,
      status: 'created' as const,
      notes: { ...input.notes },
      created_at: this.now(),
      transferAccount: transfer.account,
      transferPaise: transfer.amountPaise,
    };
    this.orders.set(order.id, order);
    return Promise.resolve(order);
  }

  fetchOrder(id: string): Promise<RazorpayOrder> {
    const order = this.orders.get(id);
    return order === undefined ? Promise.reject(notFound(id)) : Promise.resolve(order);
  }

  fetchPayment(id: string): Promise<RazorpayPayment> {
    const payment = this.payments.get(id);
    return payment === undefined ? Promise.reject(notFound(id)) : Promise.resolve(payment);
  }

  capturePayment(id: string, amountPaise: number): Promise<RazorpayPayment> {
    const payment = this.payments.get(id);
    if (payment?.status !== 'authorized' || payment.amount !== amountPaise) {
      return Promise.reject(notFound(id));
    }
    const captured: RazorpayPayment = { ...payment, status: 'captured', captured: true };
    this.payments.set(id, captured);
    this.transferOnCapture(captured);
    return Promise.resolve(captured);
  }

  fetchPaymentTransfers(paymentId: string): Promise<RazorpayTransfer[]> {
    return Promise.resolve([...this.transfers.values()].filter((t) => t.source === paymentId));
  }

  refundPayment(paymentId: string, input: RefundPaymentInput): Promise<RazorpayRefund> {
    const payment = this.payments.get(paymentId);
    if (payment?.status !== 'captured') return Promise.reject(notFound(paymentId));
    const refund: RazorpayRefund = {
      id: this.nextId('rfnd'),
      entity: 'refund',
      amount: input.amountPaise ?? payment.amount,
      currency: 'INR',
      payment_id: paymentId,
      status: 'pending',
      notes: { ...(input.notes ?? {}) },
      created_at: this.now(),
    };
    this.refunds.push(refund);
    this.payments.set(paymentId, { ...payment, status: 'refunded' });
    return Promise.resolve(refund);
  }

  fetchRefund(refundId: string): Promise<RazorpayRefund> {
    const refund = this.refunds.find((r) => r.id === refundId);
    return refund === undefined ? Promise.reject(notFound(refundId)) : Promise.resolve(refund);
  }

  releaseTransfer(transferId: string): Promise<RazorpayTransfer> {
    const transfer = this.transfers.get(transferId);
    if (transfer === undefined) return Promise.reject(notFound(transferId));
    const released = { ...transfer, on_hold: false };
    this.transfers.set(transferId, released);
    this.released.push(transferId);
    return Promise.resolve(released);
  }

  createLinkedAccount(): Promise<RazorpayLinkedAccount> {
    return Promise.reject(new Error('KYC is not part of these tests'));
  }

  fetchLinkedAccount(): Promise<RazorpayLinkedAccount> {
    return Promise.reject(new Error('KYC is not part of these tests'));
  }

  createStakeholder(): Promise<RazorpayStakeholder> {
    return Promise.reject(new Error('KYC is not part of these tests'));
  }

  requestRouteProduct(): Promise<RazorpayRouteProduct> {
    return Promise.reject(new Error('KYC is not part of these tests'));
  }

  updateRouteProductSettlement(): Promise<RazorpayRouteProduct> {
    return Promise.reject(new Error('KYC is not part of these tests'));
  }

  fetchRouteProduct(): Promise<RazorpayRouteProduct> {
    return Promise.reject(new Error('KYC is not part of these tests'));
  }
}
