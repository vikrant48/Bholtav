import { isAllowedSourceDuration, isAllowedVideoDuration } from './mux-webhook.service.js';

describe('video durations', () => {
  it('accepts 5–10 second listing videos with rounding slack', () => {
    for (const seconds of [4.5, 5, 7.2, 10, 10.5])
      expect(isAllowedVideoDuration(seconds)).toBe(true);
    for (const seconds of [0, 4.4, 10.6, 60]) expect(isAllowedVideoDuration(seconds)).toBe(false);
  });

  it('accepts a source that contains the window and is at most 180 seconds long', () => {
    expect(isAllowedSourceDuration(95, 38.5)).toBe(true);
    // The window may end just after the measured end (encoders round).
    expect(isAllowedSourceDuration(11.8, 12)).toBe(true);
    expect(isAllowedSourceDuration(180.4, 12)).toBe(true);
    expect(isAllowedSourceDuration(20, 38.5)).toBe(false);
    expect(isAllowedSourceDuration(181, 12)).toBe(false);
  });
});
