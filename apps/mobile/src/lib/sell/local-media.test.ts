import { describe, expect, it } from '@jest/globals';
import { durationSecondsOf, videoContentType } from './local-media';

describe('local media', () => {
  it("uses the picker's video type, or guesses it from the file name", () => {
    expect(videoContentType('file:///a', 'video/mp4')).toBe('video/mp4');
    expect(videoContentType('file:///DCIM/clip.MOV', null)).toBe('video/quicktime');
    expect(videoContentType('file:///clip.webm?x=1', undefined)).toBe('video/webm');
    expect(videoContentType('content://media/9', '')).toBe('application/octet-stream');
  });

  it('turns picker milliseconds into seconds', () => {
    expect(durationSecondsOf(8500)).toBe(8.5);
    expect(durationSecondsOf(null)).toBeNull();
    expect(durationSecondsOf(0)).toBeNull();
  });
});
