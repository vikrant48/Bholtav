import { retryUpload, uploadImage, uploadVideo, type Client } from '@bholtav/api-client';
import type { VideoClip } from '@bholtav/validation';
import type { Uploader } from './upload-list';

/** What the video list keeps with the file: the part to keep (null = the whole video). */
export interface VideoMeta {
  readonly clip: VideoClip | null;
}

/**
 * Uploads a listing photo (retrying network and server errors): the server checks the real type,
 * strips EXIF/GPS and makes the sizes.
 */
export function photoUploader(client: Client): Uploader<null> {
  return (source, _meta, { onProgress, signal }) =>
    retryUpload(
      () =>
        uploadImage({
          client,
          purpose: 'listing_photo',
          file: {
            contentType: source.type,
            byteSize: source.size,
            append: (form, name) => {
              form.append(name, source, source instanceof File ? source.name : 'photo.jpg');
            },
          },
          onProgress,
          signal,
        }),
      { signal },
    );
}

/** Uploads the listing video with the clip to keep and waits until Mux has processed it. */
export function videoUploader(client: Client): Uploader<VideoMeta> {
  return (source, meta, { onProgress, signal }) =>
    retryUpload(
      () =>
        uploadVideo({
          client,
          file: { contentType: source.type, byteSize: source.size, body: source },
          ...(meta.clip === null ? {} : { clip: meta.clip }),
          onProgress,
          signal,
        }),
      { signal },
    );
}
