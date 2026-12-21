import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makePublicListing, makeSearchResult } from '@/test-utils/search';

vi.mock('server-only', () => ({}));

const incoming = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(incoming.headers),
}));

const { ApiRequestError, apiGet, getPublicListing, getSitemapShards, searchListingsOnServer } =
  await import('./api');
const { publicListingSchema } = await import('@bholtav/validation');

type FetchCall = [URL, RequestInit & { next?: { revalidate?: number } }];

const fetchMock = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>();

beforeEach(() => {
  incoming.headers = new Headers({
    'x-forwarded-for': '203.0.113.7, 10.0.0.2',
    'user-agent': 'TestBrowser/1.0',
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

function lastCall(): FetchCall {
  const call = fetchMock.mock.calls.at(-1);
  if (call === undefined) throw new Error('fetch was not called');
  return call as FetchCall;
}

describe('server API access', () => {
  it('loads a public listing uncached, with the location and the visitor headers', async () => {
    const listing = makePublicListing();
    fetchMock.mockResolvedValue(Response.json(listing));
    await expect(getPublicListing(listing.id, 12.97, 77.59)).resolves.toEqual(listing);
    const [url, init] = lastCall();
    expect(url.toString()).toBe(
      `http://localhost:4000/v1/listings/${listing.id}?lat=12.97&lng=77.59`,
    );
    expect(init.cache).toBe('no-store');
    const sent = new Headers(init.headers);
    expect(sent.get('x-forwarded-for')).toBe('203.0.113.7, 10.0.0.2');
    expect(sent.get('user-agent')).toBe('TestBrowser/1.0');
  });

  it('answers null for 404 and throws with the error code otherwise', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ statusCode: 404, message: 'listing.not_found' }, { status: 404 }),
    );
    await expect(
      apiGet('/v1/listings/x', publicListingSchema, { caching: { kind: 'per-visitor' } }),
    ).resolves.toBeNull();

    fetchMock.mockResolvedValueOnce(
      Response.json({ statusCode: 503, message: 'search.unavailable' }, { status: 503 }),
    );
    const error = await searchListingsOnServer({ q: 'bike' }).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ status: 503, code: 'search.unavailable' });
  });

  it('refuses a body that does not match the schema', async () => {
    fetchMock.mockResolvedValue(Response.json({ items: 'nope' }));
    await expect(searchListingsOnServer({})).rejects.toThrow();
  });

  it('treats an unreachable API as unavailable', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(searchListingsOnServer({})).rejects.toMatchObject({ status: 503 });
  });

  it('caches shared data for a few minutes without visitor headers', async () => {
    fetchMock.mockResolvedValue(Response.json({ shards: [] }));
    await getSitemapShards();
    const [url, init] = lastCall();
    expect(url.pathname).toBe('/v1/seo/sitemap/listings');
    expect(init.next).toEqual({ revalidate: 300 });
    expect(init.cache).toBeUndefined();
    expect(new Headers(init.headers).get('x-forwarded-for')).toBeNull();
  });

  it('sends search parameters as given', async () => {
    fetchMock.mockResolvedValue(Response.json(makeSearchResult()));
    await searchListingsOnServer({ category: 'mobiles', 'attr.brand': 'apple,samsung' });
    const [url] = lastCall();
    expect(url.searchParams.get('category')).toBe('mobiles');
    expect(url.searchParams.get('attr.brand')).toBe('apple,samsung');
  });
});
