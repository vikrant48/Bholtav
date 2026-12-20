import { describe, expect, it } from 'vitest';

import { contrastRatio, hexToRgb, relativeLuminance } from './contrast.js';

describe('hexToRgb', () => {
  it('parses #rrggbb and #rgb, case-insensitively', () => {
    expect(hexToRgb('#0f766e')).toEqual({ r: 15, g: 118, b: 110 });
    expect(hexToRgb('#FFF')).toEqual({ r: 255, g: 255, b: 255 });
    expect(hexToRgb('#a0c')).toEqual({ r: 170, g: 0, b: 204 });
  });

  it.each(['', 'fff', '#ff', '#ffff', '#fffffff', '#ggg', 'red', 'rgba(0,0,0,0.5)', '#ffffff80'])(
    'rejects %j',
    (value) => {
      expect(() => hexToRgb(value)).toThrow(/Invalid hex colour/);
    },
  );
});

describe('relativeLuminance', () => {
  it('is 0 for black and 1 for white', () => {
    expect(relativeLuminance('#000000')).toBe(0);
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 10);
  });

  it('uses the linear segment below the 0.04045 threshold', () => {
    // 10/255 ≈ 0.0392 is below the threshold, so it is divided by 12.92.
    expect(relativeLuminance('#0a0a0a')).toBeCloseTo(10 / 255 / 12.92, 10);
  });
});

describe('contrastRatio', () => {
  it('is 21 for black on white, in either order', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 10);
    expect(contrastRatio('#ffffff', '#000')).toBeCloseTo(21, 10);
  });

  it('is 1 for the same colour', () => {
    expect(contrastRatio('#0f766e', '#0f766e')).toBe(1);
  });

  it('matches the well-known #777777 on white value (just under AA)', () => {
    const ratio = contrastRatio('#777777', '#ffffff');
    expect(ratio).toBeCloseTo(4.48, 2);
    expect(ratio).toBeLessThan(4.5);
  });
});
