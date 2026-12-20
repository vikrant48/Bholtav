import { describe, expect, it } from 'vitest';

import * as tokens from './index.js';

describe('public API', () => {
  it('exports every token group and helper', () => {
    expect(Object.keys(tokens).sort()).toEqual(
      [
        'bodyFontSizeNames',
        'breakpoints',
        'colorSteps',
        'contrastRatio',
        'createThemeCss',
        'cssVar',
        'darkTheme',
        'fontFamilies',
        'fontSizes',
        'fontWeights',
        'hexToRgb',
        'lightTheme',
        'nativeWindInlineRem',
        'palette',
        'paletteScaleNames',
        'radii',
        'relativeLuminance',
        'spacing',
        'tailwindThemeExtension',
        'themeColorKeys',
        'themes',
        'toCssVariables',
      ].sort(),
    );
  });
});
