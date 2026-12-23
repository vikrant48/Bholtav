import type { Media } from '@bholtav/db';
import { MediaCleanupService } from './media-cleanup.service.js';
import type { MediaStorageService } from './media-storage.service.js';
import type { MediaRepository } from './media.repository.js';
import type { MuxApi } from './mux-api.js';

const ID = '0193b3a0-7c1e-7d2a-9f00-123456789abc';

function setup(row: Partial<Media> | undefined, withMux = true) {
  const media = {
    find: vi.fn(() => Promise.resolve(row as Media | undefined)),
    expireUploads: vi.fn(() => Promise.resolve(3)),
  };
  const storage = { delete: vi.fn(() => Promise.resolve()) };
  const deleteAsset = vi.fn((_assetId: string) => Promise.resolve());
  const cancelUpload = vi.fn((_uploadId: string) => Promise.resolve());
  const createClip = vi.fn(() => Promise.resolve({ assetId: 'unused' }));
  const mux: MuxApi = { deleteAsset, cancelUpload, createClip };
  const service = new MediaCleanupService(
    media as unknown as MediaRepository,
    storage as unknown as MediaStorageService,
    withMux ? mux : null,
  );
  return { service, media, storage, mux: { deleteAsset, cancelUpload } };
}

const image = {
  status: 'deleted',
  muxAssetId: null,
  muxClipAssetId: null,
  muxUploadId: null,
  clipStartSeconds: null,
} as const;
const trimmed = {
  status: 'processing',
  muxUploadId: 'up1',
  muxAssetId: 'source1',
  muxClipAssetId: 'clip1',
  clipStartSeconds: 20,
} as const;

describe('MediaCleanupService', () => {
  it('deletes the original and every processed size', async () => {
    const { service, storage, mux } = setup(image);
    await expect(service.discard(ID)).resolves.toBe('removed');
    expect(storage.delete).toHaveBeenCalledWith([
      `uploads/${ID}`,
      `images/${ID}/thumb.webp`,
      `images/${ID}/medium.webp`,
      `images/${ID}/large.webp`,
    ]);
    expect(mux.deleteAsset).not.toHaveBeenCalled();
  });

  it('deletes the private sizes of a chat photo', async () => {
    const { service, storage } = setup({ ...image, purpose: 'chat_image' });
    await expect(service.discard(ID)).resolves.toBe('removed');
    expect(storage.delete).toHaveBeenCalledWith([
      `uploads/${ID}`,
      `private/chat-images/${ID}/thumb.webp`,
      `private/chat-images/${ID}/medium.webp`,
      `private/chat-images/${ID}/large.webp`,
    ]);
  });

  it('ignores stale events for media that is in use', async () => {
    const { service, storage } = setup({ ...image, status: 'ready' });
    await expect(service.discard(ID)).resolves.toBe('skipped');
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('still removes the files of a row that no longer exists', async () => {
    const { service, storage } = setup(undefined);
    await expect(service.discard(ID)).resolves.toBe('removed');
    expect(storage.delete).toHaveBeenCalledOnce();
    // Its purpose is unknown: both the public and the private sizes go.
    expect(storage.delete).toHaveBeenCalledWith(
      expect.arrayContaining([`images/${ID}/thumb.webp`, `private/chat-images/${ID}/thumb.webp`]),
    );
  });

  it('deletes the Mux asset of a video, or cancels its unused upload', async () => {
    const withAsset = setup({
      ...image,
      status: 'failed',
      muxAssetId: 'asset1',
      muxUploadId: 'up1',
    });
    await withAsset.service.discard(ID);
    expect(withAsset.mux.deleteAsset).toHaveBeenCalledWith('asset1');
    expect(withAsset.mux.cancelUpload).not.toHaveBeenCalled();

    const uploadOnly = setup({ ...image, muxUploadId: 'up1' });
    await uploadOnly.service.discard(ID);
    expect(uploadOnly.mux.cancelUpload).toHaveBeenCalledWith('up1');
  });

  it('fails (and is retried) when a video needs Mux but it is not configured', async () => {
    const { service } = setup({ ...image, muxAssetId: 'a' }, false);
    await expect(service.discard(ID)).rejects.toThrow(/MUX_TOKEN_ID/);
  });

  it('deletes both the uploaded source and the clip of a trimmed video', async () => {
    const { service, mux } = setup({ ...trimmed, status: 'deleted' });
    await expect(service.discard(ID)).resolves.toBe('removed');
    expect(mux.deleteAsset.mock.calls).toEqual([['source1'], ['clip1']]);
    expect(mux.cancelUpload).not.toHaveBeenCalled();
  });

  describe('deleteUnusedAsset', () => {
    it('deletes the source of a trimmed video once its clip is ready, and duplicate clips', async () => {
      const ready = setup({ ...trimmed, status: 'ready' });
      await expect(
        ready.service.deleteUnusedAsset({ mediaId: ID, assetId: 'source1' }),
      ).resolves.toBe('removed');
      await expect(
        ready.service.deleteUnusedAsset({ mediaId: ID, assetId: 'clip2' }),
      ).resolves.toBe('removed');
      expect(ready.mux.deleteAsset.mock.calls).toEqual([['source1'], ['clip2']]);
    });

    it('never deletes the asset a video is served from, or a source still being cut', async () => {
      const ready = setup({ ...trimmed, status: 'ready' });
      await expect(
        ready.service.deleteUnusedAsset({ mediaId: ID, assetId: 'clip1' }),
      ).resolves.toBe('skipped');
      const cutting = setup(trimmed);
      await expect(
        cutting.service.deleteUnusedAsset({ mediaId: ID, assetId: 'source1' }),
      ).resolves.toBe('skipped');
      const whole = setup({ ...image, status: 'ready', muxAssetId: 'asset1' });
      await expect(
        whole.service.deleteUnusedAsset({ mediaId: ID, assetId: 'asset1' }),
      ).resolves.toBe('skipped');
      expect(ready.mux.deleteAsset).not.toHaveBeenCalled();
      expect(cutting.mux.deleteAsset).not.toHaveBeenCalled();
      expect(whole.mux.deleteAsset).not.toHaveBeenCalled();
    });

    it('deletes any asset of discarded or vanished media', async () => {
      const failed = setup({ ...trimmed, status: 'failed', failureReason: 'media.video_failed' });
      await expect(
        failed.service.deleteUnusedAsset({ mediaId: ID, assetId: 'clip1' }),
      ).resolves.toBe('removed');
      const gone = setup(undefined);
      await expect(gone.service.deleteUnusedAsset({ mediaId: ID, assetId: 'x' })).resolves.toBe(
        'removed',
      );
      expect(gone.mux.deleteAsset).toHaveBeenCalledWith('x');
    });
  });

  it('expires uploads in batches', async () => {
    const { service, media } = setup(image);
    await expect(service.expireUploads()).resolves.toBe(3);
    expect(media.expireUploads).toHaveBeenCalledWith('media.upload_expired', 500);
  });
});
