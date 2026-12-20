import { describe, expect, it, vi } from 'vitest';
import { createApiClient, type Media, MediaUploadError, uploadVideo } from './index.js';
import { type FakeXhrOutcome, fakeXhrFactory } from './testing/fake-xhr.js';

const ID = '0193b3a0-7c1e-7d2a-9f00-123456789abc';

function media(overrides: Partial<Media> = {}): Media {
  return {
    id: ID,
    purpose: 'listing_video',
    status: 'pending_upload',
    failureReason: null,
    image: null,
    video: null,
    createdAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

const readyVideo = {
  playbackId: 'abc123',
  durationSeconds: 8,
  streamUrl: 'https://stream.mux.test/abc123.m3u8',
  thumbnailUrl: 'https://image.mux.test/abc123/thumbnail.webp',
};

const body = new Blob(['mp4 bytes'], { type: 'video/mp4' });
const file = { contentType: 'video/mp4', byteSize: 9, body };

/** Fake API (Request objects) + fake Mux upload (XMLHttpRequest). */
function setup(statuses: Media[], upload: FakeXhrOutcome = 200, createStatus = 201) {
  const apiCalls: string[] = [];
  const createBodies: unknown[] = [];
  let polls = 0;
  const apiFetch = vi.fn<typeof fetch>(async (input) => {
    const request = input as Request;
    const path = new URL(request.url).pathname;
    apiCalls.push(`${request.method} ${path}`);
    if (path === '/v1/media/uploads') {
      createBodies.push(await request.json());
      if (createStatus !== 201) {
        return Response.json(
          {
            statusCode: createStatus,
            message: createStatus === 503 ? 'media.video_unavailable' : 'validation.invalid',
            ...(createStatus === 400
              ? { issues: [{ path: ['clip'], message: 'validation.media.clip_invalid' }] }
              : {}),
          },
          { status: createStatus },
        );
      }
      return Response.json(
        {
          media: media(),
          upload: {
            method: 'PUT',
            url: 'https://storage.mux.test/upload/xyz',
            expiresAt: '2026-12-20T03:00:00.000Z',
          },
        },
        { status: 201 },
      );
    }
    const next = statuses[Math.min(polls, statuses.length - 1)];
    polls += 1;
    return Response.json(next);
  });
  const createXhr = fakeXhrFactory(upload);
  const client = createApiClient({ baseUrl: 'http://api.test', fetch: apiFetch });
  return { client, apiCalls, createBodies, createXhr };
}

describe('uploadVideo', () => {
  it('asks for the clip, PUTs the file to Mux and waits until the video is ready', async () => {
    const ready = media({ status: 'ready', video: readyVideo });
    const { client, apiCalls, createBodies, createXhr } = setup([
      media({ status: 'pending_upload' }),
      media({ status: 'processing' }),
      ready,
    ]);
    const progress: number[] = [];

    const result = await uploadVideo({
      client,
      file,
      clip: { startSeconds: 4, endSeconds: 12 },
      onProgress: (fraction) => progress.push(fraction),
      createXhr,
      pollIntervalMs: 1,
    });

    expect(result).toEqual(ready);
    expect(createBodies).toEqual([
      {
        purpose: 'listing_video',
        contentType: 'video/mp4',
        byteSize: 9,
        clip: { startSeconds: 4, endSeconds: 12 },
      },
    ]);
    // No "complete" call: Mux tells the server about the upload.
    expect(apiCalls).toEqual([
      'POST /v1/media/uploads',
      `GET /v1/media/${ID}`,
      `GET /v1/media/${ID}`,
      `GET /v1/media/${ID}`,
    ]);
    const [request] = createXhr.requests;
    expect(request?.method).toBe('PUT');
    expect(request?.url).toBe('https://storage.mux.test/upload/xyz');
    expect(request?.headers).toEqual({ 'Content-Type': 'video/mp4' });
    expect(request?.body).toBe(body);
    expect(progress).toEqual([0.25, 1, 1]);
  });

  it('leaves the clip out when none is given', async () => {
    const { client, createBodies, createXhr } = setup([
      media({ status: 'ready', video: readyVideo }),
    ]);
    await uploadVideo({ client, file, createXhr, pollIntervalMs: 1 });
    expect(createBodies).toEqual([
      { purpose: 'listing_video', contentType: 'video/mp4', byteSize: 9 },
    ]);
  });

  it('reports why Mux refused the video', async () => {
    const { client, createXhr } = setup([
      media({ status: 'failed', failureReason: 'media.video_duration_out_of_range' }),
    ]);
    const upload = uploadVideo({ client, file, createXhr, pollIntervalMs: 1 });
    await expect(upload).rejects.toThrow(MediaUploadError);
    await expect(upload).rejects.toMatchObject({
      code: 'media.video_duration_out_of_range',
      retriable: false,
    });
  });

  it('reports refused requests without uploading', async () => {
    const invalid = setup([], 200, 400);
    await expect(
      uploadVideo({ client: invalid.client, file, createXhr: invalid.createXhr }),
    ).rejects.toMatchObject({ code: 'validation.media.clip_invalid', retriable: false });
    expect(invalid.createXhr.requests).toHaveLength(0);

    const unavailable = setup([], 200, 503);
    await expect(
      uploadVideo({ client: unavailable.client, file, createXhr: unavailable.createXhr }),
    ).rejects.toMatchObject({ code: 'media.video_unavailable', retriable: true });
  });

  it('fails retriably when the upload to Mux fails', async () => {
    const refused = setup([], 500);
    await expect(
      uploadVideo({ client: refused.client, file, createXhr: refused.createXhr }),
    ).rejects.toMatchObject({ code: 'media.upload_missing', retriable: true });

    const offline = setup([], 'network-error');
    await expect(
      uploadVideo({ client: offline.client, file, createXhr: offline.createXhr }),
    ).rejects.toMatchObject({ code: 'common.error.network', retriable: true });
  });

  it('gives up when processing takes too long', async () => {
    const { client, createXhr } = setup([media({ status: 'processing' })]);
    await expect(
      uploadVideo({ client, file, createXhr, pollIntervalMs: 1, timeoutMs: 20 }),
    ).rejects.toMatchObject({ code: 'media.processing_failed' });
  });
});
