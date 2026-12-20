import * as ImagePicker from 'expo-image-picker';

/**
 * Lets the user pick a square profile photo from the library. Returns its local URI, or null when
 * cancelled. TODO(Step 7): upload the photo (presigned URL, EXIF stripped) and save its key.
 */
export async function pickProfilePhoto(): Promise<string | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.8,
  });
  if (result.canceled) return null;
  return result.assets[0]?.uri ?? null;
}
