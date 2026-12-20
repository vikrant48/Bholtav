import type { Media } from '@bholtav/api-client';
import type { SellWizardMedia } from '@bholtav/validation';
import type { LocalPhoto } from './local-media';

/**
 * - `waiting`: queued for upload;
 * - `uploading`: the file is being sent (`progress` 0–1);
 * - `processing`: sent; the server checks it and makes the sizes;
 * - `ready`: usable in the listing;
 * - `failed`: see `errorCode`; `retriable` tells whether "Retry" can help.
 */
export type PhotoItemState = 'waiting' | 'uploading' | 'processing' | 'ready' | 'failed';

/** One photo of the wizard, in display order (the first one is the cover). */
export interface PhotoItem {
  /** Stable key for lists and actions. */
  readonly key: string;
  /** The file on this device (picked or cropped here); null for photos loaded from the listing. */
  readonly local: LocalPhoto | null;
  /** The media on the server: once uploaded, or loaded from the listing. */
  readonly media: Media | null;
  readonly state: PhotoItemState;
  readonly progress: number;
  readonly errorCode: string | null;
  readonly retriable: boolean;
}

function stateOfMedia(media: Media): PhotoItemState {
  switch (media.status) {
    case 'ready':
      return 'ready';
    case 'pending_upload':
    case 'processing':
      return 'processing';
    case 'failed':
    case 'deleted':
      return 'failed';
  }
}

/** A photo of the listing as a wizard item. */
function photoItemOf(media: Media): PhotoItem {
  return {
    key: `media-${media.id}`,
    local: null,
    media,
    state: stateOfMedia(media),
    progress: media.status === 'ready' ? 1 : 0,
    errorCode:
      media.status === 'failed' || media.status === 'deleted'
        ? (media.failureReason ?? 'validation.listing.media_unavailable')
        : null,
    retriable: false,
  };
}

/** The listing's photos as wizard items. */
export function photoItemsFromMedia(photos: readonly Media[]): PhotoItem[] {
  return photos.map(photoItemOf);
}

/** A newly picked photo, waiting for upload. */
export function newPhotoItem(key: string, photo: LocalPhoto): PhotoItem {
  return {
    key,
    local: photo,
    media: null,
    state: 'waiting',
    progress: 0,
    errorCode: null,
    retriable: false,
  };
}

/** Takes in newer server state of the listing's photos (e.g. processing → ready). */
export function syncPhotoItems(items: readonly PhotoItem[], photos: readonly Media[]): PhotoItem[] {
  const byId = new Map(photos.map((media) => [media.id, media]));
  const next = items.map((item) => {
    const media = item.media === null ? undefined : byId.get(item.media.id);
    if (media === undefined || item.media === null || media.status === item.media.status) {
      return item;
    }
    return { ...photoItemOf(media), key: item.key, local: item.local };
  });
  // The same list when nothing changed, so React skips the update.
  return next.some((item, index) => item !== items[index]) ? next : (items as PhotoItem[]);
}

/** Moves a photo `offset` places (negative = towards the cover). */
export function movePhoto(items: readonly PhotoItem[], key: string, offset: number): PhotoItem[] {
  const from = items.findIndex((item) => item.key === key);
  if (from === -1) return [...items];
  const to = Math.min(Math.max(from + offset, 0), items.length - 1);
  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return next;
}

/** Makes a photo the cover (first place); the others keep their order. */
export function makeCover(items: readonly PhotoItem[], key: string): PhotoItem[] {
  const index = items.findIndex((item) => item.key === key);
  return index === -1 ? [...items] : movePhoto(items, key, -index);
}

export function removePhotoItem(items: readonly PhotoItem[], key: string): PhotoItem[] {
  return items.filter((item) => item.key !== key);
}

export function updatePhotoItem(
  items: readonly PhotoItem[],
  key: string,
  change: Partial<Omit<PhotoItem, 'key'>>,
): PhotoItem[] {
  return items.map((item) => (item.key === key ? { ...item, ...change } : item));
}

/**
 * The listing's `photoIds` in display order: photos the server knows (uploaded here and ready, or
 * already in the listing). Photos still uploading stay local until they are ready.
 */
export function listedPhotoIds(items: readonly PhotoItem[]): string[] {
  return items.flatMap((item) => (item.media === null ? [] : [item.media.id]));
}

/** The photos as the wizard's checks see them (see `sellStepIssues`). */
export function wizardPhotos(items: readonly PhotoItem[]): SellWizardMedia[] {
  return items.flatMap((item) =>
    item.media === null ? [] : [{ id: item.media.id, status: item.media.status }],
  );
}

/** True while a photo is queued, uploading or being processed. */
export function photosBusy(items: readonly PhotoItem[]): boolean {
  return items.some(
    (item) => item.state === 'waiting' || item.state === 'uploading' || item.state === 'processing',
  );
}

/** What to draw for a photo: the local file if there is one, else the server's thumbnail. */
export function photoPreviewUri(item: PhotoItem): string | null {
  return item.local?.uri ?? item.media?.image?.variants.medium.url ?? null;
}
