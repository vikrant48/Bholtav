/**
 * Non-colour scales: spacing, radii, typography and breakpoints.
 *
 * Numbers are pixels so React Native can use them directly; `css.ts` and `tailwind.ts` convert
 * them to `px` strings for the web.
 */

/**
 * Spacing on a 4px grid, keyed like Tailwind's default scale. Values are pixel numbers for React
 * Native styles.
 *
 * Tailwind's default spacing is in rem (`p-4` = `1rem`), so `p-4` equals `spacing[4]` (16px) only
 * when 1rem = 16px. Browsers default to 16px, but NativeWind v4 defaults to 14px on native: the
 * mobile Metro config must pass `inlineRem: nativeWindInlineRem` to `withNativeWind`.
 */
export const spacing = {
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
} as const;

/** A spacing key, e.g. `4` or `'px'`. */
export type SpacingKey = keyof typeof spacing;

/** Corner radii in px. `full` makes pills and circles. */
export const radii = {
  none: 0,
  sm: 4,
  md: 8,
  lg: 12,
  xl: 16,
  '2xl': 24,
  full: 9999,
} as const;

/** A radius name, e.g. `'md'`. */
export type RadiusName = keyof typeof radii;

/** A font size with its line height, both in px. */
export interface FontSize {
  readonly size: number;
  readonly lineHeight: number;
}

/**
 * Type scale. Line heights are deliberately generous because Devanagari (Hindi) has tall
 * matras above and below the headline: body sizes use at least 1.5× and headings at least
 * 1.25× (enforced by tests). Pixel line heights (not ratios) keep React Native and web identical.
 */
export const fontSizes = {
  xs: { size: 12, lineHeight: 18 },
  sm: { size: 14, lineHeight: 21 },
  base: { size: 16, lineHeight: 24 },
  lg: { size: 18, lineHeight: 28 },
  xl: { size: 20, lineHeight: 30 },
  '2xl': { size: 24, lineHeight: 32 },
  '3xl': { size: 30, lineHeight: 38 },
  '4xl': { size: 36, lineHeight: 46 },
  '5xl': { size: 48, lineHeight: 60 },
} as const satisfies Readonly<Record<string, FontSize>>;

/** A font size name, e.g. `'base'`. */
export type FontSizeName = keyof typeof fontSizes;

/** Sizes intended for running text; they need the taller (≥1.5×) line height. */
export const bodyFontSizeNames = [
  'xs',
  'sm',
  'base',
  'lg',
  'xl',
] as const satisfies readonly FontSizeName[];

/** Font weights as strings, because React Native only accepts string weights. */
export const fontWeights = {
  regular: '400',
  medium: '500',
  semibold: '600',
  bold: '700',
} as const;

/** A font weight name, e.g. `'semibold'`. */
export type FontWeightName = keyof typeof fontWeights;

/**
 * Font stacks for the web. No custom font is bundled yet (the brand font is TBD), so `sans` uses
 * the OS UI font with Devanagari-capable fallbacks for Hindi.
 *
 * React Native has no entry on purpose: leave `fontFamily` unset there and the platform system
 * font (San Francisco on iOS, Roboto on Android) is used, and both render Devanagari through
 * system font fallback. (`'System'` is iOS-only, so it must not be used as a shared value.)
 */
export const fontFamilies = {
  web: {
    sans: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', 'Noto Sans Devanagari', 'Nirmala UI', sans-serif",
    mono: "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', 'Noto Sans Mono', monospace",
  },
} as const;

/** Minimum viewport widths (px) for responsive web layouts; same values as Tailwind's defaults. */
export const breakpoints = {
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
} as const;

/** A breakpoint name, e.g. `'md'`. */
export type BreakpointName = keyof typeof breakpoints;
