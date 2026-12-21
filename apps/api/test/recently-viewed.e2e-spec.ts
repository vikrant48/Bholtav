// Integration test: needs the PostgreSQL and Redis from docker-compose.yml.
import { eq, recentlyViewed, sql } from '@bholtav/db';
import {
  type AuthSession,
  ListingErrorCode,
  RECENTLY_VIEWED_LIMIT,
  type RecentlyViewedList,
} from '@bholtav/validation';
import { authHeader, MeHarness } from './support/me-harness.js';

const harness = new MeHarness('recently-viewed-test', '83300');
let seller: AuthSession;

beforeAll(async () => {
  await harness.start();
  seller = await harness.signIn();
});

afterAll(async () => {
  await harness.stop();
});

const record = (session: AuthSession, listingId: string) =>
  harness.app.inject({
    method: 'POST',
    url: '/v1/me/recently-viewed',
    headers: authHeader(session),
    payload: { listingId },
  });

async function list(session: AuthSession): Promise<RecentlyViewedList> {
  const response = await harness.app.inject({
    method: 'GET',
    url: '/v1/me/recently-viewed',
    headers: authHeader(session),
  });
  expect(response.statusCode, response.body).toBe(200);
  expect(response.headers['cache-control']).toBe('private, no-store');
  return response.json<RecentlyViewedList>();
}

describe('/v1/me/recently-viewed', () => {
  it('needs a signed-in user', async () => {
    const response = await harness.app.inject({ method: 'GET', url: '/v1/me/recently-viewed' });
    expect(response.statusCode).toBe(401);
  });

  it('records views newest first, moves a viewed listing back to the top', async () => {
    const viewer = await harness.signIn();
    const first = await harness.listing(seller.user.id, { title: 'First phone' });
    const second = await harness.listing(seller.user.id, { title: 'Second phone', status: 'sold' });
    expect((await record(viewer, first.id)).statusCode).toBe(204);
    expect((await record(viewer, second.id)).statusCode).toBe(204);
    expect((await list(viewer)).items.map((item) => item.listing.id)).toEqual([
      second.id,
      first.id,
    ]);

    expect((await record(viewer, first.id)).statusCode).toBe(204);
    const items = (await list(viewer)).items;
    expect(items.map((item) => item.listing.id)).toEqual([first.id, second.id]);
    expect(items[1]?.listing.status).toBe('sold');
  });

  it('ignores own listings and refuses non-public ones', async () => {
    const viewer = await harness.signIn();
    const own = await harness.listing(viewer.user.id);
    expect((await record(viewer, own.id)).statusCode).toBe(204);
    expect((await list(viewer)).items).toEqual([]);

    const archived = await harness.listing(seller.user.id, { status: 'archived' });
    const response = await record(viewer, archived.id);
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ message: ListingErrorCode.NotFound });

    const invalid = await record(viewer, 'not-a-uuid');
    expect(invalid.statusCode).toBe(400);
  });

  it('leaves out listings that are no longer public and views older than 90 days', async () => {
    const viewer = await harness.signIn();
    const hidden = await harness.listing(seller.user.id);
    const old = await harness.listing(seller.user.id);
    await record(viewer, hidden.id);
    await record(viewer, old.id);
    await harness.setStatus(hidden.id, { status: 'archived' });
    await harness.db.primary
      .update(recentlyViewed)
      .set({ viewedAt: sql`now() - interval '91 days'` })
      .where(eq(recentlyViewed.listingId, old.id));
    expect((await list(viewer)).items).toEqual([]);
  });

  it(`keeps only the newest ${String(RECENTLY_VIEWED_LIMIT)} views`, async () => {
    const viewer = await harness.signIn();
    const ids: string[] = [];
    for (let index = 0; index < RECENTLY_VIEWED_LIMIT + 2; index += 1) {
      const listing = await harness.listing(seller.user.id);
      expect((await record(viewer, listing.id)).statusCode).toBe(204);
      ids.push(listing.id);
    }
    const rows = await harness.db.primary
      .select({ listingId: recentlyViewed.listingId })
      .from(recentlyViewed)
      .where(eq(recentlyViewed.userId, viewer.user.id));
    expect(rows).toHaveLength(RECENTLY_VIEWED_LIMIT);
    expect(rows.map((row) => row.listingId)).not.toContain(ids[0]);
    expect(rows.map((row) => row.listingId)).not.toContain(ids[1]);
    expect((await list(viewer)).items[0]?.listing.id).toBe(ids.at(-1));
  });

  it('clears the list of the caller only', async () => {
    const viewer = await harness.signIn();
    const other = await harness.signIn();
    const listing = await harness.listing(seller.user.id);
    await record(viewer, listing.id);
    await record(other, listing.id);
    const cleared = await harness.app.inject({
      method: 'DELETE',
      url: '/v1/me/recently-viewed',
      headers: authHeader(viewer),
    });
    expect(cleared.statusCode).toBe(204);
    expect((await list(viewer)).items).toEqual([]);
    expect((await list(other)).items).toHaveLength(1);
  });
});
