import { describe, expect, it } from 'vitest';

import {
  bodyFontSizeNames,
  breakpoints,
  fontFamilies,
  fontSizes,
  fontWeights,
  radii,
  spacing,
  type FontSizeName,
} from './scales.js';

describe('spacing', () => {
  it('matches the Tailwind-compatible 4px grid', () => {
    expect(spacing).toEqual({
      0: 0,
      px: 1,
      0.5: 2,
      1: 4,
      1.5: 6,
      2: 8,
      2.5: 10,
      3: 12,
      4: 16,
      5: 20,
      6: 24,
      8: 32,
      10: 40,
      12: 48,
      16: 64,
      20: 80,
      24: 96,
    });
  });

  it('maps every numeric key to key × 4px', () => {
    for (const [key, value] of Object.entries(spacing)) {
      if (key === 'px') continue;
      expect(value, key).toBe(Number(key) * 4);
    }
  });
});

describe('radii', () => {
  it('has the expected values', () => {
    expect(radii).toEqual({ none: 0, sm: 4, md: 8, lg: 12, xl: 16, '2xl': 24, full: 9999 });
  });
});

describe('fontSizes', () => {
  const names = Object.keys(fontSizes) as FontSizeName[];
  const body = new Set<FontSizeName>(bodyFontSizeNames);

  it.each(names)('%s has a Devanagari-friendly line height', (name) => {
    const { size, lineHeight } = fontSizes[name];
    const minimum = body.has(name) ? 1.5 : 1.25;
    expect(
      lineHeight,
      `${name}: ${String(lineHeight)}px is ${(lineHeight / size).toFixed(2)}× of ${String(size)}px, needs ${String(minimum)}×`,
    ).toBeGreaterThanOrEqual(size * minimum);
    expect(Number.isInteger(size) && Number.isInteger(lineHeight)).toBe(true);
  });

  it('grows monotonically', () => {
    const sizes = names.map((name) => fontSizes[name].size);
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
  });
});

describe('fontWeights', () => {
  it('are strings, as React Native requires', () => {
    expect(fontWeights).toEqual({ regular: '400', medium: '500', semibold: '600', bold: '700' });
  });
});

describe('fontFamilies', () => {
  it('starts the sans stack with system-ui and includes Devanagari fallbacks', () => {
    const sans = fontFamilies.web.sans;
    expect(sans.startsWith('system-ui,')).toBe(true);
    expect(sans).toContain("'Noto Sans Devanagari'");
    expect(sans).toContain("'Nirmala UI'");
    expect(sans.endsWith('sans-serif')).toBe(true);
    expect(fontFamilies.web.mono.endsWith('monospace')).toBe(true);
  });

  it('has no native entry (React Native uses the platform system font)', () => {
    expect(Object.keys(fontFamilies)).toEqual(['web']);
  });
});

describe('breakpoints', () => {
  it('matches Tailwind defaults', () => {
    expect(breakpoints).toEqual({ sm: 640, md: 768, lg: 1024, xl: 1280 });
  });
});
