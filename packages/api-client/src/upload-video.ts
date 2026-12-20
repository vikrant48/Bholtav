import type { Client } from './generated/client/index.js';
import { mediaCreateUpload, mediaGet } from './generated/sdk.gen.js';
import type { Media } from './generated/types.gen.js';
import { apiCallError, MediaUploadError, wait } from './media-upload-error.js';
import { sendWithProgress, type XhrFactory } from './send-with-progress.js';

/** A video file to upload, however the platform represents it. */
export interface VideoUploadFile {
  /** `video/mp4`, `video/quicktime` or `video/webm` (checked by the API). */
  readonly contentType: string;
  readonly byteSize: number;
  /**
   * The file, sent as the raw request body: a `Blob`/`File` in browsers. In React Native pass
   * `{ uri, name, type } as unknown as Blob` (the native networking layer streams the local file
   * without loading it into JavaScript memory), or the `Blob` of `await (await fetch(uri)).blob()`.
   */
  readonly body: Blob;
}

/** The 5–10 second part of the video to keep (seconds from its start). */
export interface UploadVideoClip {
  readonly startSeconds: number;
  readonly endSeconds: number;
}

export interface UploadVideoOptions {
  readonly client: Client;
  readonly file: VideoUploadFile;
  /**
   * The part to keep. Needed when the video is longer than 10 seconds, or when only part of a
   * 5–10 second video is used (see `needsVideoClip` in @bholtav/validation).
   */
  readonly clip?: UploadVideoClip;
  /** Called with the fraction of the file sent so far, from 0 to 1. */
  readonly onProgress?: (fraction: number) => void;
  readonly signal?: AbortSignal;
  /** How often to ask whether processing is done. Default 2 s. */
  readonly pollIntervalMs?: number;
  /** Give up waiting for processing after this long. Default 10 min. */
  readonly timeoutMs?: number;
  /** For the upload to Mux. Default: the platform's XMLHttpRequest (tests pass a fake). */
  readonly createXhr?: XhrFactory;
}

/**
 * Uploads the listing video and waits until it is ready to play: create the upload (with the clip
 * to keep) → PUT the file to the Mux upload URL (with progress) → poll until Mux has processed it
 * (`ready`) or refused it (`failed`). The server learns about the upload from Mux itself, so there
 * is no "complete" call. Returns the ready media, whose ID goes in the listing's `videoId`.
 *
 * @throws MediaUploadError when the upload fails; `retriable` says whether trying again may work
 *   (see `retryUpload`). A processed video that failed carries its `failureReason` as the code.
 * @throws the abort reason when `signal` aborts.
 */
export async function uploadVideo(options: UploadVideoOptions): Promise<Media> {
  const { client, file, clip, signal } = options;
  const pollIntervalMs = options.pollIntervalMs ?? 2000;
  const timeoutMs = options.timeoutMs ?? 10 * 60_000;
  const signalOption = signal === undefined ? {} : { signal };

  const created = await mediaCreateUpload({
    client,
    body: {
      purpose: 'listing_video',
      contentType: file.contentType,
      byteSize: file.byteSize,
      ...(clip === undefined
        ? {}
        : { clip: { startSeconds: clip.startSeconds, endSeconds: clip.endSeconds } }),
    },
    ...signalOption,
  });
  if (created.data === undefined) throw apiCallError(created, signal);
  const { media, upload } = created.data;
  if (upload.method !== 'PUT') throw new MediaUploadError('common.error.unexpected');

  const sent = await sendWithProgress(upload.url, {
    method: 'PUT',
    body: file.body,
    headers: { 'Content-Type': file.contentType },
    ...(options.onProgress === undefined ? {} : { onProgress: options.onProgress }),
    ...(options.createXhr === undefined ? {} : { createXhr: options.createXhr }),
    ...signalOption,
  });
  if (sent.status < 200 || sent.status >= 300) {
    throw new MediaUploadError('media.upload_missing', true);
  }

  // Processing starts when the upload has arrived, so the wait is counted from here.
  const deadline = Date.now() + timeoutMs;
  let current: Media = media;
  while (current.status === 'pending_upload' || current.status === 'processing') {
    if (Date.now() >= deadline) throw new MediaUploadError('media.processing_failed');
    await wait(pollIntervalMs, signal);
    const polled = await mediaGet({ client, path: { id: media.id }, ...signalOption });
    if (polled.data === undefined) throw apiCallError(polled, signal);
    current = polled.data;
  }
  if (current.status !== 'ready') {
    throw new MediaUploadError(current.failureReason ?? 'media.video_failed');
  }
  return current;
}
