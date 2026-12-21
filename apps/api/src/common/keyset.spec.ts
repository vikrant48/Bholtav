import { timeKeysetCursor } from './keyset.js';

describe('timeKeysetCursor', () => {
  const position = { t: '2026-12-21T10:15:30.123456Z', id: '0193f1a2-0000-7000-8000-000000000001' };

  it('round-trips a position with microseconds', () => {
    expect(timeKeysetCursor.decode(timeKeysetCursor.encode(position))).toEqual(position);
  });

  it('rejects positions without the exact (microsecond) timestamp', () => {
    expect(() => timeKeysetCursor.encode({ ...position, t: '2026-12-21T10:15:30.123Z' })).toThrow();
    expect(timeKeysetCursor.decode('not-a-cursor')).toBeNull();
  });
});
