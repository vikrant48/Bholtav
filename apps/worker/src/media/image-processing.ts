import type { MediaPurpose } from '@bholtav/shared-types';
import type { ImageVariant } from '@bholtav/validation';
import sharp, { type Metadata, type Sharp } from 'sharp';

/** Image formats we accept, by their real bytes (never the name or declared type alone). */
export type ImageFormat = 'jpeg' | 'png' | 'webp';

const CONTENT_TYPE_FORMAT: Readonly<Record<string, ImageFormat>> = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** The file is not an image we accept (or does not match its declared type). */
export class UnsupportedImageError extends Error {}

/** Largest image (in pixels) we decode: bigger ones are refused before decoding ("pixel bombs"). */
export const MAX_INPUT_PIXELS = 50_000_000;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  return signature.every((value, index) => bytes[offset + index] === value);
}

/** The format the file's leading bytes ("magic numbers") show, if it is one we accept. */
export function sniffImageFormat(bytes: Uint8Array): ImageFormat | undefined {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(bytes, PNG_SIGNATURE)) return 'png';
  // RIFF <size> WEBP
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return 'webp';
  }
  return undefined;
}

interface VariantSpec {
  readonly size: number;
  /** `inside`: longest side at most `size`, aspect kept. `cover`: square crop of `size`. */
  readonly fit: 'inside' | 'cover';
}

/** Sizes per purpose. Smaller images are never enlarged. */
export const VARIANT_SPECS: Readonly<
  Record<Exclude<MediaPurpose, 'listing_video'>, Readonly<Record<ImageVariant, VariantSpec>>>
> = {
  listing_photo: {
    thumb: { size: 320, fit: 'inside' },
    medium: { size: 800, fit: 'inside' },
    large: { size: 1600, fit: 'inside' },
  },
  // Chat photos (Step 14): sized like listing photos; stored privately.
  chat_image: {
    thumb: { size: 320, fit: 'inside' },
    medium: { size: 800, fit: 'inside' },
    large: { size: 1600, fit: 'inside' },
  },
  avatar: {
    thumb: { size: 96, fit: 'cover' },
    medium: { size: 256, fit: 'cover' },
    large: { size: 512, fit: 'cover' },
  },
};

export interface ProcessedVariant {
  readonly data: Buffer;
  readonly width: number;
  readonly height: number;
}

export interface ProcessedImage {
  readonly format: ImageFormat;
  /** Size of the original as displayed (after EXIF orientation). */
  readonly width: number;
  readonly height: number;
  readonly variants: Readonly<Record<ImageVariant, ProcessedVariant>>;
}

function decoder(input: Buffer): Sharp {
  return sharp(input, {
    limitInputPixels: MAX_INPUT_PIXELS,
    // Truncated or corrupt files are refused instead of half-decoded.
    failOn: 'error',
    // Only the first frame of an animated WebP/PNG.
    animated: false,
  });
}

/**
 * Checks that `input` really is the declared image type and makes the WebP sizes.
 *
 * Every output is re-encoded from decoded pixels, oriented by the EXIF orientation first. Sharp
 * writes no metadata unless asked (`keepMetadata`/`withMetadata`, never used here), so EXIF
 * (including GPS position), XMP, IPTC and comments of the original never reach the output.
 *
 * @throws UnsupportedImageError when the bytes are not an accepted image of the declared type.
 */
export async function processImage(
  input: Buffer,
  declaredContentType: string,
  purpose: Exclude<MediaPurpose, 'listing_video'>,
): Promise<ProcessedImage> {
  const declared = CONTENT_TYPE_FORMAT[declaredContentType];
  const sniffed = sniffImageFormat(input);
  if (declared === undefined || sniffed !== declared) {
    throw new UnsupportedImageError(
      `Declared ${declaredContentType}, content is ${sniffed ?? 'not an accepted image'}`,
    );
  }

  let metadata: Metadata;
  try {
    metadata = await decoder(input).metadata();
  } catch (error) {
    throw new UnsupportedImageError(`Unreadable image: ${(error as Error).message}`);
  }
  if (metadata.format !== sniffed) {
    throw new UnsupportedImageError(`Decoder sees ${metadata.format}, expected ${sniffed}`);
  }
  const { width, height } = metadata.autoOrient;
  if (width * height > MAX_INPUT_PIXELS) {
    throw new UnsupportedImageError(`Image too large: ${String(width)}x${String(height)}`);
  }

  const specs = VARIANT_SPECS[purpose];
  const entries = await Promise.all(
    (Object.keys(specs) as ImageVariant[]).map(async (variant) => {
      const spec = specs[variant];
      try {
        const { data, info } = await decoder(input)
          .autoOrient()
          .resize({
            width: spec.size,
            height: spec.size,
            fit: spec.fit,
            withoutEnlargement: true,
          })
          .webp({ quality: 80, effort: 4 })
          .toBuffer({ resolveWithObject: true });
        return [variant, { data, width: info.width, height: info.height }] as const;
      } catch (error) {
        throw new UnsupportedImageError(`Could not decode image: ${(error as Error).message}`);
      }
    }),
  );
  return {
    format: sniffed,
    width,
    height,
    variants: Object.fromEntries(entries) as Record<ImageVariant, ProcessedVariant>,
  };
}
