import { retryDelayMs } from './outbox-relay.service.js';

describe('retryDelayMs', () => {
  it('doubles from 2 seconds and stops at 5 minutes', () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([2_000, 4_000, 8_000, 16_000]);
    expect(retryDelayMs(8)).toBe(256_000);
    expect(retryDelayMs(9)).toBe(300_000);
    expect(retryDelayMs(40)).toBe(300_000);
  });
});
