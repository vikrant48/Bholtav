import { type Client, type Media, MediaUploadError, uploadImage } from '@bholtav/api-client';
import { createMediaUploadSchema } from '@bholtav/validation';
import type { PickedPhoto } from '@/lib/photo-picker';

/** The size of a local file (the picker does not always report it). */
export async function sizeOf(uri: string): Promise<number> {
  const response = await fetch(uri);
  return (await response.blob()).size;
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
