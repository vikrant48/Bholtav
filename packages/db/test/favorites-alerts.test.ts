// Integration test: needs the PostgreSQL from docker-compose.yml.
import { createHash } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  categories,
  createDatabase,
  type Database,
  enqueueSavedSearchEvent,
  ensureMonthlyPartitions,
  favorites,
  type Listing,
  listings,
  notifications,
  outboxEvents,
  recentlyViewed,
  SavedSearchOutboxEvent,
  savedSearches,
  savedSearchMatches,
  type NewSavedSearch,
  users,
} from '../src/index.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

let database: TestDatabase;
let db: Database;
let sellerId: string;
let buyerId: string;
let categoryId: string;

const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = createDatabase({ url: database.url, applicationName: 'bholtav-db-favorites-test' });
  const [seller, buyer] = await db.primary
    .insert(users)
    .values([{ phone: '+919700000201' }, { phone: '+919700000202' }])
    .returning();
  if (seller === undefined || buyer === undefined) throw new Error('no users');
  sellerId = seller.id;
  buyerId = buyer.id;
  const [category] = await db.primary
    .insert(categories)
    .values({ slug: 'favorites-test-furniture', name: { en: 'Furniture' } })
    .returning();
  if (category === undefined) throw new Error('no category');
  categoryId = category.id;
});

afterAll(async () => {
  await db.close();
  await database.drop();
});

/** The SQLSTATE of the error a promise rejects with (drizzle wraps the driver error as `cause`). */
async function sqlState(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    const cause = (error as { cause?: { code?: string } }).cause;
    return cause?.code ?? (error as { code?: string }).code;
  }
  return undefined;
}

/** A complete listing moved to `active`, as moderation does. */
async function activeListing(): Promise<Listing> {
  const [row] = await db.primary
    .insert(listings)
    .values({
      sellerId,
      categoryId,
      title: 'Teak wood dining table',
      description: 'Six seater dining table, solid teak, a few light scratches on top.',
      condition: 'good',
      pricePaise: 1_500_000,
      location: { lat: 28.61394, lng: 77.20902 },
    })
    .returning();
  if (row === undefined) throw new Error('no listing');
  const now = new Date();
  await db.primary
    .update(listings)
    .set({ status: 'pending_review', submittedAt: now })
    .where(eq(listings.id, row.id));
  const [active] = await db.primary
    .update(listings)
    .set({
      status: 'active',
      publishedAt: now,
      expiresAt: new Date(now.getTime() + 30 * 24 * 3600_000),
    })
    .where(eq(listings.id, row.id))
    .returning();
  if (active === undefined) throw new Error('not updated');
  return active;
}

function hashOf(params: Record<string, string>): string {
  return createHash('sha256').update(JSON.stringify(params)).digest('hex');
}

function savedSearch(values: Partial<NewSavedSearch> = {}): NewSavedSearch {
  const params = values.params ?? { q: `table ${String(Math.random())}`, sort: 'relevance' };
  return {
    userId: buyerId,
    name: 'Tables',
    params,
    paramsHash: hashOf(params),
    searchParams: { text: params['q'] },
    ...values,
  };
}

describe('favorites', () => {
  it('saves a listing once per user, with the price at save', async () => {
    const listing = await activeListing();
    await db.primary
      .insert(favorites)
      .values({ userId: buyerId, listingId: listing.id, priceAtSavePaise: 1_500_000 });
    expect(
      await sqlState(
        db.primary
          .insert(favorites)
          .values({ userId: buyerId, listingId: listing.id, priceAtSavePaise: 1_500_000 }),
      ),
    ).toBe(UNIQUE_VIOLATION);
    const [row] = await db.primary
      .select()
      .from(favorites)
      .where(eq(favorites.listingId, listing.id));
    expect(row).toMatchObject({
      priceAtSavePaise: 1_500_000,
      lastAlertPricePaise: null,
      lastPriceAlertAt: null,
    });
  });

  it('checks prices and keeps the last alert price and time together', async () => {
    const listing = await activeListing();
    expect(
      await sqlState(
        db.primary
          .insert(favorites)
          .values({ userId: buyerId, listingId: listing.id, priceAtSavePaise: 0 }),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(
        db.primary.insert(favorites).values({
          userId: buyerId,
          listingId: listing.id,
          priceAtSavePaise: 1_500_000,
          lastAlertPricePaise: 1_000_000,
        }),
      ),
    ).toBe(CHECK_VIOLATION);
  });

  it('goes with the listing', async () => {
    const [draft] = await db.primary.insert(listings).values({ sellerId }).returning();
    if (draft === undefined) throw new Error('no draft');
    await db.primary
      .insert(favorites)
      .values({ userId: buyerId, listingId: draft.id, priceAtSavePaise: 100 });
    await db.primary.delete(listings).where(eq(listings.id, draft.id));
    expect(
      await db.primary.select().from(favorites).where(eq(favorites.listingId, draft.id)),
    ).toEqual([]);
  });
});

describe('saved_searches', () => {
  it('stores a search once per user and keeps updated_at current', async () => {
    const values = savedSearch({ params: { q: 'sofa', sort: 'relevance' } });
    const [row] = await db.primary.insert(savedSearches).values(values).returning();
    expect(row).toMatchObject({ alertsEnabled: true, lastAlertedAt: null });
    expect(await sqlState(db.primary.insert(savedSearches).values(values))).toBe(UNIQUE_VIOLATION);
    if (row === undefined) throw new Error('no row');
    await db.primary.execute(sql`SELECT pg_sleep(0.01)`);
    const [updated] = await db.primary
      .update(savedSearches)
      .set({ name: 'Sofas' })
      .where(eq(savedSearches.id, row.id))
      .returning();
    expect(updated?.updatedAt.getTime()).toBeGreaterThan(row.updatedAt.getTime());
  });

  it('checks the name, params and hash', async () => {
    for (const bad of [
      savedSearch({ name: '' }),
      savedSearch({ name: ' padded ' }),
      savedSearch({ name: 'x'.repeat(61) }),
      savedSearch({ paramsHash: 'not-a-hash' }),
    ]) {
      expect(await sqlState(db.primary.insert(savedSearches).values(bad))).toBe(CHECK_VIOLATION);
    }
    expect(
      await sqlState(
        db.primary.execute(
          sql`INSERT INTO saved_searches (user_id, name, params, params_hash, search_params)
              VALUES (${buyerId}, 'Bad', '[]'::jsonb, ${'a'.repeat(64)}, '{}'::jsonb)`,
        ),
      ),
    ).toBe(CHECK_VIOLATION);
  });

  it('records each listing match once and deletes matches with the search', async () => {
    const listing = await activeListing();
    const [search] = await db.primary.insert(savedSearches).values(savedSearch()).returning();
    if (search === undefined) throw new Error('no search');
    await db.primary
      .insert(savedSearchMatches)
      .values({ savedSearchId: search.id, listingId: listing.id });
    const again = await db.primary
      .insert(savedSearchMatches)
      .values({ savedSearchId: search.id, listingId: listing.id })
      .onConflictDoNothing()
      .returning();
    expect(again).toEqual([]);
    await db.primary.delete(savedSearches).where(eq(savedSearches.id, search.id));
    expect(
      await db.primary
        .select()
        .from(savedSearchMatches)
        .where(eq(savedSearchMatches.savedSearchId, search.id)),
    ).toEqual([]);
  });

  it('writes saved_search.* outbox events', async () => {
    const [search] = await db.primary.insert(savedSearches).values(savedSearch()).returning();
    if (search === undefined) throw new Error('no search');
    const eventId = await enqueueSavedSearchEvent(db.primary, SavedSearchOutboxEvent.Created, {
      id: search.id,
      userId: buyerId,
    });
    const [event] = await db.primary
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.id, eventId));
    expect(event).toMatchObject({
      aggregateType: 'saved_search',
      aggregateId: search.id,
      eventType: 'saved_search.created',
      payload: { savedSearchId: search.id, userId: buyerId },
    });
  });
});

describe('recently_viewed', () => {
  it('keeps one row per user and listing', async () => {
    const listing = await activeListing();
    await db.primary.insert(recentlyViewed).values({ userId: buyerId, listingId: listing.id });
    await db.primary
      .insert(recentlyViewed)
      .values({ userId: buyerId, listingId: listing.id, viewedAt: new Date() })
      .onConflictDoUpdate({
        target: [recentlyViewed.userId, recentlyViewed.listingId],
        set: { viewedAt: sql`excluded.viewed_at` },
      });
    const rows = await db.primary
      .select()
      .from(recentlyViewed)
      .where(eq(recentlyViewed.listingId, listing.id));
    expect(rows).toHaveLength(1);
  });

  it('refuses unknown listings', async () => {
    expect(
      await sqlState(
        db.primary
          .insert(recentlyViewed)
          .values({ userId: buyerId, listingId: '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f00' }),
      ),
    ).toBe(FOREIGN_KEY_VIOLATION);
  });
});

describe('notifications', () => {
  it('stores rows in the monthly partition and far-future rows in the default one', async () => {
    const [now] = await db.primary
      .insert(notifications)
      .values({
        userId: buyerId,
        type: 'favorite.price_drop',
        data: { listingId: 'x', listingTitle: 'Table', previousPricePaise: 200, pricePaise: 100 },
      })
      .returning();
    const [future] = await db.primary
      .insert(notifications)
      .values({
        userId: buyerId,
        type: 'favorite.price_drop',
        data: {},
        createdAt: new Date('2099-01-15T00:00:00Z'),
      })
      .returning();
    const { rows } = await db.primary.execute<{ id: string; partition: string }>(
      sql`SELECT id, tableoid::regclass::text AS partition FROM notifications`,
    );
    const month = new Date().toISOString().slice(0, 7).replace('-', '');
    expect(rows.find((row) => row.id === now?.id)?.partition).toBe(`notifications_p${month}`);
    expect(rows.find((row) => row.id === future?.id)?.partition).toBe('notifications_default');
    await db.primary.execute(sql`TRUNCATE notifications_default`);
  });

  it('can be marked read (not append-only)', async () => {
    const [row] = await db.primary
      .insert(notifications)
      .values({ userId: buyerId, type: 'saved_search.new_matches', data: { count: 1 } })
      .returning();
    if (row === undefined) throw new Error('no row');
    const [read] = await db.primary
      .update(notifications)
      .set({ readAt: new Date() })
      .where(eq(notifications.id, row.id))
      .returning();
    expect(read?.readAt).not.toBeNull();
  });

  it('checks the type and data', async () => {
    expect(
      await sqlState(
        db.primary.execute(
          sql`INSERT INTO notifications (user_id, type, data)
              VALUES (${buyerId}, 'chat.message', '{}'::jsonb)`,
        ),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(
        db.primary.execute(
          sql`INSERT INTO notifications (user_id, type, data)
              VALUES (${buyerId}, 'favorite.price_drop', '[]'::jsonb)`,
        ),
      ),
    ).toBe(CHECK_VIOLATION);
  });

  it('has its partitions kept ready by the maintenance helper', async () => {
    expect(await ensureMonthlyPartitions(db.primary, 'notifications', 3)).toEqual({
      created: 0,
      rowsInDefault: false,
    });
  });
});
