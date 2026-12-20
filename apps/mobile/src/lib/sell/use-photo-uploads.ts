import { type Media, MediaUploadError, retryUpload } from '@bholtav/api-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { LocalPhoto } from './local-media';
import {
  makeCover,
  movePhoto,
  newPhotoItem,
  type PhotoItem,
  photoItemsFromMedia,
  photosBusy,
  removePhotoItem,
  syncPhotoItems,
  updatePhotoItem,
} from './photo-items';

/** Photos uploaded at the same time; the rest wait their turn. */
export const MAX_PARALLEL_PHOTO_UPLOADS = 2;

export type UploadPhoto = (
  photo: LocalPhoto,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
) => Promise<Media>;

export interface PhotoUploads {
  items: readonly PhotoItem[];
  busy: boolean;
  add: (photos: readonly LocalPhoto[]) => void;
  retry: (key: string) => void;
  remove: (key: string) => void;
  move: (key: string, offset: number) => void;
  makeCover: (key: string) => void;
  /** Replaces a photo with an edited copy (uploaded as a new photo, in the same place). */
  replace: (key: string, photo: LocalPhoto) => void;
  /** Back to the listing's photos (cancels uploads). */
  reset: (photos: readonly Media[]) => void;
}

function errorOf(error: unknown): { errorCode: string; retriable: boolean } {
  if (error instanceof MediaUploadError)
    return { errorCode: error.code, retriable: error.retriable };
  return { errorCode: 'common.error.unexpected', retriable: true };
}

/**
 * The wizard's photo list: the listing's photos plus new ones, each uploaded right away (at most
 * MAX_PARALLEL_PHOTO_UPLOADS at a time, transient failures retried) with its progress.
 */
export function usePhotoUploads(options: {
  initial: readonly Media[];
  /** The listing's photos as last loaded (picks up processing → ready). */
  current: readonly Media[];
  upload: UploadPhoto;
}): PhotoUploads {
  const { upload } = options;
  const [items, setItems] = useState<readonly PhotoItem[]>(() =>
    photoItemsFromMedia(options.initial),
  );
  const nextKey = useRef(0);
  const controllers = useRef(new Map<string, AbortController>());
  const uploadRef = useRef(upload);
  useEffect(() => {
    uploadRef.current = upload;
  });

  // Newer server state of the listing's photos (e.g. processing → ready) is taken in at once.
  const { current } = options;
  const [syncedWith, setSyncedWith] = useState(current);
  if (syncedWith !== current) {
    setSyncedWith(current);
    setItems((list) => syncPhotoItems(list, current));
  }

  const start = useCallback((item: PhotoItem) => {
    const photo = item.local;
    if (photo === null) return;
    const controller = new AbortController();
    controllers.current.set(item.key, controller);
    setItems((list) =>
      updatePhotoItem(list, item.key, {
        state: 'uploading',
        progress: 0,
        errorCode: null,
        retriable: false,
      }),
    );
    const onProgress = (fraction: number) => {
      if (controller.signal.aborted) return;
      const progress = Math.round(fraction * 100) / 100;
      setItems((list) => {
        const found = list.find((candidate) => candidate.key === item.key);
        if (found === undefined || found.progress === progress) return list;
        return updatePhotoItem(list, item.key, {
          progress,
          state: progress >= 1 ? 'processing' : 'uploading',
        });
      });
    };
    // Frees the upload slot before the state change that lets the next upload start.
    const done = () => {
      if (controllers.current.get(item.key) === controller) controllers.current.delete(item.key);
    };
    retryUpload(() => uploadRef.current(photo, onProgress, controller.signal), {
      signal: controller.signal,
    }).then(
      (media) => {
        done();
        if (controller.signal.aborted) return;
        setItems((list) => updatePhotoItem(list, item.key, { media, state: 'ready', progress: 1 }));
      },
      (error: unknown) => {
        done();
        if (controller.signal.aborted) return;
        setItems((list) => updatePhotoItem(list, item.key, { state: 'failed', ...errorOf(error) }));
      },
    );
  }, []);

  // Starts waiting uploads while there is room.
  useEffect(() => {
    const active = items.filter(
      (item) => item.state === 'uploading' || controllers.current.has(item.key),
    ).length;
    const room = MAX_PARALLEL_PHOTO_UPLOADS - active;
    if (room <= 0) return;
    items
      .filter((item) => item.state === 'waiting' && !controllers.current.has(item.key))
      .slice(0, room)
      .forEach(start);
  }, [items, start]);

  // Leaving the wizard cancels the uploads.
  useEffect(() => {
    const running = controllers.current;
    return () => {
      for (const controller of running.values()) controller.abort();
      running.clear();
    };
  }, []);

  const cancel = (key: string) => {
    controllers.current.get(key)?.abort();
    controllers.current.delete(key);
  };

  const newKey = () => {
    nextKey.current += 1;
    return `local-${String(nextKey.current)}`;
  };

  return {
    items,
    busy: photosBusy(items),
    add: (photos) => {
      const added = photos.map((photo) => newPhotoItem(newKey(), photo));
      setItems((list) => [...list, ...added]);
    },
    retry: (key) => {
      cancel(key);
      setItems((list) =>
        updatePhotoItem(list, key, { state: 'waiting', progress: 0, errorCode: null }),
      );
    },
    remove: (key) => {
      cancel(key);
      setItems((list) => removePhotoItem(list, key));
    },
    move: (key, offset) => {
      setItems((list) => movePhoto(list, key, offset));
    },
    makeCover: (key) => {
      setItems((list) => makeCover(list, key));
    },
    replace: (key, photo) => {
      cancel(key);
      const item = newPhotoItem(newKey(), photo);
      setItems((list) => list.map((candidate) => (candidate.key === key ? item : candidate)));
    },
    reset: (photos) => {
      for (const controller of controllers.current.values()) controller.abort();
      controllers.current.clear();
      setItems(photoItemsFromMedia(photos));
    },
  };
}
