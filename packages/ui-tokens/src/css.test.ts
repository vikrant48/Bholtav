import { describe, expect, it } from 'vitest';

import { createThemeCss, cssVar, toCssVariables } from './css.js';
import { fontFamilies, radii } from './scales.js';
import { darkTheme, lightTheme, themeColorKeys } from './themes.js';

/** Returns the text between `start` and the matching closing brace of that block. */
function block(css: string, start: string): string {
  const from = css.indexOf(start);
  expect(from, `missing block ${start}`).toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let i = css.indexOf('{', from); i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(from, i + 1);
    }
  }
  throw new Error(`unterminated block ${start}`);
}

describe('toCssVariables', () => {
  it('maps camelCase keys to kebab-case --color-* variables', () => {
    const vars = toCssVariables(lightTheme);
    expect(vars['--color-surface-muted']).toBe(lightTheme.surfaceMuted);
    expect(vars['--color-on-primary']).toBe(lightTheme.onPrimary);
    expect(vars['--color-primary-pressed']).toBe(lightTheme.primaryPressed);
    expect(vars['--color-focus-ring']).toBe(lightTheme.focusRing);
    expect(vars['--color-background']).toBe(lightTheme.background);
    expect(Object.keys(vars)).toHaveLength(themeColorKeys.length);
    for (const name of Object.keys(vars)) {
      expect(name).toMatch(/^--color-[a-z]+(?:-[a-z]+)*$/);
    }
  });
});

describe('cssVar', () => {
  it('references the kebab-case variable', () => {
    expect(cssVar('textMuted')).toBe('var(--color-text-muted)');
    expect(cssVar('primary')).toBe('var(--color-primary)');
  });
});

describe('createThemeCss', () => {
  const css = createThemeCss();
  const root = block(css, ':root {');
  const media = block(css, '@media (prefers-color-scheme: dark) {');
  const forced = block(css, '[data-theme="dark"] {');

  it('is deterministic', () => {
    expect(createThemeCss()).toBe(css);
  });

  it('puts light colours, fonts and radii on :root', () => {
    expect(root).toContain('color-scheme: light;');
    for (const [name, value] of Object.entries(toCssVariables(lightTheme))) {
      expect(root).toContain(`${name}: ${value};`);
    }
    expect(root).toContain(`--font-sans: ${fontFamilies.web.sans};`);
    expect(root).toContain(`--font-mono: ${fontFamilies.web.mono};`);
    for (const [name, px] of Object.entries(radii)) {
      expect(root).toContain(`--radius-${name}: ${String(px)}px;`);
    }
  });

  it('follows the OS dark preference unless light is forced', () => {
    expect(media).toContain(':root:not([data-theme="light"]) {');
    expect(media).toContain('color-scheme: dark;');
    for (const [name, value] of Object.entries(toCssVariables(darkTheme))) {
      expect(media).toContain(`${name}: ${value};`);
    }
  });

  it('forces dark with data-theme="dark"', () => {
    expect(forced).toContain('color-scheme: dark;');
    for (const [name, value] of Object.entries(toCssVariables(darkTheme))) {
      expect(forced).toContain(`${name}: ${value};`);
    }
  });

  it('has only values that are safe inside a <style> tag', () => {
    const values = [
      ...Object.values(toCssVariables(lightTheme)),
      ...Object.values(toCssVariables(darkTheme)),
      fontFamilies.web.sans,
      fontFamilies.web.mono,
    ];
    for (const value of values) {
      expect(value).not.toMatch(/[<};]/);
    }
    expect(css).not.toContain('<');
  });
});
