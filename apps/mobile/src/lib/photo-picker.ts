import * as ImagePicker from 'expo-image-picker';

/** A photo picked on the device, before upload. */
export interface PickedPhoto {
  readonly uri: string;
  readonly contentType: string;
  /** Unknown on some platforms; read from the file before upload then. */
  readonly fileSize: number | undefined;
}

const TYPES_BY_EXTENSION: Readonly<Record<string, string>> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/** The picker's MIME type, or a guess from the file name (the server checks the real bytes). */
export function photoContentType(uri: string, mimeType: string | null | undefined): string {
  if (typeof mimeType === 'string' && mimeType !== '') return mimeType;
  const extension = /\.([A-Za-z0-9]+)(?:[?#].*)?$/.exec(uri)?.[1]?.toLowerCase() ?? '';
  return TYPES_BY_EXTENSION[extension] ?? 'application/octet-stream';
}

/** Lets the user pick a square profile photo from the library. Null when cancelled. */
export async function pickProfilePhoto(): Promise<PickedPhoto | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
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
