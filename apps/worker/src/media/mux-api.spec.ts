import { MuxHttpApi, MuxRequestError } from './mux-api.js';

function fakeFetch(status: number) {
  const calls: { url: string; method: string; authorization: string }[] = [];
  const fetchFn = vi.fn((url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: url instanceof Request ? url.url : url.toString(),
      method: init?.method ?? 'GET',
      authorization: new Headers(init?.headers).get('authorization') ?? '',
    });
    return Promise.resolve(new Response(null, { status }));
  });
  return { calls, api: new MuxHttpApi('token-id', 'token-secret', fetchFn) };
}

describe('MuxHttpApi', () => {
  it('deletes assets with basic auth', async () => {
    const { calls, api } = fakeFetch(204);
    await api.deleteAsset('asset/1');
    expect(calls).toEqual([
      {
        url: 'https://api.mux.com/video/v1/assets/asset%2F1',
        method: 'DELETE',
        authorization: `Basic ${Buffer.from('token-id:token-secret').toString('base64')}`,
      },
    ]);
  });

  it('treats an asset already gone as deleted', async () => {
    await expect(fakeFetch(404).api.deleteAsset('a')).resolves.toBeUndefined();
  });

  it('fails on other errors so the job is retried', async () => {
    await expect(fakeFetch(500).api.deleteAsset('a')).rejects.toThrow(/HTTP 500/);
    await expect(fakeFetch(401).api.cancelUpload('u')).rejects.toThrow(/HTTP 401/);
  });

  it('cancels uploads, accepting ones that are no longer waiting', async () => {
    const { calls, api } = fakeFetch(200);
    await api.cancelUpload('up1');
    expect(calls[0]).toMatchObject({
      url: 'https://api.mux.com/video/v1/uploads/up1/cancel',
      method: 'PUT',
    });
    for (const status of [400, 404, 409, 422]) {
      await expect(fakeFetch(status).api.cancelUpload('u')).resolves.toBeUndefined();
    }
  });
});

describe('MuxHttpApi.createClip', () => {
  function clipFetch(response: Response) {
    const requests: { url: string; method: string; body: unknown; contentType: string }[] = [];
    const fetchFn = vi.fn((url: string | URL | Request, init?: RequestInit) => {
      requests.push({
        url: url instanceof Request ? url.url : url.toString(),
        method: init?.method ?? 'GET',
        body: JSON.parse(typeof init?.body === 'string' ? init.body : 'null') as unknown,
        contentType: new Headers(init?.headers).get('content-type') ?? '',
      });
      return Promise.resolve(response);
    });
    return { requests, api: new MuxHttpApi('token-id', 'token-secret', fetchFn) };
  }

  const input = {
    sourceAssetId: 'source1',
    startSeconds: 12.5,
    endSeconds: 20,
    passthrough: '0193b3a0-7c1e-7d2a-9f00-123456789abc',
  };

  it('creates a public clip asset of the window, tagged with the media ID', async () => {
    const { requests, api } = clipFetch(Response.json({ data: { id: 'clip1' } }, { status: 201 }));
    await expect(api.createClip(input)).resolves.toEqual({ assetId: 'clip1' });
    expect(requests).toEqual([
      {
        url: 'https://api.mux.com/video/v1/assets',
        method: 'POST',
        contentType: 'application/json',
        body: {
          input: [{ url: 'mux://assets/source1', start_time: 12.5, end_time: 20 }],
          playback_policy: ['public'],
          video_quality: 'basic',
          passthrough: input.passthrough,
        },
      },
    ]);
  });

  it('tells permanent refusals from errors worth retrying', async () => {
    const refused = clipFetch(new Response(null, { status: 400 })).api.createClip(input);
    await expect(refused).rejects.toBeInstanceOf(MuxRequestError);
    await expect(refused).rejects.toMatchObject({ status: 400, permanent: true });
    for (const status of [429, 500, 503]) {
      await expect(
        clipFetch(new Response(null, { status })).api.createClip(input),
      ).rejects.toMatchObject({ status, permanent: false });
    }
  });

  it('fails when Mux returns no asset ID', async () => {
    await expect(clipFetch(Response.json({ data: {} })).api.createClip(input)).rejects.toThrow(
      /no asset ID/,
    );
  });
});
