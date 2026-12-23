import { UnauthorizedException } from '@nestjs/common';
import type { Tx } from '@bholtav/db';
import { webhookSignature } from '@bholtav/payments';
import type { Env } from '../config/env.js';
import { OrderEffects, type OrderLifecycle } from './order-lifecycle.service.js';
import type { OrderPaymentsService } from './order-payments.service.js';
import { RazorpayWebhookService } from './razorpay-webhook.service.js';

const SECRET = 'test-only-razorpay-webhook-secret';
const tx = {} as unknown as Tx;

const body = Buffer.from(
  JSON.stringify({
    entity: 'event',
    event: 'payment.captured',
    account_id: 'acc_PLATFORM',
    contains: ['payment'],
    payload: {
      payment: {
        entity: {
          id: 'pay_TEST123456',
          entity: 'payment',
          amount: 1_530_000,
          currency: 'INR',
          status: 'captured',
          order_id: 'order_TEST123456',
          created_at: 1_766_484_000,
        },
      },
    },
    created_at: 1_766_484_000,
  }),
);

function setup(claimed = true) {
  const lifecycle = {
    orders: { primary: {}, claimWebhookEvent: vi.fn().mockResolvedValue(claimed) },
    run: vi.fn(async (input: { work: (t: Tx, e: OrderEffects) => Promise<unknown> }) => ({
      value: await input.work(tx, new OrderEffects()),
      replay: false,
    })),
    logPayment: vi.fn().mockResolvedValue(undefined),
  };
  const payments = { markPaid: vi.fn().mockResolvedValue('paid') };
  const service = new RazorpayWebhookService(
    lifecycle as unknown as OrderLifecycle,
    payments as unknown as OrderPaymentsService,
    { RAZORPAY_WEBHOOK_SECRET: SECRET } as unknown as Env,
  );
  return { service, lifecycle, payments };
}

describe('RazorpayWebhookService', () => {
  it('rejects a wrong or missing signature with 401, logs it, and handles nothing', async () => {
    const { service, lifecycle, payments } = setup();
    for (const signature of [webhookSignature(body, 'another-secret'), undefined]) {
      await expect(service.handle(signature, 'evt_TEST1', body)).rejects.toThrow(
        UnauthorizedException,
      );
    }
    expect(lifecycle.logPayment).toHaveBeenCalledWith(
      lifecycle.orders.primary,
      expect.objectContaining({ kind: 'webhook_rejected', razorpayEventId: 'evt_TEST1' }),
    );
    // The body is never stored.
    expect(JSON.stringify(lifecycle.logPayment.mock.calls)).not.toContain('pay_TEST123456');
    expect(lifecycle.run).not.toHaveBeenCalled();
    expect(payments.markPaid).not.toHaveBeenCalled();
  });

  it('applies a signed payment once; a duplicate delivery does nothing', async () => {
    const first = setup(true);
    await expect(
      first.service.handle(webhookSignature(body, SECRET), 'evt_TEST1', body),
    ).resolves.toBe('handled');
    expect(first.payments.markPaid).toHaveBeenCalledOnce();

    const duplicate = setup(false);
    await expect(
      duplicate.service.handle(webhookSignature(body, SECRET), 'evt_TEST1', body),
    ).resolves.toBe('duplicate');
    expect(duplicate.payments.markPaid).not.toHaveBeenCalled();
  });
});
