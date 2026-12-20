import { describe, expect, it } from '@jest/globals';
import {
  fitSize,
  initialCrop,
  isWholeImage,
  MIN_CROP_SIDE,
  moveCrop,
  resizeCrop,
  scaleCrop,
  toImageCrop,
} from './crop-geometry';

const bounds = { width: 300, height: 200 };

describe('fitSize', () => {
  it('scales the image to fit the box, keeping its shape', () => {
    expect(fitSize({ width: 4000, height: 3000 }, { width: 400, height: 600 })).toEqual({
      width: 400,
      height: 300,
    });
    expect(fitSize({ width: 1000, height: 2000 }, { width: 400, height: 400 })).toEqual({
      width: 200,
      height: 400,
    });
  });

  it('is empty while the box or the image has no size', () => {
    expect(fitSize({ width: 100, height: 100 }, { width: 0, height: 0 })).toEqual({
      width: 0,
      height: 0,
    });
  });
});

describe('initialCrop', () => {
  it('covers everything for "free"', () => {
    expect(initialCrop(bounds, 'free')).toEqual({ x: 0, y: 0, width: 300, height: 200 });
  });

  it('is the biggest centred square for 1:1', () => {
    expect(initialCrop(bounds, 'square')).toEqual({ x: 50, y: 0, width: 200, height: 200 });
  });

  it('is the biggest centred 4:3 box', () => {
    const crop = initialCrop(bounds, 'four_three');
    expect(crop.height).toBe(200);
    expect(crop.width).toBeCloseTo(266.67, 1);
    expect(crop.x).toBeCloseTo(16.67, 1);
  });
});

describe('moveCrop', () => {
  it('moves the box and keeps it inside', () => {
    const box = { x: 50, y: 50, width: 100, height: 100 };
    expect(moveCrop(box, 20, -10, bounds)).toEqual({ x: 70, y: 40, width: 100, height: 100 });
    expect(moveCrop(box, 1000, 1000, bounds)).toEqual({ x: 200, y: 100, width: 100, height: 100 });
    expect(moveCrop(box, -1000, -1000, bounds)).toEqual({ x: 0, y: 0, width: 100, height: 100 });
  });
});

describe('resizeCrop', () => {
  const box = { x: 50, y: 50, width: 100, height: 100 };

  it('drags the bottom-right corner, the top-left stays', () => {
    expect(resizeCrop(box, 'bottomRight', 30, 20, bounds, 'free')).toEqual({
      x: 50,
      y: 50,
      width: 130,
      height: 120,
    });
  });

  it('drags the top-left corner, the bottom-right stays', () => {
    expect(resizeCrop(box, 'topLeft', -20, -10, bounds, 'free')).toEqual({
      x: 30,
      y: 40,
      width: 120,
      height: 110,
    });
  });

  it('stops at the edges of the photo', () => {
    expect(resizeCrop(box, 'bottomRight', 1000, 1000, bounds, 'free')).toEqual({
      x: 50,
      y: 50,
      width: 250,
      height: 150,
    });
  });

  it('never gets smaller than the minimum side', () => {
    const crop = resizeCrop(box, 'bottomRight', -1000, -1000, bounds, 'free');
    expect(crop.width).toBe(MIN_CROP_SIDE);
    expect(crop.height).toBe(MIN_CROP_SIDE);
  });

  it('keeps the square shape and the room there is', () => {
    const crop = resizeCrop(box, 'bottomRight', 200, 0, bounds, 'square');
    expect(crop.width).toBe(crop.height);
    expect(crop.y + crop.height).toBeLessThanOrEqual(bounds.height);
    expect(crop).toEqual({ x: 50, y: 50, width: 150, height: 150 });
  });

  it('keeps 4:3 while dragging the top-right corner', () => {
    const crop = resizeCrop(
      { x: 0, y: 50, width: 120, height: 90 },
      'topRight',
      40,
      0,
      bounds,
      'four_three',
    );
    expect(crop.width / crop.height).toBeCloseTo(4 / 3, 5);
    expect(crop.x).toBe(0);
    expect(crop.y + crop.height).toBeCloseTo(140, 5);
  });
});

describe('scaleCrop', () => {
  it('grows around the centre and stays inside', () => {
    const crop = scaleCrop({ x: 100, y: 50, width: 100, height: 100 }, 1.5, bounds);
    expect(crop).toEqual({ x: 75, y: 25, width: 150, height: 150 });
    const capped = scaleCrop({ x: 100, y: 50, width: 100, height: 100 }, 10, bounds);
    expect(capped.width).toBe(200);
    expect(capped.height).toBe(200);
    expect(capped.y).toBe(0);
  });

  it('does not shrink below the minimum side', () => {
    const crop = scaleCrop({ x: 100, y: 50, width: 60, height: 60 }, 0.1, bounds);
    expect(crop.width).toBe(MIN_CROP_SIDE);
    expect(crop.height).toBe(MIN_CROP_SIDE);
  });
});

describe('toImageCrop', () => {
  it('turns screen points into whole photo pixels', () => {
    expect(
      toImageCrop(
        { x: 30, y: 20, width: 150, height: 100 },
        { width: 300, height: 200 },
        { width: 3000, height: 2000 },
      ),
    ).toEqual({ originX: 300, originY: 200, width: 1500, height: 1000 });
  });

  it('never reaches past the photo', () => {
    const crop = toImageCrop(
      { x: 299.9, y: 0, width: 10, height: 200 },
      { width: 300, height: 200 },
      { width: 3000, height: 2000 },
    );
    expect(crop.originX + crop.width).toBeLessThanOrEqual(3000);
    expect(crop.height).toBe(2000);
  });
});

describe('isWholeImage', () => {
  it('tells whether cropping would change nothing', () => {
    expect(isWholeImage({ x: 0, y: 0, width: 300, height: 200 }, bounds)).toBe(true);
    expect(isWholeImage({ x: 10, y: 0, width: 290, height: 200 }, bounds)).toBe(false);
  });
});
