import { describe, expect, it } from 'vitest';
import { distanceText, formatCount, localizedText, monthYear, relativeTime } from './format';

const t = (key: 'unit.km' | 'unit.m', params: { value: string }) =>
  key === 'unit.km' ? `${params.value} km` : `${params.value} m`;

describe('distanceText', () => {
  it('uses metres below 1 km and one decimal below 10 km', () => {
    expect(distanceText(0.42, 'en', t)).toBe('400 m');
    expect(distanceText(4.25, 'en', t)).toBe('4.3 km');
    expect(distanceText(35.4, 'en', t)).toBe('35 km');
  });
});

describe('formatCount', () => {
  it('groups digits the Indian way', () => {
    expect(formatCount(120000, 'en')).toBe('1,20,000');
  });
});

describe('relativeTime', () => {
  const now = new Date('2026-12-21T12:00:00.000Z');

  it('picks a unit that fits', () => {
    expect(relativeTime('2026-12-21T11:59:50.000Z', 'en', now)).toBe('1 minute ago');
    expect(relativeTime('2026-12-21T09:00:00.000Z', 'en', now)).toBe('3 hours ago');
    expect(relativeTime('2026-12-20T12:00:00.000Z', 'en', now)).toBe('yesterday');
    expect(relativeTime('2026-12-07T12:00:00.000Z', 'en', now)).toBe('2 weeks ago');
    expect(relativeTime('2026-09-01T12:00:00.000Z', 'en', now)).toBe('3 months ago');
    expect(relativeTime('2024-12-01T12:00:00.000Z', 'en', now)).toBe('2 years ago');
  });

  it('speaks Hindi', () => {
    expect(relativeTime('2026-12-21T09:00:00.000Z', 'hi', now)).toContain('घंटे');
  });

  it('never shows a time in the future', () => {
    expect(relativeTime('2026-12-22T12:00:00.000Z', 'en', now)).toBe('1 minute ago');
  });
});

describe('monthYear / localizedText', () => {
  it('formats member-since dates and picks the language', () => {
    expect(monthYear('2026-01-15T00:00:00.000Z', 'en')).toBe('January 2026');
    expect(localizedText({ en: 'Mobiles', hi: 'मोबाइल' }, 'hi')).toBe('मोबाइल');
    expect(localizedText({ en: 'Mobiles' }, 'hi')).toBe('Mobiles');
  });
});
