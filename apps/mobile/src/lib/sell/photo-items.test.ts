import { describe, expect, it } from '@jest/globals';
import { photoMedia } from '@/test-utils/sell-fixtures';
import {
  listedPhotoIds,
  makeCover,
  movePhoto,
  newPhotoItem,
  photoItemsFromMedia,
  photoPreviewUri,
  photosBusy,
  removePhotoItem,
  syncPhotoItems,
  updatePhotoItem,
  wizardPhotos,
} from './photo-items';

const local = { uri: 'file:///new.jpg', width: 1200, height: 900 };

function keys(items: readonly { key: string }[]) {
  return items.map((item) => item.key);
}

describe('photo items', () => {
  const listed = photoItemsFromMedia([photoMedia(1), photoMedia(2), photoMedia(3)]);

  it('reads the listing photos with their state', () => {
    const items = photoItemsFromMedia([
      photoMedia(1),
      photoMedia(2, { status: 'processing', image: null }),
      photoMedia(3, { status: 'failed', failureReason: 'media.processing_failed', image: null }),
    ]);
    expect(items.map((item) => item.state)).toEqual(['ready', 'processing', 'failed']);
    expect(items[2]?.errorCode).toBe('media.processing_failed');
    expect(items[2]?.retriable).toBe(false);
  });

  it('moves a photo left and right, within the list', () => {
    const [first, second, third] = keys(listed);
    expect(keys(movePhoto(listed, second ?? '', -1))).toEqual([second, first, third]);
    expect(keys(movePhoto(listed, second ?? '', 1))).toEqual([first, third, second]);
    expect(keys(movePhoto(listed, first ?? '', -1))).toEqual([first, second, third]);
    expect(keys(movePhoto(listed, third ?? '', 5))).toEqual([first, second, third]);
  });

  it('makes a photo the cover and keeps the order of the others', () => {
    const [first, second, third] = keys(listed);
    expect(keys(makeCover(listed, third ?? ''))).toEqual([third, first, second]);
  });

  it('removes and updates photos', () => {
    const [first, , third] = keys(listed);
    expect(keys(removePhotoItem(listed, listed[1]?.key ?? ''))).toEqual([first, third]);
    const updated = updatePhotoItem(listed, first ?? '', { progress: 0.5 });
    expect(updated[0]?.progress).toBe(0.5);
    expect(updated[1]).toBe(listed[1]);
  });

  it('lists only photos the server knows, in display order', () => {
    const items = [newPhotoItem('local-1', local), ...listed];
    expect(listedPhotoIds(makeCover(items, listed[2]?.key ?? ''))).toEqual([
      photoMedia(3).id,
      photoMedia(1).id,
      photoMedia(2).id,
    ]);
    expect(wizardPhotos(items)).toHaveLength(3);
  });

  it('is busy while a photo waits, uploads or is processed', () => {
    expect(photosBusy(listed)).toBe(false);
    expect(photosBusy([...listed, newPhotoItem('local-1', local)])).toBe(true);
    const failed = updatePhotoItem([newPhotoItem('local-1', local)], 'local-1', {
      state: 'failed',
    });
    expect(photosBusy(failed)).toBe(false);
  });

  it('takes in newer server state and keeps the same list otherwise', () => {
    const items = photoItemsFromMedia([photoMedia(1, { status: 'processing', image: null })]);
    expect(syncPhotoItems(items, [photoMedia(1, { status: 'processing', image: null })])).toBe(
      items,
    );
    const synced = syncPhotoItems(items, [photoMedia(1)]);
    expect(synced[0]?.state).toBe('ready');
    expect(synced[0]?.key).toBe(items[0]?.key);
  });

  it('shows the local file first, else the server image', () => {
    expect(photoPreviewUri(newPhotoItem('local-1', local))).toBe('file:///new.jpg');
    expect(photoPreviewUri(listed[0] ?? newPhotoItem('x', local))).toBe(
      'https://cdn.test/photos/1-medium.webp',
    );
  });
});
