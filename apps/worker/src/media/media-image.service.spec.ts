import type { Media } from '@bholtav/db';
import sharp from 'sharp';
import type { ImageCheckResult, ImageChecksService } from '../moderation/image-checks.service.js';
import { MediaImageService } from './media-image.service.js';
import { type MediaStorageService, ObjectTooLargeError } from './media-storage.service.js';
import type { MediaRepository } from './media.repository.js';

const ID = '0193b3a0-7c1e-7d2a-9f00-123456789abc';

/** What the fake image checks return for listing photos. */
const CHECKS: ImageCheckResult = {
  phash: 0x8000_0000_0000_0001n,
  moderationStatus: 'checked',
  nsfwConfidence: 3,
  moderationLabels: [],
};

function jpeg(): Promise<Buffer> {
  return sharp({ create: { width: 64, height: 48, channels: 3, background: '#336699' } })
    .jpeg()
    .toBuffer();
}

function setup(
  row: Partial<Media> | undefined,
  original: () => Promise<Buffer | undefined>,
  { stillProcessing = true } = {},
) {
  const media = {
    find: vi.fn(() => Promise.resolve(row as Media | undefined)),
    markImageReady: vi.fn(() => Promise.resolve(stillProcessing)),
    markProcessingFailed: vi.fn(() => Promise.resolve(true)),
  };
  const written = new Map<string, Buffer>();
  const storage = {
    read: vi.fn(original),
    writeImage: vi.fn((key: string, data: Buffer) => {
      written.set(key, data);
      return Promise.resolve();
    }),
    delete: vi.fn(() => Promise.resolve()),
  };
  const checks = { check: vi.fn(() => Promise.resolve(CHECKS)) };
  const service = new MediaImageService(
    media as unknown as MediaRepository,
    storage as unknown as MediaStorageService,
    checks as unknown as ImageChecksService,
  );
  return { service, media, storage, written, checks };
}

const photo = {
  status: 'processing',
  purpose: 'listing_photo',
  contentType: 'image/jpeg',
} as const;

describe('MediaImageService', () => {
  it('stores the WebP sizes, checks the photo, marks it ready, deletes the original', async () => {
    const input = await jpeg();
    const { service, media, storage, written, checks } = setup(photo, () => Promise.resolve(input));
    await expect(service.process(ID, { finalAttempt: false })).resolves.toBe('ready');
    expect(checks.check).toHaveBeenCalledWith(ID, expect.any(Buffer), { finalAttempt: false });

    expect([...written.keys()].sort()).toEqual([
      `images/${ID}/large.webp`,
      `images/${ID}/medium.webp`,
      `images/${ID}/thumb.webp`,
    ]);
    expect(media.markImageReady).toHaveBeenCalledWith(ID, {
      width: 64,
      height: 48,
      variants: {
        thumb: { key: `images/${ID}/thumb.webp`, width: 64, height: 48 },
        medium: { key: `images/${ID}/medium.webp`, width: 64, height: 48 },
        large: { key: `images/${ID}/large.webp`, width: 64, height: 48 },
      },
      checks: CHECKS,
    });
    expect(storage.delete).toHaveBeenCalledWith([`uploads/${ID}`]);
  });

  it('stores chat photos privately, never under the public prefix', async () => {
    const input = await jpeg();
    const { service, media, storage, written, checks } = setup(
      { ...photo, purpose: 'chat_image' },
      () => Promise.resolve(input),
    );
    await expect(service.process(ID)).resolves.toBe('ready');
    expect(checks.check).not.toHaveBeenCalled();

    expect([...written.keys()].sort()).toEqual([
      `private/chat-images/${ID}/large.webp`,
      `private/chat-images/${ID}/medium.webp`,
      `private/chat-images/${ID}/thumb.webp`,
    ]);
    for (const call of storage.writeImage.mock.calls as unknown as [string, Buffer, string][]) {
      expect(call[2]).toBe('private');
    }
    expect(media.markImageReady).toHaveBeenCalledWith(
      ID,
      expect.objectContaining({
        variants: expect.objectContaining({
          thumb: { key: `private/chat-images/${ID}/thumb.webp`, width: 64, height: 48 },
        }) as unknown,
      }),
    );
    expect(storage.delete).toHaveBeenCalledWith([`uploads/${ID}`]);
  });

  it('skips media that is not processing (already done, deleted, or a video)', async () => {
    for (const row of [
      undefined,
      { ...photo, status: 'ready' as const },
      { ...photo, status: 'deleted' as const },
      { ...photo, purpose: 'listing_video' as const },
    ]) {
      const { service, storage } = setup(row, () => Promise.resolve(Buffer.alloc(0)));
      await expect(service.process(ID)).resolves.toBe('skipped');
      expect(storage.read).not.toHaveBeenCalled();
    }
  });

  it('rejects a file that is not the declared image type', async () => {
    const { service, media, storage } = setup(photo, () =>
      Promise.resolve(Buffer.from('<?php echo "hi"; ?>')),
    );
    await expect(service.process(ID)).resolves.toBe('rejected');
    expect(media.markProcessingFailed).toHaveBeenCalledWith(ID, 'media.unsupported_type');
    expect(storage.writeImage).not.toHaveBeenCalled();
  });

  it('rejects missing and oversized originals', async () => {
    const missing = setup(photo, () => Promise.resolve(undefined));
    await expect(missing.service.process(ID)).resolves.toBe('rejected');
    expect(missing.media.markProcessingFailed).toHaveBeenCalledWith(ID, 'media.upload_missing');

    const huge = setup(photo, () => Promise.reject(new ObjectTooLargeError('k', 1)));
    await expect(huge.service.process(ID)).resolves.toBe('rejected');
    expect(huge.media.markProcessingFailed).toHaveBeenCalledWith(ID, 'media.unsupported_type');
  });

  it('removes what it wrote when the media was deleted meanwhile', async () => {
    const input = await jpeg();
    const { service, storage } = setup(photo, () => Promise.resolve(input), {
      stillProcessing: false,
    });
    await expect(service.process(ID)).resolves.toBe('skipped');
    expect(storage.delete).toHaveBeenCalledWith([
      `uploads/${ID}`,
      `images/${ID}/thumb.webp`,
      `images/${ID}/medium.webp`,
      `images/${ID}/large.webp`,
    ]);
  });

  it('lets unexpected errors through (the job is retried) and gives up on request', async () => {
    const { service, media } = setup(photo, () => Promise.reject(new Error('S3 down')));
    await expect(service.process(ID)).rejects.toThrow('S3 down');
    await service.giveUp(ID);
    expect(media.markProcessingFailed).toHaveBeenCalledWith(ID, 'media.processing_failed');
  });
});
