import { describe, expect, it, jest } from '@jest/globals';
import { parseNumberText } from './number-field';
import { parseRupees } from './price-step';
import { formatClock } from './video-trimmer';

jest.mock('expo-video', () => ({ useVideoPlayer: jest.fn(), VideoView: () => null }));

describe('number input', () => {
  it('parses whole and decimal numbers, empty text and rejects the rest', () => {
    expect(parseNumberText('12', true)).toBe(12);
    expect(parseNumberText('1,200', true)).toBe(1200);
    expect(parseNumberText('  ', true)).toBeUndefined();
    expect(parseNumberText('12.5', true)).toBeNull();
    expect(parseNumberText('12.5', false)).toBe(12.5);
    expect(parseNumberText('12.', false)).toBeNull();
    expect(parseNumberText('abc', false)).toBeNull();
  });
});

describe('price input', () => {
  it('turns rupees into paise and explains bad prices', () => {
    expect(parseRupees('25,000')).toEqual({ paise: 2_500_000 });
    expect(parseRupees('₹ 1,25,000')).toEqual({ paise: 12_500_000 });
    expect(parseRupees('')).toEqual({ paise: null });
    expect(parseRupees('12.50')).toEqual({ error: 'validation.price.not_whole_rupees' });
    expect(parseRupees('0')).toEqual({ error: 'validation.price.too_low' });
  });
});

describe('formatClock', () => {
  it('shows minutes and seconds', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(7)).toBe('0:07');
    expect(formatClock(75.5)).toBe('1:15.5');
    expect(formatClock(9.96)).toBe('0:10');
  });
});
