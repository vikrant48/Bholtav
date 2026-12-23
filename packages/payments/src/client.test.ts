import { describe, expect, it, vi } from 'vitest';
import { RazorpayClient } from './client.js';
import { assertTestModeKey } from './env.js';
import { RazorpayError } from './errors.js';

interface Recorded {
  url: string;
  init: RequestInit;
}

function clientWith(responses: Response[]) {
  const calls: Recorded[] = [];
  const fetchMock = vi.fn((url: string | URL | Request, init?: RequestInit) => {
    const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
    calls.push({ url: href, init: init ?? {} });
    const next = responses.shift();
    if (!next) throw new Error('no response queued');
    return Promise.resolve(next);
  });
  const client = new RazorpayClient({
    keyId: 'rzp_test_abc',
    keySecret: 'secret',
    baseUrl: 'https://rzp.test/',
    fetch: fetchMock,
  });
  return { client, calls };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function bodyOf(call: Recorded | undefined): unknown {
  const body = call?.init.body;
  if (typeof body !== 'string') throw new Error('expected a JSON string body');
  return JSON.parse(body);
}

const order = {
  id: 'order_1',
  entity: 'order',
  amount: 10200,
  amount_paid: 0,
  amount_due: 10200,
  currency: 'INR',
  receipt: 'ord-1',
  status: 'created',
  notes: [],
  created_at: 1,
};

describe('RazorpayClient requests', () => {
  it('creates an order with Basic auth and a held Route transfer', async () => {
    const { client, calls } = clientWith([json(200, order)]);
    const result = await client.createOrder({
      amountPaise: 10200,
      receipt: 'ord-1',
      notes: { orderId: 'ord-1' },
      transfers: [{ account: 'acc_1', amountPaise: 10000, onHold: true }],
    });

    expect(result.id).toBe('order_1');
    expect(result.notes).toEqual({});
    expect(calls[0]?.url).toBe('https://rzp.test/v1/orders');
    expect(calls[0]?.init.method).toBe('POST');
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers.authorization).toBe(
      `Basic ${Buffer.from('rzp_test_abc:secret').toString('base64')}`,
    );
    expect(bodyOf(calls[0])).toEqual({
      amount: 10200,
      currency: 'INR',
      receipt: 'ord-1',
      notes: { orderId: 'ord-1' },
      transfers: [{ account: 'acc_1', amount: 10000, currency: 'INR', notes: {}, on_hold: 1 }],
    });
  });

  it('refunds with reverse_all and releases a transfer', async () => {
    const { client, calls } = clientWith([
      json(200, {
        id: 'rfnd_1',
        entity: 'refund',
        amount: 10200,
        currency: 'INR',
        payment_id: 'pay_1',
        status: 'pending',
        notes: { orderId: 'ord-1' },
        created_at: 1,
      }),
      json(200, {
        id: 'trf_1',
        entity: 'transfer',
        status: 'processed',
        amount: 10000,
        currency: 'INR',
        on_hold: false,
        created_at: 1,
      }),
    ]);

    const refund = await client.refundPayment('pay_1', {
      reverseAll: true,
      notes: { orderId: 'ord-1' },
    });
    expect(refund.status).toBe('pending');
    expect(calls[0]?.url).toBe('https://rzp.test/v1/payments/pay_1/refund');
    expect(bodyOf(calls[0])).toEqual({
      speed: 'normal',
      notes: { orderId: 'ord-1' },
      reverse_all: 1,
    });

    const transfer = await client.releaseTransfer('trf_1');
    expect(transfer.on_hold).toBe(false);
    expect(calls[1]?.init.method).toBe('PATCH');
    expect(calls[1]?.url).toBe('https://rzp.test/v1/transfers/trf_1');
    expect(bodyOf(calls[1])).toEqual({ on_hold: 0 });
  });

  it('keeps only safe fields of a Route product (no settlement bank details)', async () => {
    const { client } = clientWith([
      json(200, {
        id: 'acc_prd_1',
        product_name: 'route',
        activation_status: 'needs_clarification',
        requirements: [{ field_reference: 'settlements.ifsc_code', status: 'required' }],
        active_configuration: { settlements: { account_number: '1234567890' } },
      }),
    ]);
    const product = await client.updateRouteProductSettlement('acc_1', 'acc_prd_1', {
      accountNumber: '1234567890',
      ifscCode: 'HDFC0000001',
      beneficiaryName: 'A Seller',
    });
    expect(JSON.stringify(product)).not.toContain('1234567890');
    expect(product.activation_status).toBe('needs_clarification');
  });
});

describe('RazorpayClient errors', () => {
  it('maps Razorpay error answers', async () => {
    const { client } = clientWith([
      json(400, {
        error: {
          code: 'BAD_REQUEST_ERROR',
          description: 'The ifsc code is invalid',
          field: 'settlements.ifsc_code',
          reason: 'input_validation_failed',
        },
      }),
      json(503, { error: { code: 'SERVER_ERROR', description: 'down' } }),
      new Response('bad gateway', { status: 502 }),
    ]);

    const badRequest = await client.fetchPayment('pay_1').catch((error: unknown) => error);
    expect(badRequest).toBeInstanceOf(RazorpayError);
    expect(badRequest).toMatchObject({
      statusCode: 400,
      code: 'BAD_REQUEST_ERROR',
      field: 'settlements.ifsc_code',
      reason: 'input_validation_failed',
      retryable: false,
    });
    await expect(client.fetchPayment('pay_1')).rejects.toMatchObject({
      statusCode: 503,
      retryable: true,
    });
    await expect(client.fetchPayment('pay_1')).rejects.toMatchObject({
      statusCode: 502,
      code: 'HTTP_502',
      retryable: true,
    });
  });

  it('maps network failures and unexpected answers', async () => {
    const failing = new RazorpayClient({
      keyId: 'rzp_test_abc',
      keySecret: 'secret',
      fetch: () => Promise.reject(new TypeError('fetch failed')),
    });
    await expect(failing.fetchOrder('order_1')).rejects.toMatchObject({
      statusCode: 0,
      code: 'NETWORK_ERROR',
      retryable: true,
    });

    const { client } = clientWith([json(200, { unexpected: true })]);
    await expect(client.fetchOrder('order_1')).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
      retryable: false,
    });
  });
});

describe('assertTestModeKey', () => {
  it('refuses live keys outside production', () => {
    expect(() => {
      assertTestModeKey('rzp_live_abc', 'development');
    }).toThrow(/Live Razorpay keys/);
    expect(() => {
      assertTestModeKey('rzp_live_abc', 'production');
    }).not.toThrow();
    expect(() => {
      assertTestModeKey('rzp_test_abc', 'test');
    }).not.toThrow();
    expect(() => {
      assertTestModeKey(undefined, 'test');
    }).not.toThrow();
  });
});
