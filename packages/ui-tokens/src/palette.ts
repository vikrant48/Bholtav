/**
 * Raw colour scales.
 *
 * PLACEHOLDER BRAND: the Bholtav brand identity is not designed yet. These scales are
 * production-quality, accessible defaults (deep teal + saffron) chosen so the semantic
 * themes in `themes.ts` pass WCAG 2.2 AA. When the real brand lands, change the hexes here;
 * the contrast tests in `themes.test.ts` will flag any semantic pairing that stops passing.
 *
 * Screens should not use these directly: prefer the semantic theme tokens so dark mode and
 * future rebrands keep working.
 */

/** Tailwind-style steps every colour scale provides, lightest (50) to darkest (950). */
export const colorSteps = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;

/** One step of a colour scale, e.g. `700`. */
export type ColorStep = (typeof colorSteps)[number];

/**
 * Any `#…` string. TypeScript cannot cheaply express "exactly six hex digits", so the lowercase
 * `#rrggbb` format of every palette value is enforced at test time by `palette.test.ts`.
 */
export type HexColor = `#${string}`;

/** A full colour scale from 50 to 950. */
export type ColorScale = Readonly<Record<ColorStep, HexColor>>;

/**
 * Every raw colour of the design system. Scales follow Tailwind's naming so they map 1:1 onto
 * Tailwind classes (e.g. `bg-brand-700`).
 */
export const palette = {
  white: '#ffffff',
  black: '#000000',
  /** Primary brand colour (placeholder): deep teal. */
  brand: {
    50: '#f0fdfa',
    100: '#ccfbf1',
    200: '#99f6e4',
    300: '#5eead4',
    400: '#2dd4bf',
    500: '#14b8a6',
    600: '#0d9488',
    700: '#0f766e',
    800: '#115e59',
    900: '#134e4a',
    950: '#042f2e',
  },
  /** Accent (placeholder): saffron/orange for prices, offers and highlights. */
  accent: {
    50: '#fff7ed',
    100: '#ffedd5',
    200: '#fed7aa',
    300: '#fdba74',
    400: '#fb923c',
    500: '#f97316',
    600: '#ea580c',
    700: '#c2410c',
    800: '#9a3412',
    900: '#7c2d12',
    950: '#431407',
  },
  /** Slate-like gray for text, surfaces and borders. */
  neutral: {
    50: '#f8fafc',
    100: '#f1f5f9',
    200: '#e2e8f0',
    300: '#cbd5e1',
    400: '#94a3b8',
    500: '#64748b',
    600: '#475569',
    700: '#334155',
    800: '#1e293b',
    900: '#0f172a',
    950: '#020617',
  },
  /** Positive outcomes: deal accepted, payment received. */
  success: {
    50: '#f0fdf4',
    100: '#dcfce7',
    200: '#bbf7d0',
    300: '#86efac',
    400: '#4ade80',
    500: '#22c55e',
    600: '#16a34a',
    700: '#15803d',
    800: '#166534',
    900: '#14532d',
    950: '#052e16',
  },
  /** Cautions: offer expiring, unverified seller. */
  warning: {
    50: '#fffbeb',
    100: '#fef3c7',
    200: '#fde68a',
    300: '#fcd34d',
    400: '#fbbf24',
    500: '#f59e0b',
    600: '#d97706',
    700: '#b45309',
    800: '#92400e',
    900: '#78350f',
    950: '#451a03',
  },
  /** Errors and destructive actions. */
  danger: {
    50: '#fef2f2',
    100: '#fee2e2',
    200: '#fecaca',
    300: '#fca5a5',
    400: '#f87171',
    500: '#ef4444',
    600: '#dc2626',
    700: '#b91c1c',
    800: '#991b1b',
    900: '#7f1d1d',
    950: '#450a0a',
  },
  /** Neutral information and links. */
  info: {
    50: '#eff6ff',
    100: '#dbeafe',
    200: '#bfdbfe',
    300: '#93c5fd',
    400: '#60a5fa',
    500: '#3b82f6',
    600: '#2563eb',
    700: '#1d4ed8',
    800: '#1e40af',
    900: '#1e3a8a',
    950: '#172554',
  },
} as const satisfies Readonly<Record<string, HexColor | ColorScale>>;

/** Name of any top-level palette entry, including the single colours `white` and `black`. */
export type PaletteColor = keyof typeof palette;

/** Name of a palette entry that is a full 50–950 scale (everything except `white`/`black`). */
export type PaletteScaleName = Exclude<PaletteColor, 'white' | 'black'>;

/** Names of all full scales, in display order. Useful for iterating (docs, Tailwind config). */
export const paletteScaleNames = [
  'brand',
  'accent',
  'neutral',
  'success',
  'warning',
  'danger',
  'info',
] as const satisfies readonly PaletteScaleName[];
