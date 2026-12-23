import type { Client } from './generated/client/index.js';
import { mediaComplete, mediaCreateUpload, mediaGet } from './generated/sdk.gen.js';
import type { Media } from './generated/types.gen.js';
import { apiCallError, MediaUploadError, wait } from './media-upload-error.js';
import { sendWithProgress, type XhrFactory } from './send-with-progress.js';

/** An image file to upload, however the platform represents it. */
export interface ImageUploadFile {
  /** `image/jpeg`, `image/png` or `image/webp` (checked by the API, and by the worker's bytes). */
  readonly contentType: string;
  readonly byteSize: number;
  /**
   * Adds the file to the storage form as field `name`: a `Blob`/`File` in browsers, or
   * `{ uri, name, type }` in React Native.
   */
  append(form: FormData, name: string): void;
}

export interface UploadImageOptions {
  readonly client: Client;
  readonly purpose: 'listing_photo' | 'avatar' | 'chat_image';
  readonly file: ImageUploadFile;
  /** Called with the fraction of the file sent to storage so far, from 0 to 1. */
  readonly onProgress?: (fraction: number) => void;
  /** How often to ask whether processing is done. Default 1 s. */
  readonly pollIntervalMs?: number;
  /** Give up waiting for processing after this long. Default 60 s. */
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  /** For the storage upload. Default: the platform's XMLHttpRequest (tests pass a fake). */
  readonly createXhr?: XhrFactory;
}

/**
 * Uploads an image and waits until the server has processed it (real type checked, EXIF/GPS
 * removed, WebP sizes made): create the upload → POST the file to storage with the presigned form
 * (with progress) → complete → poll until `ready`. Returns the ready media, whose ID can then be
 * saved (e.g. as the profile's `avatarMediaId` or in a listing's `photoIds`).
 *
 * @throws MediaUploadError when the upload fails; `retriable` says whether trying again may work
 *   (see `retryUpload`).
 * @throws the abort reason when `signal` aborts.
 */
export async function uploadImage(options: UploadImageOptions): Promise<Media> {
  const { client, purpose, file, signal } = options;
  const pollIntervalMs = options.pollIntervalMs ?? 1000;
  const deadline = Date.now() + (options.timeoutMs ?? 60_000);
  const signalOption = signal === undefined ? {} : { signal };

  const created = await mediaCreateUpload({
    client,
    body: { purpose, contentType: file.contentType, byteSize: file.byteSize },
    ...signalOption,
  });
  if (created.data === undefined) throw apiCallError(created, signal);
  const { media, upload } = created.data;
  if (upload.method !== 'POST') throw new MediaUploadError('common.error.unexpected');

  const form = new FormData();
  for (const [name, value] of Object.entries(upload.fields)) form.append(name, value);
  // The file must be the last field of a presigned POST.
  file.append(form, 'file');
  const stored = await sendWithProgress(upload.url, {
    method: 'POST',
    body: form,
    ...(options.onProgress === undefined ? {} : { onProgress: options.onProgress }),
    ...(options.createXhr === undefined ? {} : { createXhr: options.createXhr }),
    ...signalOption,
  });
  // Storage refused the file (expired form, size over the limit, storage down): a new upload may work.
  if (stored.status < 200 || stored.status >= 300) {
    throw new MediaUploadError('media.upload_missing', true);
  }

  const completed = await mediaComplete({ client, path: { id: media.id }, ...signalOption });
  if (completed.data === undefined) throw apiCallError(completed, signal);

  let current = completed.data;
  while (current.status === 'processing') {
    if (Date.now() >= deadline) throw new MediaUploadError('media.processing_failed');
    await wait(pollIntervalMs, signal);
    const polled = await mediaGet({ client, path: { id: media.id }, ...signalOption });
    if (polled.data === undefined) throw apiCallError(polled, signal);
    current = polled.data;
  }
  if (current.status !== 'ready') {
    throw new MediaUploadError(current.failureReason ?? 'media.processing_failed');
  }
  return current;
}
