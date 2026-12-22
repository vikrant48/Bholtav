// Integration test: needs the PostgreSQL and Redis from docker-compose.yml.
import { and, eq, favorites } from '@bholtav/db';
import {
  type AuthSession,
  FavoriteErrorCode,
  type FavoritesPage,
  type FavoriteStatus,
  ListingErrorCode,
} from '@bholtav/validation';
import { authHeader, MeHarness } from './support/me-harness.js';

const harness = new MeHarness('favorites-test', '83100');
let buyer: AuthSession;
let seller: AuthSession;

beforeAll(async () => {
  await harness.start();
  buyer = await harness.signIn();
  seller = await harness.signIn();
});

afterAll(async () => {
  await harness.stop();
});

const save = (session: AuthSession, listingId: string) =>
  harness.app.inject({
    method: 'PUT',
    url: `/v1/me/favorites/${listingId}`,
    headers: authHeader(session),
  });

async function list(session: AuthSession, query = ''): Promise<FavoritesPage> {
  const response = await harness.app.inject({
    method: 'GET',
    url: `/v1/me/favorites${query}`,
    headers: authHeader(session),
  });
  expect(response.statusCode, response.body).toBe(200);
  expect(response.headers['cache-control']).toBe('private, no-store');
  return response.json<FavoritesPage>();
}

describe('/v1/me/favorites', () => {
  it('needs a signed-in user', async () => {
    const response = await harness.app.inject({ method: 'GET', url: '/v1/me/favorites' });
    expect(response.statusCode).toBe(401);
  });

  it('saves a live listing once, lists it and removes it', async () => {
    const listing = await harness.listing(seller.user.id, { title: 'Pixel 7 phone' });
    expect((await save(buyer, listing.id)).statusCode).toBe(204);
    expect((await save(buyer, listing.id)).statusCode).toBe(204);

    const page = await list(buyer);
    const item = page.items.find((favorite) => favorite.listing.id === listing.id);
    expect(item).toMatchObject({
      listing: { id: listing.id, title: 'Pixel 7 phone', status: 'active', pricePaise: 1_500_000 },
      priceAtSavePaise: 1_500_000,
      priceDropped: false,
    });
    // Never private fields.
    expect(JSON.stringify(item)).not.toMatch(/minPrice|"location"|"phone"/);

    const status = await harness.app.inject({
      method: 'GET',
      url: `/v1/me/favorites/status?ids=${listing.id}`,
      headers: authHeader(buyer),
    });
    expect(status.json<FavoriteStatus>()).toEqual({ savedIds: [listing.id] });
    // Another user's view of the same listing.
    const others = await harness.app.inject({
      method: 'GET',
      url: `/v1/me/favorites/status?ids=${listing.id}`,
      headers: authHeader(seller),
    });
    expect(others.json<FavoriteStatus>()).toEqual({ savedIds: [] });

    const removed = await harness.app.inject({
      method: 'DELETE',
      url: `/v1/me/favorites/${listing.id}`,
      headers: authHeader(buyer),
    });
    expect(removed.statusCode).toBe(204);
    expect((await list(buyer)).items.some((f) => f.listing.id === listing.id)).toBe(false);
  });

  it('refuses own, missing and non-live listings', async () => {
    const own = await harness.listing(buyer.user.id);
    const ownResponse = await save(buyer, own.id);
    expect(ownResponse.statusCode).toBe(409);
    expect(ownResponse.json()).toMatchObject({ message: FavoriteErrorCode.OwnListing });

    const archived = await harness.listing(seller.user.id, { status: 'archived' });
    const archivedResponse = await save(buyer, archived.id);
    expect(archivedResponse.statusCode).toBe(404);
    expect(archivedResponse.json()).toMatchObject({ message: ListingErrorCode.NotFound });

    const missing = await save(buyer, '0193f1a2-0000-7000-8000-00000000dead');
    expect(missing.statusCode).toBe(404);
  });

  it('flags a price drop and shows a listing that went away as unavailable', async () => {
    const listing = await harness.listing(seller.user.id, { title: 'Redmi Note phone' });
    expect((await save(buyer, listing.id)).statusCode).toBe(204);
    await harness.setStatus(listing.id, { pricePaise: 1_200_000 });
    let item = (await list(buyer)).items.find((favorite) => favorite.listing.id === listing.id);
    expect(item).toMatchObject({ priceDropped: true, priceAtSavePaise: 1_500_000 });

    await harness.setStatus(listing.id, { status: 'archived' });
    item = (await list(buyer)).items.find((favorite) => favorite.listing.id === listing.id);
    expect(item?.listing).toEqual({
      id: listing.id,
      title: 'Redmi Note phone',
      status: 'unavailable',
      pricePaise: null,
      openToOffers: null,
      condition: null,
      coverPhoto: null,
      locality: null,
      publishedAt: null,
    });
    expect(item?.priceDropped).toBe(false);
  });

  it('pages with a cursor, newest first', async () => {
    const reader = await harness.signIn();
    const saved: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const listing = await harness.listing(seller.user.id);
      expect((await save(reader, listing.id)).statusCode).toBe(204);
      saved.push(listing.id);
    }
    const first = await list(reader, '?limit=2');
    expect(first.items.map((item) => item.listing.id)).toEqual([saved[2], saved[1]]);
    expect(first.nextCursor).not.toBeNull();
    const second = await list(reader, `?limit=2&cursor=${String(first.nextCursor)}`);
    expect(second.items.map((item) => item.listing.id)).toEqual([saved[0]]);
    expect(second.nextCursor).toBeNull();

    const bad = await harness.app.inject({
      method: 'GET',
      url: '/v1/me/favorites?cursor=bad',
      headers: authHeader(reader),
    });
    expect(bad.statusCode).toBe(400);
  });

  it('keeps the price at save when saved again', async () => {
    const listing = await harness.listing(seller.user.id);
    expect((await save(buyer, listing.id)).statusCode).toBe(204);
    await harness.setStatus(listing.id, { pricePaise: 900_000 });
    expect((await save(buyer, listing.id)).statusCode).toBe(204);
    const [row] = await harness.db.primary
      .select()
      .from(favorites)
      .where(and(eq(favorites.userId, buyer.user.id), eq(favorites.listingId, listing.id)));
    expect(row?.priceAtSavePaise).toBe(1_500_000);
  });
});
