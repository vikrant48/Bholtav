// Integration test: needs the PostgreSQL and Redis from docker-compose.yml. The percolator index
// and the alerts are the worker's (tested there); here only the API side and its outbox events.
import { and, eq, outboxEvents, savedSearches, savedSearchMatches } from '@bholtav/db';
import {
  type AuthSession,
  MAX_SAVED_SEARCHES_PER_USER,
  type SavedSearch,
  SavedSearchErrorCode,
  type SavedSearchList,
  type ValidationErrorResponse,
} from '@bholtav/validation';
import { authHeader, MeHarness } from './support/me-harness.js';

const harness = new MeHarness('saved-searches-test', '83200');
let user: AuthSession;

beforeAll(async () => {
  await harness.start();
  user = await harness.signIn();
});

afterAll(async () => {
  await harness.stop();
});

const create = (session: AuthSession, payload: Record<string, unknown>) =>
  harness.app.inject({
    method: 'POST',
    url: '/v1/me/saved-searches',
    headers: authHeader(session),
    payload,
  });

async function list(session: AuthSession): Promise<SavedSearchList> {
  const response = await harness.app.inject({
    method: 'GET',
    url: '/v1/me/saved-searches',
    headers: authHeader(session),
  });
  expect(response.statusCode, response.body).toBe(200);
  expect(response.headers['cache-control']).toBe('private, no-store');
  return response.json<SavedSearchList>();
}

async function eventsOf(id: string): Promise<string[]> {
  const rows = await harness.db.primary
    .select({ type: outboxEvents.eventType })
    .from(outboxEvents)
    .where(and(eq(outboxEvents.aggregateType, 'saved_search'), eq(outboxEvents.aggregateId, id)))
    .orderBy(outboxEvents.createdAt);
  return rows.map((row) => row.type);
}

describe('/v1/me/saved-searches', () => {
  it('needs a signed-in user', async () => {
    const response = await harness.app.inject({ method: 'GET', url: '/v1/me/saved-searches' });
    expect(response.statusCode).toBe(401);
  });

  it('saves a search with resolved match filters and an outbox event', async () => {
    const response = await create(user, {
      name: 'Phones near me',
      params: {
        q: 'samsung',
        category: 'saved-searches-test-mobiles',
        priceMax: '2000000',
        lat: '19.13642',
        lng: '72.82961',
        radiusKm: '10',
        sort: 'newest',
        cursor: 'ignored-cursor',
        limit: '40',
      },
    });
    expect(response.statusCode, response.body).toBe(201);
    const saved = response.json<SavedSearch>();
    expect(saved).toMatchObject({ name: 'Phones near me', alertsEnabled: true, newMatchCount: 0 });
    expect(saved.params).not.toHaveProperty('cursor');
    expect(saved.params).not.toHaveProperty('limit');
    expect(saved.params).toMatchObject({ q: 'samsung', sort: 'newest' });

    const [row] = await harness.db.primary
      .select()
      .from(savedSearches)
      .where(eq(savedSearches.id, saved.id));
    expect(row?.searchParams).toMatchObject({
      text: 'samsung',
      categoryId: harness.categoryId,
      priceMax: 2_000_000,
      radiusKm: 10,
    });
    // The position is rounded like a search (~1 km), never stored exactly.
    expect(row?.searchParams).not.toHaveProperty('sort');
    expect(JSON.stringify(row?.searchParams)).not.toContain('19.13642');
    expect(row?.paramsHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await eventsOf(saved.id)).toEqual(['saved_search.created']);

    const duplicate = await create(user, { name: 'Again', params: saved.params });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toMatchObject({ message: SavedSearchErrorCode.Duplicate });
  });

  it('reports invalid filters at params.<name>', async () => {
    const response = await create(user, { name: 'Bad', params: { priceMin: 'lots' } });
    expect(response.statusCode).toBe(400);
    const body = response.json<ValidationErrorResponse>();
    expect(body.issues.some((issue) => issue.path.join('.') === 'params.priceMin')).toBe(true);

    const unknownCategory = await create(user, { name: 'Bad', params: { category: 'no-such' } });
    expect(unknownCategory.statusCode).toBe(400);
  });

  it('renames, toggles alerts, marks seen and deletes; other users get 404', async () => {
    const created = (
      await create(user, { name: 'Tables', params: { q: 'table' } })
    ).json<SavedSearch>();
    const url = `/v1/me/saved-searches/${created.id}`;

    const renamed = await harness.app.inject({
      method: 'PATCH',
      url,
      headers: authHeader(user),
      payload: { name: 'Dining tables' },
    });
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect(renamed.json<SavedSearch>().name).toBe('Dining tables');
    expect(await eventsOf(created.id)).toEqual(['saved_search.created']);

    const off = await harness.app.inject({
      method: 'PATCH',
      url,
      headers: authHeader(user),
      payload: { alertsEnabled: false },
    });
    expect(off.json<SavedSearch>().alertsEnabled).toBe(false);
    expect(await eventsOf(created.id)).toEqual(['saved_search.created', 'saved_search.updated']);

    const empty = await harness.app.inject({
      method: 'PATCH',
      url,
      headers: authHeader(user),
      payload: {},
    });
    expect(empty.statusCode).toBe(400);

    const stranger = await harness.signIn();
    for (const request of [
      { method: 'PATCH' as const, url, payload: { name: 'Mine now' } },
      { method: 'DELETE' as const, url },
      { method: 'POST' as const, url: `${url}/seen` },
    ]) {
      const response = await harness.app.inject({ ...request, headers: authHeader(stranger) });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ message: SavedSearchErrorCode.NotFound });
    }
    expect((await list(stranger)).items).toEqual([]);

    const seen = await harness.app.inject({
      method: 'POST',
      url: `${url}/seen`,
      headers: authHeader(user),
    });
    expect(seen.statusCode).toBe(204);

    const deleted = await harness.app.inject({ method: 'DELETE', url, headers: authHeader(user) });
    expect(deleted.statusCode).toBe(204);
    expect(await eventsOf(created.id)).toEqual([
      'saved_search.created',
      'saved_search.updated',
      'saved_search.deleted',
    ]);
    expect((await list(user)).items.some((item) => item.id === created.id)).toBe(false);
  });

  it('counts new matches of live listings since the search was last opened', async () => {
    const owner = await harness.signIn();
    const seller = await harness.signIn();
    const created = (
      await create(owner, { name: 'Phones', params: { q: 'phone' } })
    ).json<SavedSearch>();
    const live = await harness.listing(seller.user.id);
    const gone = await harness.listing(seller.user.id, { status: 'archived' });
    await harness.db.primary.insert(savedSearchMatches).values([
      { savedSearchId: created.id, listingId: live.id },
      { savedSearchId: created.id, listingId: gone.id },
    ]);
    expect((await list(owner)).items[0]?.newMatchCount).toBe(1);

    await harness.app.inject({
      method: 'POST',
      url: `/v1/me/saved-searches/${created.id}/seen`,
      headers: authHeader(owner),
    });
    expect((await list(owner)).items[0]?.newMatchCount).toBe(0);
  });

  it(`allows at most ${String(MAX_SAVED_SEARCHES_PER_USER)} saved searches`, async () => {
    const owner = await harness.signIn();
    for (let index = 0; index < MAX_SAVED_SEARCHES_PER_USER; index += 1) {
      const response = await create(owner, {
        name: `Search ${String(index)}`,
        params: { q: `item${String(index)}` },
      });
      expect(response.statusCode, response.body).toBe(201);
    }
    const over = await create(owner, { name: 'One more', params: { q: 'overflow' } });
    expect(over.statusCode).toBe(409);
    expect(over.json()).toMatchObject({ message: SavedSearchErrorCode.LimitReached });
    expect((await list(owner)).items).toHaveLength(MAX_SAVED_SEARCHES_PER_USER);
  });
});
