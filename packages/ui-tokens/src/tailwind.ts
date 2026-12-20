/**
 * Tailwind CSS 3.4 theme extension for the mobile app (NativeWind v4).
 *
 * Usage in `apps/mobile/tailwind.config.js` (CommonJS; Node loads this ESM package through
 * `require()`, which is why the package must never use top-level await):
 *
 *   const { tailwindThemeExtension } = require('@bholtav/ui-tokens');
 *   module.exports = { theme: { extend: tailwindThemeExtension } };
 */
import { toKebabCase } from './case.js';
import { palette, paletteScaleNames } from './palette.js';
import { fontSizes, radii, type FontSizeName, type RadiusName } from './scales.js';
import { darkTheme, lightTheme, themeColorKeys } from './themes.js';

/**
 * Pixels per rem that these tokens assume. Tailwind's default spacing, gap and leading scales are
 * in rem, and NativeWind v4 inlines rem as 14px on native unless told otherwise, which would make
 * `p-4` 14px while `spacing[4]` is 16px. Pass it in `apps/mobile/metro.config.js`:
 * `withNativeWind(config, { input, inlineRem: nativeWindInlineRem })`.
 */
export const nativeWindInlineRem = 16;

/** A Tailwind colour value: a single colour, or nested shades (`DEFAULT`, `dark`, `500`, …). */
export type TailwindColorValue = string | Readonly<Record<string, string>>;

/** Tailwind 3 `fontSize` entry: `[size, { lineHeight }]`. */
export type TailwindFontSize = [string, { lineHeight: string }];

/** Shape of `tailwindThemeExtension`, matching Tailwind 3's `theme.extend`. */
export interface TailwindThemeExtension {
  readonly colors: Readonly<Record<string, TailwindColorValue>>;
  readonly borderRadius: Readonly<Record<RadiusName, string>>;
  readonly fontSize: Readonly<Record<FontSizeName, TailwindFontSize>>;
}

function px(value: number): string {
  return `${String(value)}px`;
}

function buildColors(): Record<string, TailwindColorValue> {
  const colors: Record<string, Record<string, string> | string> = {
    white: palette.white,
    black: palette.black,
  };
  for (const name of paletteScaleNames) {
    colors[name] = { ...palette[name] };
  }
  // Semantic tokens become `{ DEFAULT, dark }` so `bg-surface dark:bg-surface-dark` works.
  // Where a semantic name equals a scale name (accent, success, …) both live in one object,
  // giving `bg-success`, `bg-success-dark` and `bg-success-500` side by side.
  for (const key of themeColorKeys) {
    const name = toKebabCase(key);
    const existing = colors[name];
    const base = typeof existing === 'object' ? existing : {};
    colors[name] = { ...base, DEFAULT: lightTheme[key], dark: darkTheme[key] };
  }
  return colors;
}

function buildBorderRadius(): Record<RadiusName, string> {
  return {
    none: px(radii.none),
    sm: px(radii.sm),
    md: px(radii.md),
    lg: px(radii.lg),
    xl: px(radii.xl),
    '2xl': px(radii['2xl']),
    full: px(radii.full),
  };
}

function fontSize(name: FontSizeName): TailwindFontSize {
  const { size, lineHeight } = fontSizes[name];
  return [px(size), { lineHeight: px(lineHeight) }];
}

function buildFontSize(): Record<FontSizeName, TailwindFontSize> {
  return {
    xs: fontSize('xs'),
    sm: fontSize('sm'),
    base: fontSize('base'),
    lg: fontSize('lg'),
    xl: fontSize('xl'),
    '2xl': fontSize('2xl'),
    '3xl': fontSize('3xl'),
    '4xl': fontSize('4xl'),
    '5xl': fontSize('5xl'),
  };
}

/**
 * Use as `theme.extend` in a Tailwind 3 config. Adds every palette scale, every semantic token
 * (kebab-case, with a `dark` shade for `dark:` variants), radii and the Devanagari-friendly type
 * scale. Spacing is intentionally omitted: Tailwind's default rem scale is the same 4px grid,
 * provided NativeWind is configured with `inlineRem: nativeWindInlineRem` (16px per rem).
 */
export const tailwindThemeExtension: TailwindThemeExtension = {
  colors: buildColors(),
  borderRadius: buildBorderRadius(),
  fontSize: buildFontSize(),
};
