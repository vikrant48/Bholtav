import { describe, expect, it } from 'vitest';
import { MediaUploadError, sendWithProgress } from './index.js';
import { fakeXhrFactory } from './testing/fake-xhr.js';

describe('sendWithProgress', () => {
  it('sends the body with its headers and reports progress', async () => {
    const createXhr = fakeXhrFactory(200);
    const progress: number[] = [];
    const body = new Blob(['video bytes']);

    const result = await sendWithProgress('https://upload.test/x', {
      method: 'PUT',
      body,
      headers: { 'Content-Type': 'video/mp4' },
      onProgress: (fraction) => progress.push(fraction),
      createXhr,
    });

    expect(result).toEqual({ status: 200 });
    const [request] = createXhr.requests;
    expect(request?.method).toBe('PUT');
    expect(request?.url).toBe('https://upload.test/x');
    expect(request?.headers).toEqual({ 'Content-Type': 'video/mp4' });
    expect(request?.body).toBe(body);
    expect(progress).toEqual([0.25, 1, 1]);
  });

  it('resolves with error statuses, without reporting completion', async () => {
    const progress: number[] = [];
    await expect(
      sendWithProgress('https://upload.test/x', {
        method: 'POST',
        body: 'x',
        onProgress: (fraction) => progress.push(fraction),
        createXhr: fakeXhrFactory(503),
      }),
    ).resolves.toEqual({ status: 503 });
    expect(progress).toEqual([0.25, 1]);
  });

  it('turns network errors and timeouts into retriable errors', async () => {
    for (const outcome of ['network-error', 'timeout', 0] as const) {
      const sent = sendWithProgress('https://upload.test/x', {
        method: 'POST',
        body: 'x',
        createXhr: fakeXhrFactory(outcome),
      });
      await expect(sent).rejects.toBeInstanceOf(MediaUploadError);
      await expect(sent).rejects.toMatchObject({ code: 'common.error.network', retriable: true });
    }
  });

  it('aborts the request with the abort reason', async () => {
    const createXhr = fakeXhrFactory('hang');
    const controller = new AbortController();
    const sent = sendWithProgress('https://upload.test/x', {
      method: 'PUT',
      body: 'x',
      createXhr,
      signal: controller.signal,
    });
    controller.abort(new Error('cancelled'));
    await expect(sent).rejects.toThrow('cancelled');
    expect(createXhr.requests[0]?.aborted).toBe(true);
  });

  it('does not start when already aborted', async () => {
    const createXhr = fakeXhrFactory(200);
    const controller = new AbortController();
    controller.abort(new Error('cancelled'));
    await expect(
      sendWithProgress('https://upload.test/x', {
        method: 'PUT',
        body: 'x',
        createXhr,
        signal: controller.signal,
      }),
    ).rejects.toThrow('cancelled');
    expect(createXhr.requests).toHaveLength(0);
  });
});
