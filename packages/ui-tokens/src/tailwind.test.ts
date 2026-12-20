import { describe, expect, it } from 'vitest';

import { colorSteps, palette, paletteScaleNames } from './palette.js';
import { fontSizes, radii, spacing } from './scales.js';
import { nativeWindInlineRem, tailwindThemeExtension } from './tailwind.js';
import { darkTheme, lightTheme, themeColorKeys } from './themes.js';

const kebab = (key: string): string => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

describe('tailwindThemeExtension', () => {
  const { colors, borderRadius, fontSize } = tailwindThemeExtension;

  it('only extends colors, borderRadius and fontSize (default spacing stays)', () => {
    expect(Object.keys(tailwindThemeExtension).sort()).toEqual([
      'borderRadius',
      'colors',
      'fontSize',
    ]);
  });

  it('includes every palette scale and white/black', () => {
    expect(colors.white).toBe(palette.white);
    expect(colors.black).toBe(palette.black);
    for (const name of paletteScaleNames) {
      const scale = colors[name];
      for (const step of colorSteps) {
        expect(scale, `${name}-${String(step)}`).toHaveProperty(String(step), palette[name][step]);
      }
    }
  });

  it.each(themeColorKeys)('semantic %s has DEFAULT (light) and dark', (key) => {
    const entry = colors[kebab(key)];
    expect(entry).toMatchObject({ DEFAULT: lightTheme[key], dark: darkTheme[key] });
  });

  it('uses kebab-case semantic names', () => {
    for (const name of [
      'surface-muted',
      'text-muted',
      'on-primary',
      'primary-pressed',
      'focus-ring',
      'accent-text',
    ]) {
      expect(colors, name).toHaveProperty([name, 'DEFAULT']);
    }
    expect(colors).not.toHaveProperty('surfaceMuted');
  });

  it('matches Tailwind 3 default (rem) spacing to `spacing` at nativeWindInlineRem px per rem', () => {
    // Tailwind CSS 3.4 default spacing for the keys we export. NativeWind inlines rem as 14px
    // unless `inlineRem` is set, which would make `p-4` 14px while `spacing[4]` is 16px.
    const tailwindDefaults: Readonly<Record<keyof typeof spacing, string>> = {
      0: '0px',
      px: '1px',
      0.5: '0.125rem',
      1: '0.25rem',
      1.5: '0.375rem',
      2: '0.5rem',
      2.5: '0.625rem',
      3: '0.75rem',
      4: '1rem',
      5: '1.25rem',
      6: '1.5rem',
      8: '2rem',
      10: '2.5rem',
      12: '3rem',
      16: '4rem',
      20: '5rem',
      24: '6rem',
    };
    const toPx = (value: string, remPx: number): number =>
      value.endsWith('rem') ? Number.parseFloat(value) * remPx : Number.parseFloat(value);

    expect(nativeWindInlineRem).toBe(16);
    expect(Object.keys(tailwindDefaults).sort()).toEqual(Object.keys(spacing).sort());
    for (const [key, px] of Object.entries(spacing)) {
      const value = tailwindDefaults[key as keyof typeof spacing];
      expect(toPx(value, nativeWindInlineRem), `spacing ${key}`).toBe(px);
    }
    // NativeWind's own default (14px per rem) would drift: p-4 = 14px, not spacing[4].
    expect(toPx(tailwindDefaults[4], 14)).not.toBe(spacing[4]);
  });

  it('converts radii to px strings', () => {
    for (const [name, value] of Object.entries(radii)) {
      expect(borderRadius).toHaveProperty(name, `${String(value)}px`);
    }
  });

  it('uses the Tailwind 3 [size, { lineHeight }] fontSize tuple', () => {
    expect(fontSize.base).toEqual(['16px', { lineHeight: '24px' }]);
    for (const [name, { size, lineHeight }] of Object.entries(fontSizes)) {
      expect(fontSize, name).toHaveProperty(name, [
        `${String(size)}px`,
        { lineHeight: `${String(lineHeight)}px` },
      ]);
    }
  });

  it('is plain JSON data (loadable by tailwind.config.js)', () => {
    expect(JSON.parse(JSON.stringify(tailwindThemeExtension))).toEqual(tailwindThemeExtension);
  });
});
