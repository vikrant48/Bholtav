/*
 * Geometry of the crop editor. The crop box lives in display coordinates (the photo as drawn on
 * screen); `toImageCrop` turns it into pixels of the photo file for expo-image-manipulator.
 */

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Rect extends Size {
  readonly x: number;
  readonly y: number;
}

export const CROP_ASPECTS = ['free', 'square', 'four_three'] as const;
export type CropAspect = (typeof CROP_ASPECTS)[number];

/** Width / height of each preset; null = any shape. */
export const CROP_ASPECT_RATIO: Readonly<Record<CropAspect, number | null>> = {
  free: null,
  square: 1,
  four_three: 4 / 3,
};

export type CropCorner = 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight';

/** Smallest crop box side on screen (keeps the handles usable). */
export const MIN_CROP_SIDE = 48;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** The size of `image` scaled to fit inside `box`, keeping its shape. */
export function fitSize(image: Size, box: Size): Size {
  if (image.width <= 0 || image.height <= 0 || box.width <= 0 || box.height <= 0) {
    return { width: 0, height: 0 };
  }
  const scale = Math.min(box.width / image.width, box.height / image.height);
  return { width: image.width * scale, height: image.height * scale };
}

/** The biggest box of the aspect, centred in `bounds` (the whole area for `free`). */
export function initialCrop(bounds: Size, aspect: CropAspect): Rect {
  const ratio = CROP_ASPECT_RATIO[aspect];
  if (ratio === null) return { x: 0, y: 0, width: bounds.width, height: bounds.height };
  let width = bounds.width;
  let height = width / ratio;
  if (height > bounds.height) {
    height = bounds.height;
    width = height * ratio;
  }
  return { x: (bounds.width - width) / 2, y: (bounds.height - height) / 2, width, height };
}

/** Moves the box by (dx, dy), keeping it inside `bounds`. */
export function moveCrop(rect: Rect, dx: number, dy: number, bounds: Size): Rect {
  return {
    ...rect,
    x: clamp(rect.x + dx, 0, Math.max(0, bounds.width - rect.width)),
    y: clamp(rect.y + dy, 0, Math.max(0, bounds.height - rect.height)),
  };
}

/**
 * Drags one corner by (dx, dy) while the opposite corner stays put. The box stays inside
 * `bounds`, at least `minSide` wide and high (when there is room), and keeps the aspect's shape.
 */
export function resizeCrop(
  rect: Rect,
  corner: CropCorner,
  dx: number,
  dy: number,
  bounds: Size,
  aspect: CropAspect,
  minSide: number = MIN_CROP_SIDE,
): Rect {
  const right = corner === 'topRight' || corner === 'bottomRight';
  const bottom = corner === 'bottomLeft' || corner === 'bottomRight';
  const anchorX = right ? rect.x : rect.x + rect.width;
  const anchorY = bottom ? rect.y : rect.y + rect.height;
  const maxWidth = right ? bounds.width - anchorX : anchorX;
  const maxHeight = bottom ? bounds.height - anchorY : anchorY;
  const minWidth = Math.min(minSide, maxWidth);
  const minHeight = Math.min(minSide, maxHeight);

  let width = clamp(rect.width + (right ? dx : -dx), minWidth, maxWidth);
  let height = clamp(rect.height + (bottom ? dy : -dy), minHeight, maxHeight);

  const ratio = CROP_ASPECT_RATIO[aspect];
  if (ratio !== null) {
    // The width leads; the height follows and is limited by the room there is.
    height = width / ratio;
    if (height > maxHeight) {
      height = maxHeight;
      width = height * ratio;
    }
    if (height < minHeight) {
      height = Math.min(minHeight, maxWidth / ratio);
      width = height * ratio;
    }
  }

  return {
    x: right ? anchorX : anchorX - width,
    y: bottom ? anchorY : anchorY - height,
    width,
    height,
  };
}

/**
 * Grows (factor > 1) or shrinks (factor < 1) the box around its centre, keeping its shape and
 * keeping it inside `bounds` (for the screen reader's increment / decrement actions).
 */
export function scaleCrop(
  rect: Rect,
  factor: number,
  bounds: Size,
  minSide: number = MIN_CROP_SIDE,
): Rect {
  const ratio = rect.width / rect.height;
  let width = rect.width * factor;
  let height = rect.height * factor;
  const fit = Math.min(1, bounds.width / width, bounds.height / height);
  width *= fit;
  height *= fit;
  const smallest = Math.min(width, height);
  if (smallest < minSide) {
    const grow = minSide / smallest;
    width = Math.min(width * grow, bounds.width);
    height = Math.min(width / ratio, bounds.height);
    width = height * ratio;
  }
  const centreX = rect.x + rect.width / 2;
  const centreY = rect.y + rect.height / 2;
  return moveCrop({ x: centreX - width / 2, y: centreY - height / 2, width, height }, 0, 0, bounds);
}

/** A crop in pixels of the photo file. */
export interface ImageCrop {
  readonly originX: number;
  readonly originY: number;
  readonly width: number;
  readonly height: number;
}

/** Turns the on-screen box (over a photo drawn at `display` size) into whole photo pixels. */
export function toImageCrop(rect: Rect, display: Size, image: Size): ImageCrop {
  const scale = display.width > 0 ? image.width / display.width : 1;
  const originX = clamp(Math.round(rect.x * scale), 0, image.width - 1);
  const originY = clamp(Math.round(rect.y * scale), 0, image.height - 1);
  return {
    originX,
    originY,
    width: clamp(Math.round(rect.width * scale), 1, image.width - originX),
    height: clamp(Math.round(rect.height * scale), 1, image.height - originY),
  };
}

/** Whether the box covers the whole photo (then cropping would change nothing). */
export function isWholeImage(rect: Rect, display: Size): boolean {
  const tolerance = 1;
  return (
    rect.x <= tolerance &&
    rect.y <= tolerance &&
    rect.width >= display.width - tolerance &&
    rect.height >= display.height - tolerance
  );
}
