import type { Media } from '@bholtav/db';
import { MediaVideoService } from './media-video.service.js';
import type { MediaRepository } from './media.repository.js';
import { type MuxApi, MuxRequestError } from './mux-api.js';

const ID = '0193b3a0-7c1e-7d2a-9f00-123456789abc';
const REQUEST = { mediaId: ID, sourceAssetId: 'source1', startSeconds: 30, endSeconds: 38.5 };
const PROCESSING = { status: 'processing', muxClipAssetId: null } as const;

function setup(
  row: Partial<Media> | undefined,
  options: { recorded?: 'recorded' | 'unused'; clip?: () => Promise<{ assetId: string }> } = {},
  withMux = true,
) {
  const media = {
    find: vi.fn(() => Promise.resolve(row as Media | undefined)),
    recordClipAsset: vi.fn((_id: string, _assetId: string) =>
      Promise.resolve(options.recorded ?? 'recorded'),
    ),
    markProcessingFailed: vi.fn(() => Promise.resolve(true)),
  };
  const createClip = vi.fn(options.clip ?? (() => Promise.resolve({ assetId: 'clip1' })));
  const deleteAsset = vi.fn((_assetId: string) => Promise.resolve());
  const mux: MuxApi = { createClip, deleteAsset, cancelUpload: vi.fn(() => Promise.resolve()) };
  const service = new MediaVideoService(media as unknown as MediaRepository, withMux ? mux : null);
  return { service, media, mux: { createClip, deleteAsset } };
}

describe('MediaVideoService', () => {
  it('creates the clip of the window and records it', async () => {
    const { service, media, mux } = setup(PROCESSING);
    await expect(service.createClip(REQUEST)).resolves.toBe('requested');
    expect(mux.createClip).toHaveBeenCalledWith({
      sourceAssetId: 'source1',
      startSeconds: 30,
      endSeconds: 38.5,
      passthrough: ID,
    });
    expect(media.recordClipAsset).toHaveBeenCalledWith(ID, 'clip1');
    expect(mux.deleteAsset).not.toHaveBeenCalled();
  });

  it('does nothing for media that is not processing or already has its clip', async () => {
    for (const row of [
      undefined,
      { status: 'deleted' as const, muxClipAssetId: null },
      { status: 'ready' as const, muxClipAssetId: 'clip1' },
      { status: 'processing' as const, muxClipAssetId: 'clip1' },
    ]) {
      const { service, mux } = setup(row);
      await expect(service.createClip(REQUEST)).resolves.toBe('skipped');
      expect(mux.createClip).not.toHaveBeenCalled();
    }
  });

  it('deletes a clip it could not record (deleted meanwhile, or made by an earlier run)', async () => {
    const { service, mux } = setup(PROCESSING, { recorded: 'unused' });
    await expect(service.createClip(REQUEST)).resolves.toBe('skipped');
    expect(mux.deleteAsset).toHaveBeenCalledWith('clip1');
  });

  it('fails the video when Mux refuses the clip, and retries other errors', async () => {
    const refused = setup(PROCESSING, {
      clip: () => Promise.reject(new MuxRequestError('create clip', 400)),
    });
    await expect(refused.service.createClip(REQUEST)).resolves.toBe('failed');
    expect(refused.media.markProcessingFailed).toHaveBeenCalledWith(ID, 'media.video_failed');

    const down = setup(PROCESSING, {
      clip: () => Promise.reject(new MuxRequestError('create clip', 503)),
    });
    await expect(down.service.createClip(REQUEST)).rejects.toThrow(/HTTP 503/);
    expect(down.media.markProcessingFailed).not.toHaveBeenCalled();
  });

  it('fails (and is retried) when Mux is not configured', async () => {
    const { service } = setup(PROCESSING, {}, false);
    await expect(service.createClip(REQUEST)).rejects.toThrow(/MUX_TOKEN_ID/);
  });

  it('fails the video after the last attempt', async () => {
    const { service, media } = setup(PROCESSING);
    await service.giveUp(ID);
    expect(media.markProcessingFailed).toHaveBeenCalledWith(ID, 'media.video_failed');
  });
});
