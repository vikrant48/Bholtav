import { describe, expect, expectTypeOf, it } from 'vitest';

import { contrastRatio } from './contrast.js';
import { colorSteps, palette, paletteScaleNames } from './palette.js';
import {
  darkTheme,
  lightTheme,
  themeColorKeys,
  themes,
  type ThemeColorKey,
  type ThemeColors,
  type ThemeName,
} from './themes.js';

const AA_TEXT = 4.5;
const AA_NON_TEXT = 3;

/** [foreground, background, minimum ratio] – WCAG 2.2 AA pairings the UI relies on. */
const pairs: readonly (readonly [ThemeColorKey, ThemeColorKey, number])[] = [
  ['text', 'background', AA_TEXT],
  ['text', 'surface', AA_TEXT],
  ['text', 'surfaceMuted', AA_TEXT],
  ['textMuted', 'background', AA_TEXT],
  ['textMuted', 'surface', AA_TEXT],
  ['onPrimary', 'primary', AA_TEXT],
  ['onPrimary', 'primaryPressed', AA_TEXT],
  ['onAccent', 'accent', AA_TEXT],
  // Saffron as text (prices, offers): the `accent` fill itself is too light for this.
  ['accentText', 'background', AA_TEXT],
  ['accentText', 'surface', AA_TEXT],
  ['accentText', 'surfaceMuted', AA_TEXT],
  ['onSuccess', 'success', AA_TEXT],
  ['onWarning', 'warning', AA_TEXT],
  ['onDanger', 'danger', AA_TEXT],
  ['onInfo', 'info', AA_TEXT],
  ['textInverse', 'text', AA_TEXT],
  ['focusRing', 'background', AA_NON_TEXT],
  ['focusRing', 'surface', AA_NON_TEXT],
  // The ring is drawn with an offset in the surrounding surface colour (see ThemeColors docs),
  // so it must stand out against every surface that can be that offset.
  ['focusRing', 'surfaceMuted', AA_NON_TEXT],
  ['borderStrong', 'background', AA_NON_TEXT],
  ['borderStrong', 'surface', AA_NON_TEXT],
];

const themeNames: readonly ThemeName[] = ['light', 'dark'];

const paletteHexes = new Set<string>([
  palette.white,
  palette.black,
  ...paletteScaleNames.flatMap((name) => colorSteps.map((step) => palette[name][step])),
]);

describe.each(themeNames)('%s theme', (themeName) => {
  const theme = themes[themeName];

  it.each(pairs)('%s on %s has contrast >= %d', (foreground, background, minimum) => {
    const ratio = contrastRatio(theme[foreground], theme[background]);
    expect(
      ratio,
      `${themeName}: ${foreground} ${theme[foreground]} on ${background} ${theme[background]} ` +
        `is ${ratio.toFixed(2)}:1, needs ${String(minimum)}:1`,
    ).toBeGreaterThanOrEqual(minimum);
  });

  it('uses only palette hexes (except the rgba overlay)', () => {
    for (const key of themeColorKeys) {
      if (key === 'overlay') continue;
      expect(paletteHexes.has(theme[key]), `${themeName}.${key} = ${theme[key]}`).toBe(true);
    }
  });

  it('uses an rgba() overlay', () => {
    expect(theme.overlay).toMatch(/^rgba\(\d{1,3}, \d{1,3}, \d{1,3}, (?:0|1|0?\.\d+)\)$/);
  });
});

describe('themes', () => {
  it('keeps the accent and warning fills distinct from their text-safe variant', () => {
    // Regression: light `accent` (#f97316) is only ~2.7:1 on background, so it must not be the
    // colour recommended for price text; `accentText` is.
    expect(contrastRatio(lightTheme.accent, lightTheme.background)).toBeLessThan(AA_TEXT);
    expect(lightTheme.accentText).not.toBe(lightTheme.accent);
  });

  it('documents why focusRing needs an offset: it may match primary', () => {
    // Dark focusRing equals primary, so a ring flush against a primary button is invisible.
    // The offset (gap) in background/surface/surfaceMuted is what the contrast table checks.
    expect(contrastRatio(darkTheme.focusRing, darkTheme.primary)).toBeLessThan(AA_NON_TEXT);
  });

  it('light and dark define exactly the same keys, all of themeColorKeys', () => {
    const expected = [...themeColorKeys].sort();
    expect(Object.keys(lightTheme).sort()).toEqual(expected);
    expect(Object.keys(darkTheme).sort()).toEqual(expected);
  });

  it('exposes both themes by name', () => {
    expect(themes.light).toBe(lightTheme);
    expect(themes.dark).toBe(darkTheme);
    expectTypeOf(themes.dark).toEqualTypeOf<ThemeColors>();
    expectTypeOf<keyof typeof themes>().toEqualTypeOf<ThemeName>();
  });
});
