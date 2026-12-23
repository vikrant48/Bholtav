import {
  type Client,
  type Media,
  retryUpload,
  uploadImage,
  type XhrFactory,
} from '@bholtav/api-client';

export interface UploadChatImageOptions {
  client: Client;
  file: Blob;
  /** Fraction of the file sent to storage, 0..1. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
  /** For tests. */
  createXhr?: XhrFactory;
  pollIntervalMs?: number;
}

/**
 * Uploads a chat photo (purpose `chat_image`) and waits until it is processed: the server checks
 * the real type, strips EXIF/GPS and stores the sizes privately (only the two chat members get
 * signed links). Network and server errors are retried.
 */
export function uploadChatImage(options: UploadChatImageOptions): Promise<Media> {
  const { client, file, signal } = options;
  return retryUpload(
    () =>
      uploadImage({
        client,
        purpose: 'chat_image',
        file: {
          contentType: file.type,
          byteSize: file.size,
          append: (form, name) => {
            form.append(name, file, file instanceof File ? file.name : 'photo.jpg');
          },
        },
        ...(options.onProgress === undefined ? {} : { onProgress: options.onProgress }),
        ...(options.createXhr === undefined ? {} : { createXhr: options.createXhr }),
        ...(options.pollIntervalMs === undefined ? {} : { pollIntervalMs: options.pollIntervalMs }),
        ...(signal === undefined ? {} : { signal }),
      }),
    { ...(signal === undefined ? {} : { signal }) },
  );
}
