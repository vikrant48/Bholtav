import { type Client, type Media, MediaUploadError, uploadImage } from '@bholtav/api-client';
import { createMediaUploadSchema } from '@bholtav/validation';
import * as ImagePicker from 'expo-image-picker';
import { type PickedPhoto, photoContentType } from '@/lib/photo-picker';
import { sizeOf } from '@/lib/photo-upload';

/** Lets the user pick a photo to send in a chat (not cropped). Null when cancelled. */
export async function pickChatPhoto(): Promise<PickedPhoto | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: false,
    quality: 0.8,
  });
  if (result.canceled) return null;
  const asset = result.assets[0];
  if (asset === undefined) return null;
  return {
    uri: asset.uri,
    contentType: photoContentType(asset.uri, asset.mimeType),
    fileSize: asset.fileSize,
  };
}

/**
 * Uploads a picked photo as a private chat photo (purpose `chat_image`) and waits until the
 * server has processed it (type checked, EXIF/GPS removed, sizes made outside the public CDN).
 * Returns the ready media; its ID is then sent as an image message.
 *
 * @throws MediaUploadError with a translatable code.
 */
export async function uploadChatPhoto(
  client: Client,
  photo: PickedPhoto,
  onProgress?: (fraction: number) => void,
): Promise<Media> {
  const byteSize = photo.fileSize ?? (await sizeOf(photo.uri));
  const checked = createMediaUploadSchema.safeParse({
    purpose: 'chat_image',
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
    purpose: 'chat_image',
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
    ...(onProgress === undefined ? {} : { onProgress }),
  });
}
