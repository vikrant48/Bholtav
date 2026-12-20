/** A photo on the device, ready to upload: always a JPEG (HEIC converted, large photos scaled). */
export interface LocalPhoto {
  readonly uri: string;
  readonly width: number;
  readonly height: number;
}

/** A video picked or recorded on the device. */
export interface LocalVideo {
  readonly uri: string;
  readonly contentType: string;
  /** Unknown on some devices; read from the file before upload then. */
  readonly byteSize: number | null;
  /** Unknown on some devices; read from the player then. */
  readonly durationSeconds: number | null;
}

/** Result of a picker or the camera. */
export type PickOutcome<T> =
  | { readonly status: 'ok'; readonly value: T }
  | { readonly status: 'cancelled' }
  | { readonly status: 'denied' }
  | { readonly status: 'error' };

const VIDEO_TYPES_BY_EXTENSION: Readonly<Record<string, string>> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  qt: 'video/quicktime',
  webm: 'video/webm',
};

/** The picker's MIME type, or a guess from the file name (the API and Mux check the file). */
export function videoContentType(uri: string, mimeType: string | null | undefined): string {
  if (typeof mimeType === 'string' && mimeType !== '') return mimeType;
  const extension = /\.([A-Za-z0-9]+)(?:[?#].*)?$/.exec(uri)?.[1]?.toLowerCase() ?? '';
  return VIDEO_TYPES_BY_EXTENSION[extension] ?? 'application/octet-stream';
}

/** Pickers report video length in milliseconds (or not at all). */
export function durationSecondsOf(milliseconds: number | null | undefined): number | null {
  return typeof milliseconds === 'number' && Number.isFinite(milliseconds) && milliseconds > 0
    ? milliseconds / 1000
    : null;
}
