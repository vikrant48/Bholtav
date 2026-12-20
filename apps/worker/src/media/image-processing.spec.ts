import { crc32 } from 'node:zlib';
import sharp from 'sharp';
import {
  MAX_INPUT_PIXELS,
  processImage,
  sniffImageFormat,
  UnsupportedImageError,
} from './image-processing.js';

/** A photo as a phone writes it: EXIF with GPS position and a "rotate 90°" orientation. */
async function phonePhoto(width = 1200, height = 600): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 80, b: 40 } },
  })
    .jpeg()
    .withExif({
      IFD0: { Make: 'TestPhone', Model: 'X1' },
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '19/1 7/1 3000/100',
        GPSLongitudeRef: 'E',
        GPSLongitude: '72/1 49/1 4600/100',
      },
    })
    .withMetadata({ orientation: 6 })
    .toBuffer();
}

function png(width = 400, height = 300): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 4, background: '#00ff0080' } })
    .png()
    .toBuffer();
}

describe('sniffImageFormat', () => {
  it('recognises JPEG, PNG and WebP by their bytes', async () => {
    expect(sniffImageFormat(await phonePhoto(10, 10))).toBe('jpeg');
    expect(sniffImageFormat(await png(10, 10))).toBe('png');
    const webp = await sharp({
      create: { width: 10, height: 10, channels: 3, background: '#000' },
    })
      .webp()
      .toBuffer();
    expect(sniffImageFormat(webp)).toBe('webp');
  });

  it('refuses everything else', () => {
    expect(sniffImageFormat(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe(
      undefined,
    );
    expect(sniffImageFormat(Buffer.from('GIF89a'))).toBe(undefined);
    expect(sniffImageFormat(Buffer.from('RIFF\0\0\0\0WAVE'))).toBe(undefined);
    expect(sniffImageFormat(Buffer.alloc(0))).toBe(undefined);
  });
});

describe('processImage', () => {
  it('makes WebP sizes without EXIF/GPS, oriented as displayed', async () => {
    const input = await phonePhoto();
    expect((await sharp(input).metadata()).exif).toBeDefined();

    const image = await processImage(input, 'image/jpeg', 'listing_photo');

    // Orientation 6: the 1200x600 pixels are shown as 600x1200.
    expect({ width: image.width, height: image.height }).toEqual({ width: 600, height: 1200 });
    expect(image.variants.thumb).toMatchObject({ width: 160, height: 320 });
    expect(image.variants.medium).toMatchObject({ width: 400, height: 800 });
    // Never enlarged.
    expect(image.variants.large).toMatchObject({ width: 600, height: 1200 });
    for (const variant of Object.values(image.variants)) {
      const metadata = await sharp(variant.data).metadata();
      expect(metadata.format).toBe('webp');
      expect(metadata.exif).toBeUndefined();
      expect(metadata.xmp).toBeUndefined();
      expect(metadata.iptc).toBeUndefined();
      expect(metadata.orientation).toBeUndefined();
      expect(variant.data.includes(Buffer.from('TestPhone'))).toBe(false);
    }
  });

  it('crops avatars to squares', async () => {
    const image = await processImage(await png(900, 600), 'image/png', 'avatar');
    expect(image.variants.thumb).toMatchObject({ width: 96, height: 96 });
    expect(image.variants.medium).toMatchObject({ width: 256, height: 256 });
    // 600 px high: a 512 square still fits, so it is cropped and scaled down, never enlarged.
    expect(image.variants.large).toMatchObject({ width: 512, height: 512 });
  });

  it('refuses a file whose bytes do not match the declared type', async () => {
    await expect(processImage(await png(), 'image/jpeg', 'listing_photo')).rejects.toThrow(
      UnsupportedImageError,
    );
    await expect(processImage(await png(), 'image/gif', 'listing_photo')).rejects.toThrow(
      UnsupportedImageError,
    );
    await expect(
      processImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/png', 'avatar'),
    ).rejects.toThrow(UnsupportedImageError);
  });

  it('refuses truncated files', async () => {
    const input = await phonePhoto();
    await expect(
      processImage(input.subarray(0, Math.floor(input.length / 2)), 'image/jpeg', 'listing_photo'),
    ).rejects.toThrow(UnsupportedImageError);
  });

  it('refuses images with too many pixels before decoding them', async () => {
    // A tiny PNG whose header claims 20000x20000 pixels ("pixel bomb"): IHDR patched, CRC fixed.
    const bomb = Buffer.from(await png(8, 8));
    bomb.writeUInt32BE(20_000, 16);
    bomb.writeUInt32BE(20_000, 20);
    bomb.writeUInt32BE(crc32(bomb.subarray(12, 29)), 29);
    expect(20_000 * 20_000).toBeGreaterThan(MAX_INPUT_PIXELS);
    await expect(processImage(bomb, 'image/png', 'listing_photo')).rejects.toThrow(
      UnsupportedImageError,
    );
  });
});
