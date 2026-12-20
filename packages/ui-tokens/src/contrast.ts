/**
 * WCAG 2.x colour-contrast maths. Used by the token tests to enforce AA, and exported so tools
 * (e.g. a future admin colour picker) can validate colours the same way.
 */

/** An sRGB colour with 0–255 channels. */
export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

const HEX_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/**
 * Parses `#rgb` or `#rrggbb` (case-insensitive). Throws on anything else (names, rgba(), alpha
 * hex) so a typo in a token fails loudly instead of producing a wrong contrast ratio.
 */
export function hexToRgb(hex: string): RgbColor {
  if (!HEX_PATTERN.test(hex)) {
    throw new Error(`Invalid hex colour "${hex}": expected "#rgb" or "#rrggbb".`);
  }
  const digits = hex.slice(1);
  const full =
    digits.length === 3
      ? digits
          .split('')
          .map((d) => d + d)
          .join('')
      : digits;
  return {
    r: Number.parseInt(full.slice(0, 2), 16),
    g: Number.parseInt(full.slice(2, 4), 16),
    b: Number.parseInt(full.slice(4, 6), 16),
  };
}

function linearise(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance: 0 for black, 1 for white. */
export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  return 0.2126 * linearise(r) + 0.7152 * linearise(g) + 0.0722 * linearise(b);
}

/**
 * WCAG contrast ratio between two colours, from 1 (identical) to 21 (black on white). Order of
 * the arguments does not matter. AA needs 4.5 for body text and 3 for large text / UI parts.
 */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}
