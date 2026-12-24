import { type Client, type Media, MediaUploadError, uploadImage } from '@bholtav/api-client';
import { createMediaUploadSchema } from '@bholtav/validation';
import { File } from 'expo-file-system';
import type { PickedPhoto } from '@/lib/photo-picker';

/**
 * The size of a local file in bytes (the picker does not always report it). Read from the file
 * system: `fetch(uri).blob().size` is wrong on Android (a few bytes), and the storage then refuses
 * the upload because it is bigger than the declared size.
 *
 * @throws MediaUploadError when the file cannot be read.
 */
export function sizeOf(uri: string): Promise<number> {
  const size = fileSizeOf(uri);
  if (size === null) return Promise.reject(new MediaUploadError('media.upload_missing'));
  return Promise.resolve(size);
}

/** The size of a local file in bytes, or null when it cannot be read. */
export function fileSizeOf(uri: string): number | null {
  try {
    const size = new File(uri).size;
    return size > 0 ? size : null;
  } catch {
    return null;
  }
}

/**
 * Uploads a picked profile photo and waits until the server has processed it (type checked,
 * EXIF/GPS removed, sizes made). Returns the ready media; its ID is saved with the profile.
 *
 * @throws MediaUploadError with a translatable code.
 */
export async function uploadProfilePhoto(
  client: Client,
  photo: PickedPhoto,
  signal?: AbortSignal,
): Promise<Media> {
  const byteSize = photo.fileSize ?? (await sizeOf(photo.uri));
  const checked = createMediaUploadSchema.safeParse({
    purpose: 'avatar',
    contentType: photo.contentType,
    byteSize,
  });
  if (!checked.success) {
    throw new MediaUploadError(
      checked.error.issues[0]?.message ?? 'validation.media.type_not_allowed',
    );
  }
  return uploadImage({
    client,
    purpose: 'avatar',
    file: {
      contentType: photo.contentType,
      byteSize,
      append: (form, name) => {
        // React Native's FormData sends a local file given as { uri, name, type }.
        form.append(name, {
          uri: photo.uri,
          name: 'photo',
          type: photo.contentType,
        } as unknown as Blob);
      },
    },
    ...(signal === undefined ? {} : { signal }),
  });
}
