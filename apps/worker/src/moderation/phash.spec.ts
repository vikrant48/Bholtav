import { hammingDistance64 } from '@bholtav/validation';
import sharp from 'sharp';
import { dctHash, PHASH_SAMPLE_SIZE, perceptualHash } from './phash.js';

const WIDTH = 320;
const HEIGHT = 240;

/** A deterministic pseudo-random generator (mulberry32), so test images never change. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A photo-like test image: an 8×6 grid of random colour blocks, slightly blurred (PNG). */
function blocks(seed: number): Promise<Buffer> {
  const next = random(seed);
  const cells = Array.from({ length: 6 * 8 }, () => [next(), next(), next()].map((v) => v * 255));
  const pixels = Buffer.alloc(WIDTH * HEIGHT * 3);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const cell = cells[Math.floor(y / 40) * 8 + Math.floor(x / 40)] ?? [0, 0, 0];
      for (let channel = 0; channel < 3; channel += 1) {
        pixels[(y * WIDTH + x) * 3 + channel] = cell[channel] ?? 0;
      }
    }
  }
  return sharp(pixels, { raw: { width: WIDTH, height: HEIGHT, channels: 3 } })
    .blur(2)
    .png()
    .toBuffer();
}

function gray(fill: (x: number, y: number) => number): Uint8Array {
  const pixels = new Uint8Array(PHASH_SAMPLE_SIZE * PHASH_SAMPLE_SIZE);
  for (let y = 0; y < PHASH_SAMPLE_SIZE; y += 1) {
    for (let x = 0; x < PHASH_SAMPLE_SIZE; x += 1) {
      pixels[y * PHASH_SAMPLE_SIZE + x] = Math.max(0, Math.min(255, Math.round(fill(x, y))));
    }
  }
  return pixels;
}

describe('dctHash', () => {
  const pattern = (x: number, y: number): number =>
    128 + 50 * Math.sin(x / 3) * Math.cos(y / 5) + 30 * Math.sin((x + 2 * y) / 7);

  it('is deterministic and ignores overall brightness (the DC term)', () => {
    const hash = dctHash(gray(pattern));
    expect(dctHash(gray(pattern))).toBe(hash);
    expect(hammingDistance64(dctHash(gray((x, y) => pattern(x, y) + 20)), hash)).toBe(0);
  });

  it('flips (nearly) every structure bit of an inverted image', () => {
    const hash = dctHash(gray(pattern));
    const inverted = dctHash(gray((x, y) => 255 - pattern(x, y)));
    expect(hammingDistance64(hash, inverted)).toBeGreaterThan(50);
  });

  it('needs exactly 32×32 pixels', () => {
    expect(() => dctHash(new Uint8Array(10))).toThrow(/1024 pixels/);
  });
});

describe('perceptualHash', () => {
  it('keeps resized and re-compressed copies of a photo within 4 bits', async () => {
    const original = await blocks(7);
    const hash = await perceptualHash(original);
    const resized = await sharp(original).resize(160).png().toBuffer();
    const recompressed = await sharp(original).jpeg({ quality: 70 }).toBuffer();
    const webp = await sharp(original).resize(800).webp({ quality: 80 }).toBuffer();

    for (const copy of [resized, recompressed, webp]) {
      expect(hammingDistance64(await perceptualHash(copy), hash)).toBeLessThanOrEqual(4);
    }
  });

  it('keeps different photos far apart', async () => {
    const a = await perceptualHash(await blocks(7));
    const b = await perceptualHash(await blocks(1234));
    expect(hammingDistance64(a, b)).toBeGreaterThan(12);
  });
});
