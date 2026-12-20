import { describe, expect, it } from 'vitest';

import { colorSteps, palette, paletteScaleNames } from './palette.js';

const HEX = /^#[0-9a-f]{6}$/;

describe('palette', () => {
  it('has white and black', () => {
    expect(palette.white).toBe('#ffffff');
    expect(palette.black).toBe('#000000');
  });

  it('lists every scale in paletteScaleNames', () => {
    const scaleKeys = Object.keys(palette).filter((key) => key !== 'white' && key !== 'black');
    expect([...paletteScaleNames].sort()).toEqual(scaleKeys.sort());
  });

  describe.each(paletteScaleNames)('%s scale', (name) => {
    const scale = palette[name];

    it('has exactly the steps 50–950', () => {
      expect(Object.keys(scale).map(Number)).toEqual([...colorSteps]);
    });

    it('uses lowercase #rrggbb hex values', () => {
      for (const step of colorSteps) {
        expect(scale[step], `${name}.${String(step)}`).toMatch(HEX);
      }
    });
  });

  it('keeps the brand anchor colour', () => {
    expect(palette.brand[700]).toBe('#0f766e');
  });
});
