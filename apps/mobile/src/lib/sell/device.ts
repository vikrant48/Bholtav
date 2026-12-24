import {
  type Client,
  type Coordinates,
  type Media,
  MediaUploadError,
  uploadImage,
  uploadVideo,
} from '@bholtav/api-client';
import { createMediaUploadSchema, type VideoClip } from '@bholtav/validation';
import { ImageManipulator, type ImageManipulatorContext, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { type CurrentLocationResult, getCurrentLocation } from '@/lib/location';
import { fileSizeOf, sizeOf } from '@/lib/photo-upload';
import type { ImageCrop } from './crop-geometry';
import { formatLocality } from './format';
import {
  durationSecondsOf,
  type LocalPhoto,
  type LocalVideo,
  type PickOutcome,
  videoContentType,
} from './local-media';

/** Everything the sell wizard needs from the device. Tests pass their own (see SellDeviceProvider). */
export interface SellDevice {
  /** Pick up to `limit` photos from the library (in the order the seller tapped them). */
  pickPhotos(limit: number): Promise<PickOutcome<LocalPhoto[]>>;
  takePhoto(): Promise<PickOutcome<LocalPhoto[]>>;
  /** A copy of the photo turned 90° clockwise. */
  rotatePhoto(photo: LocalPhoto): Promise<LocalPhoto>;
  cropPhoto(photo: LocalPhoto, crop: ImageCrop): Promise<LocalPhoto>;
  uploadPhoto(
    client: Client,
    photo: LocalPhoto,
    onProgress: (fraction: number) => void,
    signal: AbortSignal,
  ): Promise<Media>;
  pickVideo(): Promise<PickOutcome<LocalVideo>>;
  recordVideo(): Promise<PickOutcome<LocalVideo>>;
  uploadVideo(
    client: Client,
    video: LocalVideo,
    clip: VideoClip | undefined,
    onProgress: (fraction: number) => void,
    signal: AbortSignal,
  ): Promise<Media>;
  locate(): Promise<CurrentLocationResult>;
  /** "Area, City" for a point (the device's geocoder); null when unknown. */
  reverseGeocode(coordinates: Coordinates): Promise<string | null>;
}

/** Longest side of an uploaded photo; bigger photos are scaled down before upload. */
export const MAX_PHOTO_EDGE = 2560;
const JPEG_QUALITY = 0.85;
/** Longest recording the camera allows (the seller then picks 5–10 s of it). */
export const MAX_RECORDING_SECONDS = 60;

/**
 * Re-encodes a photo as JPEG: converts HEIC (and other formats) to a type the API accepts, scales
 * large photos down and drops the EXIF data (GPS included) before the file leaves the device.
 * `width`/`height` are the size after `edit` (0 when unknown: then no scaling).
 */
async function toUploadJpeg(
  uri: string,
  width: number,
  height: number,
  edit?: (context: ImageManipulatorContext) => void,
): Promise<LocalPhoto> {
  const context = ImageManipulator.manipulate(uri);
  try {
    edit?.(context);
    if (Math.max(width, height) > MAX_PHOTO_EDGE) {
      context.resize(width >= height ? { width: MAX_PHOTO_EDGE } : { height: MAX_PHOTO_EDGE });
    }
    const image = await context.renderAsync();
    try {
      const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: JPEG_QUALITY });
      return { uri: saved.uri, width: saved.width, height: saved.height };
    } finally {
      image.release();
    }
  } finally {
    context.release();
  }
}

async function photosFrom(
  result: ImagePicker.ImagePickerResult,
): Promise<PickOutcome<LocalPhoto[]>> {
  if (result.canceled) return { status: 'cancelled' };
  const photos = await Promise.all(
    result.assets.map((asset) => toUploadJpeg(asset.uri, asset.width, asset.height)),
  );
  return { status: 'ok', value: photos };
}

function videoFrom(result: ImagePicker.ImagePickerResult): PickOutcome<LocalVideo> {
  if (result.canceled) return { status: 'cancelled' };
  const asset = result.assets[0];
  if (asset === undefined) return { status: 'cancelled' };
  return {
    status: 'ok',
    value: {
      uri: asset.uri,
      contentType: videoContentType(asset.uri, asset.mimeType),
      // Known at once, so a video over the size limit is refused before trimming.
      byteSize: asset.fileSize ?? fileSizeOf(asset.uri),
      durationSeconds: durationSecondsOf(asset.duration),
    },
  };
}

async function cameraAllowed(): Promise<boolean> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  return permission.granted;
}

function checkUpload(body: unknown): void {
  const checked = createMediaUploadSchema.safeParse(body);
  if (!checked.success) {
    throw new MediaUploadError(
      checked.error.issues[0]?.message ?? 'validation.media.type_not_allowed',
    );
  }
}

/** The real device: expo-image-picker, expo-image-manipulator, expo-location and the API. */
export const deviceSellDevice: SellDevice = {
  async pickPhotos(limit) {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: Math.max(1, limit),
        orderedSelection: true,
        quality: 1,
        exif: false,
      });
      return await photosFrom(result);
    } catch {
      return { status: 'error' };
    }
  },

  async takePhoto() {
    try {
      if (!(await cameraAllowed())) return { status: 'denied' };
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        quality: 1,
        exif: false,
      });
      return await photosFrom(result);
    } catch {
      return { status: 'error' };
    }
  },

  rotatePhoto(photo) {
    return toUploadJpeg(photo.uri, photo.height, photo.width, (context) => {
      context.rotate(90);
    });
  },

  cropPhoto(photo, crop) {
    return toUploadJpeg(photo.uri, crop.width, crop.height, (context) => {
      context.crop(crop);
    });
  },

  async uploadPhoto(client, photo, onProgress, signal) {
    const byteSize = await sizeOf(photo.uri);
    checkUpload({ purpose: 'listing_photo', contentType: 'image/jpeg', byteSize });
    return uploadImage({
      client,
      purpose: 'listing_photo',
      file: {
        contentType: 'image/jpeg',
        byteSize,
        append: (form, name) => {
          // React Native's FormData sends a local file given as { uri, name, type }.
          form.append(name, {
            uri: photo.uri,
            name: 'photo.jpg',
            type: 'image/jpeg',
          } as unknown as Blob);
        },
      },
      onProgress,
      signal,
    });
  },

  async pickVideo() {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['videos'],
        allowsMultipleSelection: false,
        quality: 1,
      });
      return videoFrom(result);
    } catch {
      return { status: 'error' };
    }
  },

  async recordVideo() {
    try {
      if (!(await cameraAllowed())) return { status: 'denied' };
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['videos'],
        videoMaxDuration: MAX_RECORDING_SECONDS,
        quality: 1,
      });
      return videoFrom(result);
    } catch {
      return { status: 'error' };
    }
  },

  async uploadVideo(client, video, clip, onProgress, signal) {
    const byteSize = video.byteSize ?? (await sizeOf(video.uri));
    checkUpload({
      purpose: 'listing_video',
      contentType: video.contentType,
      byteSize,
      ...(clip === undefined ? {} : { clip }),
    });
    return uploadVideo({
      client,
      file: {
        contentType: video.contentType,
        byteSize,
        // The native networking layer streams the local file (no copy in JavaScript memory).
        body: { uri: video.uri, name: 'video', type: video.contentType } as unknown as Blob,
      },
      ...(clip === undefined ? {} : { clip }),
      onProgress,
      signal,
    });
  },

  locate: getCurrentLocation,

  async reverseGeocode(coordinates) {
    try {
      const [address] = await Location.reverseGeocodeAsync({
        latitude: coordinates.lat,
        longitude: coordinates.lng,
      });
      return address === undefined ? null : formatLocality(address);
    } catch {
      return null;
    }
  },
};
