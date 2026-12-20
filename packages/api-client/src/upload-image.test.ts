import { describe, expect, it, vi } from 'vitest';
import { createApiClient, type Media, MediaUploadError, uploadImage } from './index.js';
import { fakeXhrFactory, type FakeXhrOutcome } from './testing/fake-xhr.js';

const ID = '0193b3a0-7c1e-7d2a-9f00-123456789abc';

function media(overrides: Partial<Media> = {}): Media {
  return {
    id: ID,
    purpose: 'avatar',
    status: 'pending_upload',
    failureReason: null,
    image: null,
    video: null,
    createdAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

const readyImage = {
  width: 600,
  height: 600,
  variants: {
    thumb: { url: 'https://cdn.test/images/x/thumb.webp', width: 96, height: 96 },
    medium: { url: 'https://cdn.test/images/x/medium.webp', width: 256, height: 256 },
    large: { url: 'https://cdn.test/images/x/large.webp', width: 512, height: 512 },
  },
};

const file = {
  contentType: 'image/jpeg',
  byteSize: 1234,
  append: (form: FormData, name: string) => {
    form.append(name, new Blob(['jpeg bytes'], { type: 'image/jpeg' }));
  },
};

/** Fake API (Request objects) + fake storage (XMLHttpRequest). */
function setup(statuses: Media[], storage: FakeXhrOutcome = 204, createStatus = 201) {
  const apiCalls: string[] = [];
  let polls = 0;
  const apiFetch = vi.fn<typeof fetch>((input) => {
    const request = input as Request;
    const path = new URL(request.url).pathname;
    apiCalls.push(`${request.method} ${path}`);
    if (path === '/v1/media/uploads') {
      if (createStatus === 0) return Promise.reject(new TypeError('Failed to fetch'));
      if (createStatus >= 500) {
        return Promise.resolve(
          Response.json({ statusCode: 503, message: 'common.error.unexpected' }, { status: 503 }),
        );
      }
      if (createStatus !== 201) {
        return Promise.resolve(
          Response.json(
            {
              statusCode: 400,
              error: 'Bad Request',
              message: 'validation.failed',
              issues: [{ path: ['byteSize'], message: 'validation.media.too_large' }],
            },
            { status: createStatus },
          ),
        );
      }
      return Promise.resolve(
        Response.json(
          {
            media: media(),
            upload: {
              method: 'POST',
              url: 'https://storage.test/bucket',
              fields: { key: `uploads/${ID}`, 'Content-Type': 'image/jpeg', Policy: 'p' },
              expiresAt: '2026-12-20T00:10:00.000Z',
            },
          },
          { status: 201 },
        ),
      );
    }
    if (path.endsWith('/complete'))
      return Promise.resolve(Response.json(media({ status: 'processing' })));
    const next = statuses[Math.min(polls, statuses.length - 1)];
    polls += 1;
    return Promise.resolve(Response.json(next));
  });
  const createXhr = fakeXhrFactory(storage);
  const client = createApiClient({ baseUrl: 'http://api.test', fetch: apiFetch });
  return { client, apiCalls, createXhr };
}

describe('uploadImage', () => {
  it('uploads to storage, completes, and waits until the image is ready', async () => {
    const ready = media({ status: 'ready', image: readyImage });
    const { client, apiCalls, createXhr } = setup([media({ status: 'processing' }), ready]);
    const progress: number[] = [];

    const result = await uploadImage({
      client,
      purpose: 'avatar',
      file,
      createXhr,
      onProgress: (fraction) => progress.push(fraction),
      pollIntervalMs: 1,
    });

    expect(result).toEqual(ready);
    expect(apiCalls).toEqual([
      'POST /v1/media/uploads',
      `POST /v1/media/${ID}/complete`,
      `GET /v1/media/${ID}`,
      `GET /v1/media/${ID}`,
    ]);
    const [request] = createXhr.requests;
    expect(request?.method).toBe('POST');
    expect(request?.url).toBe('https://storage.test/bucket');
    const form = request?.body as FormData;
    // Presigned fields first, the file last.
    expect([...form.keys()]).toEqual(['key', 'Content-Type', 'Policy', 'file']);
    expect(progress).toEqual([0.25, 1, 1]);
  });

  it('reports the reason a processed image failed', async () => {
    const { client, createXhr } = setup([
      media({ status: 'failed', failureReason: 'media.unsupported_type' }),
    ]);
    const upload = uploadImage({ client, purpose: 'avatar', file, createXhr, pollIntervalMs: 1 });
    await expect(upload).rejects.toThrow(MediaUploadError);
    await expect(upload).rejects.toMatchObject({
      code: 'media.unsupported_type',
      retriable: false,
    });
  });

  it('reports the validation code when the API refuses the file', async () => {
    const { client, createXhr } = setup([], 204, 400);
    await expect(uploadImage({ client, purpose: 'avatar', file, createXhr })).rejects.toMatchObject(
      { code: 'validation.media.too_large', retriable: false },
    );
    expect(createXhr.requests).toHaveLength(0);
  });

  it('fails, retriably, when storage refuses the file or cannot be reached', async () => {
    const refused = setup([], 403);
    await expect(
      uploadImage({
        client: refused.client,
        purpose: 'avatar',
        file,
        createXhr: refused.createXhr,
      }),
    ).rejects.toMatchObject({ code: 'media.upload_missing', retriable: true });
    expect(refused.apiCalls).toEqual(['POST /v1/media/uploads']);

    const offline = setup([], 'network-error');
    await expect(
      uploadImage({
        client: offline.client,
        purpose: 'avatar',
        file,
        createXhr: offline.createXhr,
      }),
    ).rejects.toMatchObject({ code: 'common.error.network', retriable: true });
  });

  it('marks network and server errors of the API as retriable', async () => {
    const offline = setup([], 204, 0);
    await expect(
      uploadImage({
        client: offline.client,
        purpose: 'avatar',
        file,
        createXhr: offline.createXhr,
      }),
    ).rejects.toMatchObject({ code: 'common.error.network', retriable: true });

    const down = setup([], 204, 503);
    await expect(
      uploadImage({ client: down.client, purpose: 'avatar', file, createXhr: down.createXhr }),
    ).rejects.toMatchObject({ code: 'common.error.unexpected', retriable: true });
  });

  it('stops when aborted, with the abort reason', async () => {
    const { client } = setup([]);
    const hanging = fakeXhrFactory('hang');
    const controller = new AbortController();
    const upload = uploadImage({
      client,
      purpose: 'avatar',
      file,
      createXhr: hanging,
      signal: controller.signal,
    });
    await vi.waitFor(() => {
      expect(hanging.requests).toHaveLength(1);
    });
    controller.abort(new Error('cancelled'));
    await expect(upload).rejects.toThrow('cancelled');
    expect(hanging.requests[0]?.aborted).toBe(true);
  });

  it('gives up when processing takes too long', async () => {
    const { client, createXhr } = setup([media({ status: 'processing' })]);
    await expect(
      uploadImage({
        client,
        purpose: 'avatar',
        file,
        createXhr,
        pollIntervalMs: 1,
        timeoutMs: 20,
      }),
    ).rejects.toMatchObject({ code: 'media.processing_failed' });
  });
});
