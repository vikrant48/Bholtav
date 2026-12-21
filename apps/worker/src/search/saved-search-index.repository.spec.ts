import { uuidV7LowerBound } from './saved-search-index.repository.js';

describe('uuidV7LowerBound', () => {
  it('puts the Unix time in milliseconds into the first 48 bits', () => {
    const time = new Date('2026-12-21T10:00:00.000Z');
    const hex = time.getTime().toString(16).padStart(12, '0');
    expect(uuidV7LowerBound(time)).toBe(
      `${hex.slice(0, 8)}-${hex.slice(8, 12)}-0000-0000-000000000000`,
    );
  });

  it('sorts below every UUID v7 of the same millisecond and above earlier ones', () => {
    const time = new Date('2026-12-21T10:00:00.000Z');
    const bound = uuidV7LowerBound(time);
    const hex = time.getTime().toString(16).padStart(12, '0');
    const same = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7abc-8def-0123456789ab`;
    const earlier = uuidV7LowerBound(new Date(time.getTime() - 1));
    expect(bound < same).toBe(true);
    expect(earlier < bound).toBe(true);
  });

  it('clamps times before 1970', () => {
    expect(uuidV7LowerBound(new Date(-1))).toBe('00000000-0000-0000-0000-000000000000');
  });
});
