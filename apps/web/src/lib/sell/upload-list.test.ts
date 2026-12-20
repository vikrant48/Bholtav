import { MediaUploadError, type Media } from '@bholtav/api-client';
import { describe, expect, it, vi } from 'vitest';
import { makePhoto } from '@/test-utils/listings';
import { UploadList, type UploadContext } from './upload-list';

/** An uploader whose uploads the test finishes one by one. */
function controlledUploader() {
  const calls: {
    source: Blob;
    context: UploadContext;
    resolve: (media: Media) => void;
    reject: (error: unknown) => void;
  }[] = [];
  const upload = vi.fn(
    (source: Blob, _meta: null, context: UploadContext) =>
      new Promise<Media>((resolve, reject) => {
        calls.push({ source, context, resolve, reject });
      }),
  );
  return { upload, calls };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function blob(name: string): Blob {
  return new Blob([name], { type: 'image/jpeg' });
}

describe('UploadList', () => {
  it('starts with the saved media, in order', () => {
    const photos = [makePhoto(), makePhoto({ status: 'processing', image: null })];
    const list = new UploadList<null>({
      upload: vi.fn(),
      initial: photos.map((media) => ({ media, previewUrl: null, meta: null })),
    });
    expect(list.getSnapshot().map((item) => item.status)).toEqual(['ready', 'processing']);
    expect(list.mediaIds()).toEqual(photos.map((photo) => photo.id));
    expect(list.busy).toBe(false);
  });

  it('uploads at most `concurrency` files at a time, with progress', async () => {
    const { upload, calls } = controlledUploader();
    const list = new UploadList<null>({ upload, concurrency: 2 });
    list.add(blob('a'), null, 'blob:a');
    list.add(blob('b'), null, 'blob:b');
    list.add(blob('c'), null, 'blob:c');
    expect(upload).toHaveBeenCalledTimes(2);
    expect(list.getSnapshot().map((item) => item.status)).toEqual([
      'uploading',
      'uploading',
      'waiting',
    ]);
    expect(list.busy).toBe(true);

    calls[0]?.context.onProgress(0.5);
    expect(list.getSnapshot()[0]?.progress).toBe(0.5);
    calls[0]?.context.onProgress(1);
    expect(list.getSnapshot()[0]?.status).toBe('processing');

    const first = makePhoto();
    calls[0]?.resolve(first);
    await flush();
    expect(list.getSnapshot()[0]?.status).toBe('ready');
    expect(list.getSnapshot()[0]?.media).toEqual(first);
    // The third file starts when a slot is free.
    expect(upload).toHaveBeenCalledTimes(3);
    expect(list.mediaIds()).toEqual([first.id]);
  });

  it('shows a failure, and retry sends the same file again', async () => {
    const { upload, calls } = controlledUploader();
    const list = new UploadList<null>({ upload });
    const source = blob('a');
    const key = list.add(source, null, null);
    calls[0]?.reject(new MediaUploadError('common.error.network', true));
    await flush();
    expect(list.getSnapshot()[0]).toMatchObject({
      status: 'failed',
      errorKey: 'common.error.network',
      canRetry: true,
    });
    expect(list.mediaIds()).toEqual([]);

    list.retry(key);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(calls[1]?.source).toBe(source);
    calls[1]?.resolve(makePhoto());
    await flush();
    expect(list.getSnapshot()[0]?.status).toBe('ready');
  });

  it('reports unknown errors with the generic message', async () => {
    const { upload, calls } = controlledUploader();
    const list = new UploadList<null>({ upload });
    list.add(blob('a'), null, null);
    calls[0]?.reject(new Error('boom'));
    await flush();
    expect(list.getSnapshot()[0]?.errorKey).toBe('common.error.unexpected');
  });

  it('remove aborts the upload and releases the preview', async () => {
    const { upload, calls } = controlledUploader();
    const revokeUrl = vi.fn();
    const list = new UploadList<null>({ upload, revokeUrl });
    const key = list.add(blob('a'), null, 'blob:a');
    list.remove(key);
    expect(calls[0]?.context.signal.aborted).toBe(true);
    expect(revokeUrl).toHaveBeenCalledWith('blob:a');
    expect(list.getSnapshot()).toEqual([]);
    // A late answer of the aborted upload changes nothing.
    calls[0]?.resolve(makePhoto());
    await flush();
    expect(list.getSnapshot()).toEqual([]);
  });

  it('moves items and puts one first (cover)', () => {
    const photos = [makePhoto(), makePhoto(), makePhoto()];
    const list = new UploadList<null>({
      upload: vi.fn(),
      initial: photos.map((media) => ({ media, previewUrl: null, meta: null })),
    });
    const keys = list.getSnapshot().map((item) => item.key);
    list.move(keys[0] ?? '', 1);
    expect(list.mediaIds()).toEqual([photos[1]?.id, photos[0]?.id, photos[2]?.id]);
    list.move(keys[2] ?? '', 5);
    expect(list.mediaIds()).toEqual([photos[1]?.id, photos[0]?.id, photos[2]?.id]);
    list.moveTo(keys[2] ?? '', 0);
    expect(list.mediaIds()).toEqual([photos[2]?.id, photos[1]?.id, photos[0]?.id]);
  });

  it('replace uploads the new file in the same place', async () => {
    const { upload, calls } = controlledUploader();
    const revokeUrl = vi.fn();
    const photos = [makePhoto(), makePhoto()];
    const list = new UploadList<null>({
      upload,
      revokeUrl,
      initial: photos.map((media) => ({ media, previewUrl: 'blob:old', meta: null })),
    });
    const firstKey = list.getSnapshot()[0]?.key ?? '';
    list.replace(firstKey, blob('cropped'), null, 'blob:new');
    expect(revokeUrl).toHaveBeenCalledWith('blob:old');
    expect(list.getSnapshot()[0]?.status).toBe('uploading');
    // Until the new photo is processed it is not saved; the other one stays.
    expect(list.mediaIds()).toEqual([photos[1]?.id]);
    const cropped = makePhoto();
    calls[0]?.resolve(cropped);
    await flush();
    expect(list.mediaIds()).toEqual([cropped.id, photos[1]?.id]);
  });

  it('notifies subscribers on every change', () => {
    const list = new UploadList<null>({ upload: () => new Promise<Media>(() => undefined) });
    const listener = vi.fn();
    const unsubscribe = list.subscribe(listener);
    list.add(blob('a'), null, null);
    expect(listener).toHaveBeenCalled();
    unsubscribe();
    listener.mockClear();
    list.add(blob('b'), null, null);
    expect(listener).not.toHaveBeenCalled();
  });

  it('dispose aborts running uploads and marks them failed', () => {
    const { upload, calls } = controlledUploader();
    const list = new UploadList<null>({ upload, revokeUrl: vi.fn() });
    list.add(blob('a'), null, 'blob:a');
    list.dispose();
    expect(calls[0]?.context.signal.aborted).toBe(true);
    expect(list.getSnapshot()[0]).toMatchObject({ status: 'failed', canRetry: false });
  });
});
