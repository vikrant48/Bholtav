/**
 * CSS custom properties for the web and admin apps (Next.js).
 *
 * Render `createThemeCss()` once in a `<style>` tag in the root layout, then style with
 * `var(--color-…)` (or the `cssVar()` helper). The OS colour scheme is followed by default and
 * `<html data-theme="light|dark">` forces a theme for a future in-app toggle.
 */
import { toKebabCase } from './case.js';
import { radii, fontFamilies } from './scales.js';
import {
  darkTheme,
  lightTheme,
  themeColorKeys,
  type ThemeColorKey,
  type ThemeColors,
} from './themes.js';

/** Name of the CSS variable that holds a semantic colour, e.g. `--color-surface-muted`. */
function colorVariableName(key: ThemeColorKey): string {
  return `--color-${toKebabCase(key)}`;
}

/**
 * Maps every semantic colour to its CSS variable, e.g.
 * `{ '--color-surface-muted': '#f1f5f9', … }`. Useful for inline `style` on a themed subtree.
 */
export function toCssVariables(theme: ThemeColors): Record<string, string> {
  const variables: Record<string, string> = {};
  for (const key of themeColorKeys) {
    variables[colorVariableName(key)] = theme[key];
  }
  return variables;
}

/**
 * `var(--color-…)` reference for a semantic colour, for inline styles where a class won't do.
 * Resolves to the active theme at runtime.
 */
export function cssVar(key: ThemeColorKey): string {
  return `var(${colorVariableName(key)})`;
}

// Defence in depth: the CSS is injected into a <style> tag, so no value may be able to close a
// declaration, rule or the tag itself. Values are trusted constants, so this only trips on a
// bad edit to the tokens.
const UNSAFE_CSS_VALUE = /[<>{};]/;

function declarations(variables: Readonly<Record<string, string>>, indent: string): string[] {
  return Object.entries(variables).map(([name, value]) => {
    if (UNSAFE_CSS_VALUE.test(value)) {
      throw new Error(`Unsafe CSS value for ${name}: ${JSON.stringify(value)}`);
    }
    return `${indent}${name}: ${value};`;
  });
}

function nonColorVariables(): Record<string, string> {
  const variables: Record<string, string> = {
    '--font-sans': fontFamilies.web.sans,
    '--font-mono': fontFamilies.web.mono,
  };
  for (const [name, px] of Object.entries(radii)) {
    variables[`--radius-${name}`] = `${String(px)}px`;
  }
  return variables;
}

/**
 * Complete, deterministic theme stylesheet:
 * - `:root` holds the light colours plus fonts and radii;
 * - `prefers-color-scheme: dark` switches to dark unless `data-theme="light"` is set;
 * - `[data-theme="dark"]` forces dark regardless of the OS setting.
 */
export function createThemeCss(): string {
  const light = declarations(toCssVariables(lightTheme), '  ');
  const shared = declarations(nonColorVariables(), '  ');
  const darkInMedia = declarations(toCssVariables(darkTheme), '    ');
  const darkForced = declarations(toCssVariables(darkTheme), '  ');

  return [
    ':root {',
    '  color-scheme: light;',
    ...light,
    ...shared,
    '}',
    '@media (prefers-color-scheme: dark) {',
    '  :root:not([data-theme="light"]) {',
    '    color-scheme: dark;',
    ...darkInMedia,
    '  }',
    '}',
    '[data-theme="dark"] {',
    '  color-scheme: dark;',
    ...darkForced,
    '}',
    '',
  ].join('\n');
}
