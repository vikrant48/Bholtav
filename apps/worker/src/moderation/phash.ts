import sharp from 'sharp';
import { MAX_INPUT_PIXELS } from '../media/image-processing.js';

/*
 * Perceptual hash of listing photos (Step 19): finds the same photo on another account's listing,
 * even resized or re-compressed. 64-bit DCT pHash:
 *
 * 1. grayscale, resized to 32×32 (aspect ignored);
 * 2. 2-D DCT-II of the 32×32 pixels, keeping only the top-left 8×8 (lowest) frequencies;
 * 3. the median of the 63 coefficients without the DC term (overall brightness);
 * 4. one bit per coefficient of the 8×8 block (row-major, first = highest bit): 1 when above the
 *    median. The DC bit is (nearly) always 1; the other 63 bits carry the structure.
 *
 * Two hashes are compared by Hamming distance (`hammingDistance64` in @bholtav/validation):
 * the same photo resized or re-compressed stays within a few bits, unrelated photos differ in about
 * half of them.
 */

/** Side of the square the image is reduced to before the DCT. */
export const PHASH_SAMPLE_SIZE = 32;
/** Side of the low-frequency block that becomes the hash (8 × 8 = 64 bits). */
const LOW_FREQUENCIES = 8;
const PIXELS = PHASH_SAMPLE_SIZE * PHASH_SAMPLE_SIZE;

/** cos((2x + 1)uπ / 2N) for the low frequencies u and every pixel position x. */
const COSINES: readonly Float64Array[] = Array.from({ length: LOW_FREQUENCIES }, (_, u) =>
  Float64Array.from({ length: PHASH_SAMPLE_SIZE }, (_, x) =>
    Math.cos(((2 * x + 1) * u * Math.PI) / (2 * PHASH_SAMPLE_SIZE)),
  ),
);
/** Orthonormal DCT scale factors. */
const SCALE: readonly number[] = Array.from({ length: LOW_FREQUENCIES }, (_, u) =>
  u === 0 ? Math.sqrt(1 / PHASH_SAMPLE_SIZE) : Math.sqrt(2 / PHASH_SAMPLE_SIZE),
);

function cosine(u: number, x: number): number {
  return COSINES[u]?.[x] ?? 0;
}

/**
 * The 64-bit hash of a 32×32 grayscale image (`pixels`: 1024 values, row-major). Pure: the same
 * pixels always give the same hash. Unsigned (0 … 2⁶⁴−1); store it with `phashToSigned`.
 */
export function dctHash(pixels: ArrayLike<number>): bigint {
  if (pixels.length !== PIXELS) {
    throw new Error(`dctHash needs ${String(PIXELS)} pixels, got ${String(pixels.length)}`);
  }
  // Separable DCT: first along each row (low frequencies u only) ...
  const rows = new Float64Array(PHASH_SAMPLE_SIZE * LOW_FREQUENCIES);
  for (let y = 0; y < PHASH_SAMPLE_SIZE; y += 1) {
    for (let u = 0; u < LOW_FREQUENCIES; u += 1) {
      let sum = 0;
      for (let x = 0; x < PHASH_SAMPLE_SIZE; x += 1) {
        sum += (pixels[y * PHASH_SAMPLE_SIZE + x] ?? 0) * cosine(u, x);
      }
      rows[y * LOW_FREQUENCIES + u] = sum;
    }
  }
  // ... then down each column (low frequencies v only).
  const coefficients = new Float64Array(LOW_FREQUENCIES * LOW_FREQUENCIES);
  for (let v = 0; v < LOW_FREQUENCIES; v += 1) {
    for (let u = 0; u < LOW_FREQUENCIES; u += 1) {
      let sum = 0;
      for (let y = 0; y < PHASH_SAMPLE_SIZE; y += 1) {
        sum += (rows[y * LOW_FREQUENCIES + u] ?? 0) * cosine(v, y);
      }
      coefficients[v * LOW_FREQUENCIES + u] = sum * (SCALE[u] ?? 0) * (SCALE[v] ?? 0);
    }
  }
  const ac = Array.from(coefficients.subarray(1)).sort((a, b) => a - b);
  const median = ac[Math.floor(ac.length / 2)] ?? 0;
  let hash = 0n;
  for (let index = 0; index < coefficients.length; index += 1) {
    if ((coefficients[index] ?? 0) > median) hash |= 1n << BigInt(coefficients.length - 1 - index);
  }
  return hash;
}

/**
 * The perceptual hash of an encoded image (JPEG, PNG or WebP). Transparent areas count as white.
 *
 * @throws when the image cannot be decoded.
 */
export async function perceptualHash(image: Buffer): Promise<bigint> {
  const { data, info } = await sharp(image, {
    limitInputPixels: MAX_INPUT_PIXELS,
    failOn: 'error',
    animated: false,
  })
    .flatten({ background: '#ffffff' })
    .grayscale()
    .resize(PHASH_SAMPLE_SIZE, PHASH_SAMPLE_SIZE, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const channels = info.channels;
  const pixels = new Uint8Array(PIXELS);
  for (let index = 0; index < PIXELS; index += 1) pixels[index] = data[index * channels] ?? 0;
  return dctHash(pixels);
}
