import { describe, expect, it, vi } from 'vitest';
import { createApiClient, healthGetHealth, type HealthResponse } from './index.js';
import { healthGetHealthOptions } from './react-query.js';

const health: HealthResponse = {
  status: 'ok',
  service: 'api',
  version: '1.2.3',
  uptimeSeconds: 5,
  timestamp: '2026-12-20T00:00:00.000Z',
  checks: {},
};

function fakeFetch(response: Response) {
  return vi.fn<typeof fetch>(() => Promise.resolve(response));
}

describe('createApiClient', () => {
  it('calls the versioned endpoint on the configured origin', async () => {
    const fetchMock = fakeFetch(Response.json(health));
    const client = createApiClient({ baseUrl: 'http://api.test/', fetch: fetchMock });

    const result = await healthGetHealth({ client, throwOnError: true });

    expect(result.data).toEqual(health);
    const request = fetchMock.mock.calls[0]?.[0];
    expect(request).toBeInstanceOf(Request);
    expect((request as Request).url).toBe('http://api.test/v1/health');
    expect((request as Request).method).toBe('GET');
  });

  it('sends the configured default headers', async () => {
    const fetchMock = fakeFetch(Response.json(health));
    const client = createApiClient({
      baseUrl: 'http://api.test',
      fetch: fetchMock,
      headers: { 'Accept-Language': 'hi-IN' },
    });

    await healthGetHealth({ client, throwOnError: true });

    expect((fetchMock.mock.calls[0]?.[0] as Request).headers.get('accept-language')).toBe('hi-IN');
  });

  it('throws on HTTP errors when throwOnError is set', async () => {
    const fetchMock = fakeFetch(Response.json({ message: 'down' }, { status: 503 }));
    const client = createApiClient({ baseUrl: 'http://api.test', fetch: fetchMock });

    await expect(healthGetHealth({ client, throwOnError: true })).rejects.toBeDefined();
  });

  it.each([
    ['relative', '/api'],
    ['no scheme', 'localhost:4000'],
    ['other scheme', 'ftp://api.test'],
    ['empty host', 'http://:4000'],
    ['empty host, no port', 'http://'],
    ['user info', 'http://user:pass@api.test'],
    ['query', 'http://api.test?a=1'],
    ['fragment', 'http://api.test#f'],
    ['query after path', 'http://api.test/api?x'],
    ['whitespace', 'http://api .test'],
    ['version suffix', 'http://localhost:4000/v1'],
    ['version suffix with slash', 'https://api.test/v1/'],
    ['version suffix behind a prefix', 'https://example.test/api/V2'],
  ])('rejects a baseUrl with %s (%s)', (_case, baseUrl) => {
    expect(() => createApiClient({ baseUrl })).toThrow(TypeError);
  });

  it.each([
    ['http://localhost:4000', 'http://localhost:4000'],
    ['https://api.example.com/', 'https://api.example.com'],
    ['http://10.0.2.2:4000', 'http://10.0.2.2:4000'],
    ['http://[::1]:4000', 'http://[::1]:4000'],
    ['https://example.test/api//', 'https://example.test/api'],
  ])('accepts %s', (baseUrl, expected) => {
    expect(createApiClient({ baseUrl }).getConfig().baseUrl).toBe(expected);
  });

  it('keeps a path prefix in front of the versioned path', async () => {
    const fetchMock = fakeFetch(Response.json(health));
    const client = createApiClient({ baseUrl: 'https://example.test/api', fetch: fetchMock });

    await healthGetHealth({ client, throwOnError: true });

    expect((fetchMock.mock.calls[0]?.[0] as Request).url).toBe(
      'https://example.test/api/v1/health',
    );
  });

  it('keeps separate configuration per instance', () => {
    const a = createApiClient({ baseUrl: 'http://a.test' });
    const b = createApiClient({ baseUrl: 'http://b.test' });
    expect(a.getConfig().baseUrl).toBe('http://a.test');
    expect(b.getConfig().baseUrl).toBe('http://b.test');
  });
});

describe('TanStack Query options', () => {
  it('builds a query key that includes the client origin, and a queryFn', () => {
    const fetchMock = fakeFetch(Response.json(health));
    const client = createApiClient({ baseUrl: 'http://api.test', fetch: fetchMock });

    const options = healthGetHealthOptions({ client });

    expect(options.queryKey[0]).toMatchObject({
      _id: 'healthGetHealth',
      baseUrl: 'http://api.test',
    });
    expect(typeof options.queryFn).toBe('function');
  });
});
