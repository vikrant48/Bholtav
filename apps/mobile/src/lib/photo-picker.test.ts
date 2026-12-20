import { describe, expect, it, jest } from '@jest/globals';
import { photoContentType } from './photo-picker';

jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));

describe('photoContentType', () => {
  it("uses the picker's MIME type", () => {
    expect(photoContentType('file:///x', 'image/png')).toBe('image/png');
  });

  it('guesses from the file name when the picker gives none', () => {
    expect(photoContentType('file:///a/b/IMG_1.JPG', undefined)).toBe('image/jpeg');
    expect(photoContentType('file:///a/b.webp?x=1', null)).toBe('image/webp');
    expect(photoContentType('content://media/42', '')).toBe('application/octet-stream');
  });
});
