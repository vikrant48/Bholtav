import { describe, expect, it } from 'vitest';
import {
  aspectRatio,
  cropOutputSize,
  cropPercent,
  fitAspect,
  isFullCrop,
  minCropSide,
  moveCrop,
  nudgeCrop,
  resizeCrop,
  rotateClockwise,
  rotatedSize,
} from './crop';

const bounds = { width: 1000, height: 800 };

describe('crop geometry', () => {
  it('knows the presets and quarter turns', () => {
    expect(aspectRatio('free')).toBeNull();
    expect(aspectRatio('square')).toBe(1);
    expect(aspectRatio('4:3')).toBeCloseTo(4 / 3);
    expect(rotateClockwise(0)).toBe(90);
    expect(rotateClockwise(270)).toBe(0);
    expect(rotatedSize({ width: 4000, height: 3000 }, 90)).toEqual({ width: 3000, height: 4000 });
    expect(rotatedSize({ width: 4000, height: 3000 }, 180)).toEqual({ width: 4000, height: 3000 });
  });

  it('fits the largest box of an aspect, centred and inside the image', () => {
    expect(fitAspect(null, bounds)).toEqual({ x: 0, y: 0, width: 1000, height: 800 });
    expect(fitAspect(1, bounds)).toEqual({ x: 100, y: 0, width: 800, height: 800 });
    const fourThree = fitAspect(4 / 3, bounds);
    expect(fourThree.width / fourThree.height).toBeCloseTo(4 / 3);
    expect(fourThree.width).toBeLessThanOrEqual(1000);
    // A centre near the edge is pushed back inside.
    expect(fitAspect(1, bounds, { x: 990, y: 400 })).toEqual({
      x: 200,
      y: 0,
      width: 800,
      height: 800,
    });
  });

  it('moves the box but never out of the image', () => {
    const rect = { x: 100, y: 100, width: 200, height: 200 };
    expect(moveCrop(rect, 50, -20, bounds)).toEqual({ x: 150, y: 80, width: 200, height: 200 });
    expect(moveCrop(rect, -500, 5000, bounds)).toEqual({ x: 0, y: 600, width: 200, height: 200 });
  });

  it('resizes from a corner, keeping the opposite corner and the image edges', () => {
    const rect = { x: 100, y: 100, width: 200, height: 200 };
    expect(resizeCrop(rect, 'se', 100, 50, bounds, null)).toEqual({
      x: 100,
      y: 100,
      width: 300,
      height: 250,
    });
    expect(resizeCrop(rect, 'nw', -50, -50, bounds, null)).toEqual({
      x: 50,
      y: 50,
      width: 250,
      height: 250,
    });
    // Cannot grow past the image.
    expect(resizeCrop(rect, 'se', 5000, 5000, bounds, null)).toEqual({
      x: 100,
      y: 100,
      width: 900,
      height: 700,
    });
    // Cannot shrink below the minimum side.
    const tiny = resizeCrop(rect, 'ne', -5000, 5000, bounds, null);
    expect(tiny.width).toBe(minCropSide(bounds));
    expect(tiny.height).toBe(minCropSide(bounds));
    expect(tiny.x).toBe(100);
    expect(tiny.y + tiny.height).toBe(300);
  });

  it('keeps the aspect while resizing', () => {
    const rect = { x: 0, y: 0, width: 400, height: 300 };
    const grown = resizeCrop(rect, 'se', 200, 0, bounds, 4 / 3);
    expect(grown.width).toBe(600);
    expect(grown.height).toBeCloseTo(450);
    const capped = resizeCrop(rect, 'se', 5000, 5000, bounds, 4 / 3);
    expect(capped.width / capped.height).toBeCloseTo(4 / 3);
    expect(capped.height).toBeLessThanOrEqual(800);
    expect(capped.width).toBeLessThanOrEqual(1000);
  });

  it('moves with arrow keys and resizes with Shift + arrow keys', () => {
    const rect = { x: 100, y: 100, width: 200, height: 200 };
    const step = 16; // 2% of 800
    expect(nudgeCrop(rect, 'ArrowRight', false, bounds, null)).toEqual({
      ...rect,
      x: 100 + step,
    });
    expect(nudgeCrop(rect, 'ArrowUp', false, bounds, null)).toEqual({ ...rect, y: 100 - step });
    expect(nudgeCrop(rect, 'ArrowRight', true, bounds, null)).toEqual({
      ...rect,
      width: 200 + step,
    });
    const square = nudgeCrop(rect, 'ArrowLeft', true, bounds, 1);
    expect(square?.width).toBe(200 - step);
    expect(square?.height).toBe(200 - step);
    expect(nudgeCrop(rect, 'Enter', false, bounds, null)).toBeNull();
  });

  it('tells a full crop apart and converts to percent and output size', () => {
    expect(isFullCrop({ x: 0, y: 0, width: 1000, height: 800 }, bounds)).toBe(true);
    expect(isFullCrop({ x: 0, y: 0, width: 990, height: 800 }, bounds)).toBe(false);
    expect(cropPercent({ x: 100, y: 200, width: 500, height: 400 }, bounds)).toEqual({
      left: 10,
      top: 25,
      width: 50,
      height: 50,
    });
    expect(cropOutputSize({ x: 0, y: 0, width: 4000, height: 3000 })).toEqual({
      width: 2048,
      height: 1536,
    });
    expect(cropOutputSize({ x: 0, y: 0, width: 800, height: 600 })).toEqual({
      width: 800,
      height: 600,
    });
  });
});
