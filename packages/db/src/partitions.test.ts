import { describe, expect, it } from 'vitest';
import { expiredPartitionNames } from './partitions.js';

describe('expiredPartitionNames', () => {
  const names = [
    'notifications_default',
    'notifications_p202608',
    'notifications_p202609',
    'notifications_p202610',
    'notifications_p202612',
    'messages_p202001',
    'notifications_p202613',
  ];

  it('returns only whole months older than the retention, never the default partition', () => {
    // 90 days before 2026-12-23 is 2026-09-24: only August has ended by then (September ends on
    // 2026-10-01). 90 days before 2026-12-30 is 2026-10-01: September is out too.
    const at = (iso: string) => expiredPartitionNames('notifications', names, 90, new Date(iso));
    expect(at('2026-12-23T00:00:00Z')).toEqual(['notifications_p202608']);
    expect(at('2026-12-30T00:00:00Z')).toEqual(['notifications_p202608', 'notifications_p202609']);
  });

  it('refuses a retention that is not a positive whole number of days', () => {
    expect(() => expiredPartitionNames('notifications', names, 0, new Date())).toThrow(RangeError);
  });
});
