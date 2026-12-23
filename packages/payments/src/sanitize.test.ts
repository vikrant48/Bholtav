import { describe, expect, it } from 'vitest';
import { sanitizeRazorpayPayload } from './sanitize.js';

describe('sanitizeRazorpayPayload', () => {
  it('removes instrument, contact, KYC and notes fields at any depth', () => {
    const payload = {
      entity: 'event',
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_1',
            amount: 10200,
            status: 'captured',
            method: 'card',
            card: { last4: '1111', network: 'Visa', name: 'A Buyer' },
            card_id: 'card_1',
            vpa: 'buyer@upi',
            upi: { vpa: 'buyer@upi' },
            email: 'buyer@example.com',
            contact: '+919999999999',
            bank_account: { account_number: '1234567890' },
            notes: { orderId: 'x', comment: 'call me on 99999' },
            acquirer_data: { rrn: '123' },
          },
        },
        account: {
          entity: { id: 'acc_1', legal_info: { pan: 'ABCDE1234F' }, phone: '9999999999' },
        },
      },
    };

    const result = sanitizeRazorpayPayload(payload);
    const text = JSON.stringify(result);
    for (const secret of ['1111', 'buyer@', '9999', '1234567890', 'ABCDE1234F', 'call me']) {
      expect(text).not.toContain(secret);
    }
    expect(result).toEqual({
      entity: 'event',
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_1',
            amount: 10200,
            status: 'captured',
            method: 'card',
            acquirer_data: { rrn: '123' },
          },
        },
        account: { entity: { id: 'acc_1' } },
      },
    });
  });

  it('gives {} for non-objects and cuts long strings', () => {
    expect(sanitizeRazorpayPayload('x')).toEqual({});
    expect(sanitizeRazorpayPayload([1])).toEqual({});
    const long = sanitizeRazorpayPayload({ d: 'a'.repeat(2000) });
    expect((long.d as string).length).toBeLessThan(600);
  });
});
