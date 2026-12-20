import { describe, expect, it, vi } from 'vitest';
import { MediaUploadError, retryUpload } from './index.js';

describe('retryUpload', () => {
  it('returns the first success', async () => {
    const fn = vi.fn((attempt: number) => Promise.resolve(`ok ${String(attempt)}`));
    await expect(retryUpload(fn)).resolves.toBe('ok 1');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('tries again after retriable errors, waiting longer each time', async () => {
    vi.useFakeTimers();
    try {
      const fn = vi.fn((attempt: number) =>
        attempt < 3
          ? Promise.reject(new MediaUploadError('common.error.network', true))
          : Promise.resolve('uploaded'),
      );
      const result = retryUpload(fn, { attempts: 3, baseDelayMs: 1000 });
      await vi.advanceTimersByTimeAsync(999);
      expect(fn).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fn).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1999);
      expect(fn).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      await expect(result).resolves.toBe('uploaded');
      expect(fn.mock.calls.map(([attempt]) => attempt)).toEqual([1, 2, 3]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up after the last attempt with its error', async () => {
    const fn = vi.fn(() => Promise.reject(new MediaUploadError('media.upload_missing', true)));
    await expect(retryUpload(fn, { attempts: 2, baseDelayMs: 0 })).rejects.toMatchObject({
      code: 'media.upload_missing',
    });
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('does not retry errors about the file, or other errors', async () => {
    const refused = vi.fn(() => Promise.reject(new MediaUploadError('media.unsupported_type')));
    await expect(retryUpload(refused, { baseDelayMs: 0 })).rejects.toMatchObject({
      code: 'media.unsupported_type',
    });
    expect(refused).toHaveBeenCalledTimes(1);

    const bug = vi.fn(() => Promise.reject(new TypeError('boom')));
    await expect(retryUpload(bug, { baseDelayMs: 0 })).rejects.toThrow('boom');
    expect(bug).toHaveBeenCalledTimes(1);
  });

  it('stops waiting when aborted', async () => {
    const controller = new AbortController();
    const fn = vi.fn(() => Promise.reject(new MediaUploadError('common.error.network', true)));
    const result = retryUpload(fn, { baseDelayMs: 60_000, signal: controller.signal });
    await vi.waitFor(() => {
      expect(fn).toHaveBeenCalledTimes(1);
    });
    controller.abort(new Error('cancelled'));
    await expect(result).rejects.toThrow('cancelled');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('does not start when already aborted', async () => {
    const controller = new AbortController();
    controller.abort(new Error('cancelled'));
    const fn = vi.fn(() => Promise.resolve('never'));
    await expect(retryUpload(fn, { signal: controller.signal })).rejects.toThrow('cancelled');
    expect(fn).not.toHaveBeenCalled();
  });
});
