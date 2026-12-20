/**
 * Semantic colour themes. Screens use these names ("primary", "textMuted") instead of raw
 * palette steps so light/dark mode and a future rebrand need no screen changes.
 *
 * PLACEHOLDER BRAND: values point at the placeholder palette in `palette.ts`. Every pairing a
 * UI relies on (text on background, onPrimary on primary, …) is checked against WCAG 2.2 AA
 * by the tests, so swapping the palette cannot silently break accessibility.
 */
import { palette } from './palette.js';

/** Every semantic colour key, in a stable order (used for CSS output and Tailwind config). */
export const themeColorKeys = [
  'background',
  'surface',
  'surfaceMuted',
  'border',
  'borderStrong',
  'text',
  'textMuted',
  'textInverse',
  'primary',
  'primaryPressed',
  'onPrimary',
  'accent',
  'accentText',
  'onAccent',
  'success',
  'onSuccess',
  'warning',
  'onWarning',
  'danger',
  'onDanger',
  'info',
  'onInfo',
  'focusRing',
  'overlay',
] as const;

/** Name of one semantic colour, e.g. `'textMuted'`. */
export type ThemeColorKey = (typeof themeColorKeys)[number];

/**
 * The semantic colours one theme must define. `overlay` is an `rgba()` scrim for modals and
 * sheets; every other value is a palette hex.
 *
 * `accent`, `warning`, `success`, `danger` and `info` are FILL colours (badges, buttons) paired
 * with their `on*` foreground; they are not guaranteed to be readable as text on `background`.
 * For saffron text such as prices and offers use `accentText`, which meets 4.5:1 on every surface.
 *
 * `focusRing` contrasts with `background`, `surface` and `surfaceMuted`, but not necessarily with
 * `primary` (in dark mode they are the same colour). Always draw the ring with a gap (offset) in
 * the surrounding surface colour, e.g. `ring-2 ring-focus-ring ring-offset-2 ring-offset-background`
 * on the web, never flush against a filled control.
 */
export type ThemeColors = Readonly<Record<ThemeColorKey, string>>;

/** Supported colour schemes. */
export type ThemeName = 'light' | 'dark';

const { neutral, brand, accent, success, warning, danger, info } = palette;

/** Light theme (default). */
export const lightTheme: ThemeColors = {
  background: neutral[50],
  surface: palette.white,
  surfaceMuted: neutral[100],
  border: neutral[200],
  borderStrong: neutral[500],
  text: neutral[900],
  textMuted: neutral[600],
  textInverse: palette.white,
  primary: brand[700],
  primaryPressed: brand[800],
  onPrimary: palette.white,
  // Saffron is too light for white text, so its foreground is near-black.
  accent: accent[500],
  accentText: accent[700],
  onAccent: neutral[950],
  success: success[700],
  onSuccess: palette.white,
  warning: warning[500],
  onWarning: neutral[950],
  danger: danger[600],
  onDanger: palette.white,
  info: info[600],
  onInfo: palette.white,
  focusRing: brand[600],
  overlay: 'rgba(2, 6, 23, 0.5)',
};

/**
 * Dark theme. Fills use lighter steps (400s) so they stay vivid on a dark background, which
 * means their foregrounds switch to near-black.
 */
export const darkTheme: ThemeColors = {
  background: neutral[950],
  surface: neutral[900],
  surfaceMuted: neutral[800],
  border: neutral[700],
  borderStrong: neutral[500],
  text: neutral[50],
  textMuted: neutral[400],
  textInverse: neutral[900],
  primary: brand[400],
  primaryPressed: brand[500],
  onPrimary: neutral[950],
  accent: accent[400],
  accentText: accent[400],
  onAccent: neutral[950],
  success: success[400],
  onSuccess: neutral[950],
  warning: warning[400],
  onWarning: neutral[950],
  danger: danger[400],
  onDanger: neutral[950],
  info: info[400],
  onInfo: neutral[950],
  focusRing: brand[400],
  overlay: 'rgba(0, 0, 0, 0.6)',
};

/** Both themes by name, e.g. to pick one from the OS colour scheme. */
export const themes = { light: lightTheme, dark: darkTheme } as const satisfies Readonly<
  Record<ThemeName, ThemeColors>
>;
