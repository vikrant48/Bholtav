/*
 * Photo cropping for the sell wizard (web): pure geometry plus drawing the result on a canvas.
 * Coordinates are pixels of the ROTATED image (what the seller sees).
 */

export type Rotation = 0 | 90 | 180 | 270;

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface CropRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Aspect presets of the crop dialog. */
export const CROP_ASPECTS = ['free', 'square', '4:3'] as const;
export type CropAspect = (typeof CROP_ASPECTS)[number];

/** Corner handles that resize the crop box. */
export type CropHandle = 'nw' | 'ne' | 'sw' | 'se';

/** Longest side of a cropped photo (the server makes its own sizes up to this). */
export const MAX_CROP_OUTPUT_SIDE = 2048;
/** JPEG quality of a cropped photo. */
export const CROP_JPEG_QUALITY = 0.9;

/** Width / height of a preset, or null for free cropping. */
export function aspectRatio(aspect: CropAspect): number | null {
  switch (aspect) {
    case 'free':
      return null;
    case 'square':
      return 1;
    case '4:3':
      return 4 / 3;
  }
}

/** A quarter turn clockwise. */
export function rotateClockwise(rotation: Rotation): Rotation {
  return ((rotation + 90) % 360) as Rotation;
}

/** Size of the image after rotation. */
export function rotatedSize(size: Size, rotation: Rotation): Size {
  return rotation === 90 || rotation === 270
    ? { width: size.height, height: size.width }
    : { width: size.width, height: size.height };
}

/** Smallest side of the crop box: 10% of the image's shorter side (at least 1 px). */
export function minCropSide(bounds: Size): number {
  return Math.max(1, Math.min(bounds.width, bounds.height) * 0.1);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/**
 * The largest box of the given aspect inside the image, centred on `center` (as far as the image
 * allows); the whole image for free cropping.
 */
export function fitAspect(
  ratio: number | null,
  bounds: Size,
  center: { x: number; y: number } = { x: bounds.width / 2, y: bounds.height / 2 },
): CropRect {
  if (ratio === null) return { x: 0, y: 0, width: bounds.width, height: bounds.height };
  const width = Math.min(bounds.width, bounds.height * ratio);
  const height = width / ratio;
  return {
    x: clamp(center.x - width / 2, 0, bounds.width - width),
    y: clamp(center.y - height / 2, 0, bounds.height - height),
    width,
    height,
  };
}

/** Moves the box, keeping it inside the image. */
export function moveCrop(rect: CropRect, dx: number, dy: number, bounds: Size): CropRect {
  return {
    ...rect,
    x: clamp(rect.x + dx, 0, bounds.width - rect.width),
    y: clamp(rect.y + dy, 0, bounds.height - rect.height),
  };
}

/**
 * Resizes the box by dragging a corner (the opposite corner stays put), keeping the aspect when
 * one is set, the minimum size and the image's edges.
 */
export function resizeCrop(
  rect: CropRect,
  handle: CropHandle,
  dx: number,
  dy: number,
  bounds: Size,
  ratio: number | null,
): CropRect {
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  const growsRight = handle === 'ne' || handle === 'se';
  const growsDown = handle === 'sw' || handle === 'se';
  // The fixed corner and the room from it to the image's edges.
  const anchorX = growsRight ? rect.x : right;
  const anchorY = growsDown ? rect.y : bottom;
  const roomX = growsRight ? bounds.width - anchorX : anchorX;
  const roomY = growsDown ? bounds.height - anchorY : anchorY;
  const wantedWidth = rect.width + (growsRight ? dx : -dx);
  const wantedHeight = rect.height + (growsDown ? dy : -dy);
  const minSide = minCropSide(bounds);

  let width: number;
  let height: number;
  if (ratio === null) {
    width = clamp(wantedWidth, Math.min(minSide, roomX), roomX);
    height = clamp(wantedHeight, Math.min(minSide, roomY), roomY);
  } else {
    const maxWidth = Math.min(roomX, roomY * ratio);
    const minWidth = Math.min(Math.max(minSide, minSide * ratio), maxWidth);
    // Follow whichever direction the pointer moved more.
    const proposed = Math.abs(dx) >= Math.abs(dy * ratio) ? wantedWidth : wantedHeight * ratio;
    width = clamp(proposed, minWidth, maxWidth);
    height = width / ratio;
  }
  return {
    x: growsRight ? anchorX : anchorX - width,
    y: growsDown ? anchorY : anchorY - height,
    width,
    height,
  };
}

/** Keyboard step: 2% of the image's shorter side (at least 1 px). */
export function cropKeyStep(bounds: Size): number {
  return Math.max(1, Math.round(Math.min(bounds.width, bounds.height) * 0.02));
}

const KEY_DIRECTIONS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/**
 * Arrow keys move the box; with `resize` (Shift) they resize it from the bottom-right corner
 * (Right/Down larger, Left/Up smaller). Null for other keys.
 */
export function nudgeCrop(
  rect: CropRect,
  key: string,
  resize: boolean,
  bounds: Size,
  ratio: number | null,
): CropRect | null {
  const direction = KEY_DIRECTIONS[key];
  if (direction === undefined) return null;
  const step = cropKeyStep(bounds);
  const [dx, dy] = direction;
  if (!resize) return moveCrop(rect, dx * step, dy * step, bounds);
  // With a fixed aspect, Left/Right and Up/Down both resize along the diagonal.
  const amount = (dx + dy) * step;
  return ratio === null
    ? resizeCrop(rect, 'se', dx * step, dy * step, bounds, null)
    : resizeCrop(rect, 'se', amount, amount / ratio, bounds, ratio);
}

/** True when the box covers (almost) the whole image. */
export function isFullCrop(rect: CropRect, bounds: Size): boolean {
  const tolerance = 0.5;
  return (
    rect.x <= tolerance &&
    rect.y <= tolerance &&
    rect.width >= bounds.width - tolerance &&
    rect.height >= bounds.height - tolerance
  );
}

/** The box in percent of the image, for CSS positioning. */
export function cropPercent(rect: CropRect, bounds: Size) {
  return {
    left: (rect.x / bounds.width) * 100,
    top: (rect.y / bounds.height) * 100,
    width: (rect.width / bounds.width) * 100,
    height: (rect.height / bounds.height) * 100,
  };
}

/**
 * Sets up a canvas context so drawing the source image at (0, 0) draws it rotated into the
 * rotated image's coordinates.
 */
export function applyRotation(
  context: CanvasRenderingContext2D,
  source: Size,
  rotation: Rotation,
): void {
  switch (rotation) {
    case 0:
      return;
    case 90:
      context.translate(source.height, 0);
      context.rotate(Math.PI / 2);
      return;
    case 180:
      context.translate(source.width, source.height);
      context.rotate(Math.PI);
      return;
    case 270:
      context.translate(0, source.width);
      context.rotate(-Math.PI / 2);
      return;
  }
}

/** Output size of a crop: the box, scaled down so its longer side fits `maxSide`. */
export function cropOutputSize(rect: CropRect, maxSide = MAX_CROP_OUTPUT_SIDE): Size {
  const scale = Math.min(1, maxSide / Math.max(rect.width, rect.height));
  return {
    width: Math.max(1, Math.round(rect.width * scale)),
    height: Math.max(1, Math.round(rect.height * scale)),
  };
}

/**
 * Draws the rotated, cropped image and encodes it as JPEG (no metadata: a canvas never copies
 * EXIF/GPS). Transparent areas become white.
 */
export function renderCrop(
  source: CanvasImageSource,
  sourceSize: Size,
  rotation: Rotation,
  rect: CropRect,
  maxSide = MAX_CROP_OUTPUT_SIDE,
): Promise<Blob> {
  const output = cropOutputSize(rect, maxSide);
  const canvas = document.createElement('canvas');
  canvas.width = output.width;
  canvas.height = output.height;
  const context = canvas.getContext('2d');
  if (context === null) return Promise.reject(new Error('Canvas 2D is not available'));
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, output.width, output.height);
  context.imageSmoothingQuality = 'high';
  context.scale(output.width / rect.width, output.height / rect.height);
  context.translate(-rect.x, -rect.y);
  applyRotation(context, sourceSize, rotation);
  context.drawImage(source, 0, 0, sourceSize.width, sourceSize.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob === null) reject(new Error('Could not encode the photo'));
        else resolve(blob);
      },
      'image/jpeg',
      CROP_JPEG_QUALITY,
    );
  });
}

/** Loads an image file for drawing. Rejects when the browser cannot decode it. */
export function loadImage(file: Blob): Promise<{ image: HTMLImageElement; url: string }> {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      resolve({ image, url });
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read the photo'));
    };
    image.src = url;
  });
}
