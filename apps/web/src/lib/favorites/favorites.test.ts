import { createApiClient } from '@bholtav/api-client';
import { MAX_FAVORITE_STATUS_IDS } from '@bholtav/validation';
import { describe, expect, it } from 'vitest';
import { apiError, BASE_URL, fakeApi } from '@/test-utils/fake-api';
import { fetchSavedIds, setFavorite, statusChunks } from './favorites';

function id(n: number): string {
  return `0193b3a0-7c1e-7d2a-9f00-${n.toString(16).padStart(12, '0')}`;
}

describe('statusChunks', () => {
  it('drops duplicates and splits into chunks the API accepts', () => {
    const ids = Array.from({ length: MAX_FAVORITE_STATUS_IDS + 5 }, (_, n) => id(n));
    const chunks = statusChunks([...ids, id(0)]);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toHaveLength(MAX_FAVORITE_STATUS_IDS);
    expect(chunks[1]).toHaveLength(5);
  });
});

describe('fetchSavedIds', () => {
  it('asks once per chunk and joins the answers', async () => {
    const api = fakeApi({
      'GET /v1/me/favorites/status': (request) => {
        const ids = (new URL(request.url).searchParams.get('ids') ?? '').split(',');
        return Response.json({
          savedIds: ids.filter((value) => value === id(1) || value === id(60)),
        });
      },
    });
    const client = createApiClient({ baseUrl: BASE_URL, fetch: api.fetch });
    const ids = Array.from({ length: 70 }, (_, n) => id(n));
    const saved = await fetchSavedIds(client, ids);
    expect(saved).toEqual(new Set([id(1), id(60)]));
    expect(api.callsTo('GET', '/v1/me/favorites/status')).toHaveLength(2);
  });

  it('returns null when a request fails', async () => {
    const api = fakeApi({ 'GET /v1/me/favorites/status': () => apiError(500, 'internal') });
    const client = createApiClient({ baseUrl: BASE_URL, fetch: api.fetch });
    expect(await fetchSavedIds(client, [id(1)])).toBeNull();
  });
});

describe('setFavorite', () => {
  it('saves with PUT and removes with DELETE', async () => {
    const api = fakeApi({
      [`PUT /v1/me/favorites/${id(1)}`]: () => new Response(null, { status: 204 }),
      [`DELETE /v1/me/favorites/${id(1)}`]: () => new Response(null, { status: 204 }),
    });
    const client = createApiClient({ baseUrl: BASE_URL, fetch: api.fetch });
    expect(await setFavorite(client, id(1), true)).toEqual({ ok: true });
    expect(await setFavorite(client, id(1), false)).toEqual({ ok: true });
    expect(api.calls.map((call) => call.method)).toEqual(['PUT', 'DELETE']);
  });

  it('reports the error code', async () => {
    const api = fakeApi({
      [`PUT /v1/me/favorites/${id(1)}`]: () => apiError(409, 'favorite.limit_reached'),
    });
    const client = createApiClient({ baseUrl: BASE_URL, fetch: api.fetch });
    expect(await setFavorite(client, id(1), true)).toEqual({
      ok: false,
      key: 'favorite.limit_reached',
    });
  });
});
