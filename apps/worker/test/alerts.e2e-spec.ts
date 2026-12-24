// Integration test: needs the PostgreSQL, Redis and OpenSearch (with analysis-icu) from
// docker-compose.yml. Covers the saved-searches percolator index, matching new listings, the
// batched "new matches" alerts and price-drop alerts (Step 13).
import { createHash, randomUUID } from 'node:crypto';
import {
  and,
  categories,
  type Database,
  eq,
  favorites,
  type Listing,
  listingMedia,
  listings,
  media,
  mediaUploadKey,
  type NewListing,
  notifications,
  type SavedSearch,
  savedSearches,
  savedSearchMatches,
  sql,
  users,
} from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import {
  createSearchClient,
  ensureSavedSearchesAlias,
  type ListingMatchParams,
  savedSearchesAlias,
  type SearchClient,
} from '@bholtav/search';
import { SAVED_SEARCH_ALERTS_QUEUE } from '../src/alerts/alert-queues.js';
import { AlertsRepository } from '../src/alerts/alerts.repository.js';
import { PriceDropAlertsService } from '../src/alerts/price-drop-alerts.service.js';
import { SavedSearchAlertScheduler } from '../src/alerts/saved-search-alert-scheduler.js';
import { SavedSearchAlertsService } from '../src/alerts/saved-search-alerts.service.js';
import { SavedSearchMatchingService } from '../src/alerts/saved-search-matching.service.js';
import type { Env } from '../src/config/env.js';
import type { NotificationDispatcher } from '../src/notifications/notification-dispatcher.service.js';
import { MarketplaceSettingsService } from '../src/offers/marketplace-settings.service.js';
import { QueueService } from '../src/queue/queue.service.js';
import { SavedSearchIndexRepository } from '../src/search/saved-search-index.repository.js';
import { SavedSearchIndexer } from '../src/search/saved-search-indexer.service.js';
import {
  SAVED_SEARCH_INDEXING_QUEUE,
  SavedSearchesIndexGuard,
} from '../src/search/saved-search-indexing.processor.js';
import { SearchRepository } from '../src/search/search.repository.js';
import { openTestDatabase } from './support/test-database.js';
import { dropTestSearchIndices, testEnv } from './support/test-env.js';

let database: TestDatabase;
let db: Database;
let env: Env;
let client: SearchClient;
let queues: QueueService;
let indexer: SavedSearchIndexer;
let matching: SavedSearchMatchingService;
let alerts: SavedSearchAlertsService;
let priceDrops: PriceDropAlertsService;
let alias: string;
let sellerId: string;
let buyerId: string;
let categoryId: string;

const DAY_MS = 24 * 3600_000;
let phoneCounter = 0;

async function user(): Promise<string> {
  phoneCounter += 1;
  const [row] = await db.primary
    .insert(users)
    .values({ phone: `+9198000004${String(phoneCounter).padStart(2, '0')}` })
    .returning();
  if (row === undefined) throw new Error('no user');
  return row.id;
}

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = openTestDatabase(database.url, 'bholtav-worker-alerts-test');
  env = testEnv({ DATABASE_URL: database.url, PRICE_DROP_ALERT_BATCH_SIZE: '10' });
  client = createSearchClient({ url: env.OPENSEARCH_URL });
  queues = new QueueService(env);
  alias = savedSearchesAlias(env.OPENSEARCH_INDEX_PREFIX);
  await ensureSavedSearchesAlias(client, env.OPENSEARCH_INDEX_PREFIX);

  const repository = new AlertsRepository(db);
  const scheduler = new SavedSearchAlertScheduler(queues);
  indexer = new SavedSearchIndexer(client, env, new SavedSearchIndexRepository(db));
  // Step 20: the alert timings come from marketplace_settings (defaults: 60 min, 24 h).
  const settings = new MarketplaceSettingsService(db);
  matching = new SavedSearchMatchingService(
    client,
    env,
    new SearchRepository(db, env),
    repository,
    scheduler,
    new SavedSearchesIndexGuard(client, env, queues),
    settings,
  );
  // Push is covered by notifications.e2e-spec.ts; here only the rows count.
  const dispatcher = {
    notifySaved: () => Promise.resolve(),
  } as unknown as NotificationDispatcher;
  alerts = new SavedSearchAlertsService(settings, repository, scheduler, dispatcher);
  priceDrops = new PriceDropAlertsService(env, repository, dispatcher, settings);

  sellerId = await user();
  buyerId = await user();
  const [category] = await db.primary
    .insert(categories)
    .values({ slug: 'alerts-test-furniture', name: { en: 'Furniture' }, attributeSchema: [] })
    .returning();
  if (category === undefined) throw new Error('no category');
  categoryId = category.id;
});

afterAll(async () => {
  for (const name of [SAVED_SEARCH_ALERTS_QUEUE, SAVED_SEARCH_INDEXING_QUEUE]) {
    await queues.queue(name).obliterate({ force: true });
  }
  await queues.onModuleDestroy();
  await queues.onApplicationShutdown();
  await dropTestSearchIndices(env);
  await client.close();
  await db.close();
  await database.drop();
});

/** A listing taken through draft → review → active, as the API and moderation leave it. */
async function activeListing(values: Partial<NewListing> = {}): Promise<Listing> {
  const [draft] = await db.primary
    .insert(listings)
    .values({
      sellerId,
      categoryId,
      title: 'Teak wood sofa, 3 seater',
      description: 'Solid teak sofa with cushions, used for two years.',
      condition: 'good',
      details: {},
      pricePaise: 1_500_000,
      minPricePaise: 1_200_000,
      location: { lat: 19.13642, lng: 72.82961 },
      locality: 'Andheri West',
      ...values,
    })
    .returning();
  if (draft === undefined) throw new Error('no listing');
  const [photo] = await db.primary
    .insert(media)
    .values({
      ownerId: sellerId,
      purpose: 'listing_photo',
      status: 'ready',
      contentType: 'image/jpeg',
      byteSize: 1000,
      storageKey: mediaUploadKey(randomUUID()),
      width: 800,
      height: 600,
      uploadExpiresAt: new Date(Date.now() + 3600_000),
      processedAt: new Date(),
      variants: {
        thumb: { key: `images/${draft.id}/thumb.webp`, width: 200, height: 150 },
        medium: { key: `images/${draft.id}/medium.webp`, width: 600, height: 450 },
        large: { key: `images/${draft.id}/large.webp`, width: 800, height: 600 },
      },
    })
    .returning();
  if (photo === undefined) throw new Error('no photo');
  await db.primary
    .insert(listingMedia)
    .values({ listingId: draft.id, mediaId: photo.id, position: 0 });
  await db.primary
    .update(listings)
    .set({ status: 'pending_review', submittedAt: new Date() })
    .where(eq(listings.id, draft.id));
  const now = new Date();
  const [active] = await db.primary
    .update(listings)
    .set({ status: 'active', publishedAt: now, expiresAt: new Date(now.getTime() + 30 * DAY_MS) })
    .where(eq(listings.id, draft.id))
    .returning();
  if (active === undefined) throw new Error('not active');
  return active;
}

/** A saved search as the API stores it, indexed into the percolator index. */
async function savedSearch(
  ownerId: string,
  searchParams: ListingMatchParams,
  values: { name?: string; alertsEnabled?: boolean } = {},
): Promise<SavedSearch> {
  const params = { q: randomUUID() };
  const [row] = await db.primary
    .insert(savedSearches)
    .values({
      userId: ownerId,
      name: values.name ?? 'Sofas',
      params,
      paramsHash: createHash('sha256').update(JSON.stringify(params)).digest('hex'),
      searchParams: { ...searchParams },
      alertsEnabled: values.alertsEnabled ?? true,
    })
    .returning();
  if (row === undefined) throw new Error('no saved search');
  await indexer.sync([row.id]);
  await client.indices.refresh({ index: alias });
  return row;
}

async function indexedSearch(id: string): Promise<Record<string, unknown> | undefined> {
  try {
    const response = await client.get({ index: alias, id });
    return response.body._source as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

async function matchesOf(savedSearchId: string) {
  return db.primary
    .select()
    .from(savedSearchMatches)
    .where(eq(savedSearchMatches.savedSearchId, savedSearchId));
}

async function notificationsOf(userId: string) {
  return db.primary.select().from(notifications).where(eq(notifications.userId, userId));
}

async function pendingAlertJobs(savedSearchId: string): Promise<number> {
  const jobs = await queues.queue(SAVED_SEARCH_ALERTS_QUEUE).getJobs(['waiting', 'delayed']);
  return jobs.filter(
    (job) => (job.data as { savedSearchId?: string }).savedSearchId === savedSearchId,
  ).length;
}

describe('SavedSearchIndexer', () => {
  it('indexes saved searches with alerts on and removes them when alerts go off', async () => {
    const search = await savedSearch(buyerId, { categoryId, priceMax: 2_000_000 });
    expect(await indexedSearch(search.id)).toMatchObject({
      savedSearchId: search.id,
      userId: buyerId,
    });

    await db.primary
      .update(savedSearches)
      .set({ alertsEnabled: false })
      .where(eq(savedSearches.id, search.id));
    expect(await indexer.sync([search.id])).toMatchObject({ deleted: 1 });
    expect(await indexedSearch(search.id)).toBeUndefined();

    await db.primary.delete(savedSearches).where(eq(savedSearches.id, search.id));
    expect(await indexer.sync([search.id])).toMatchObject({ indexed: 0 });
  });
});

describe('SavedSearchMatchingService + SavedSearchAlertsService', () => {
  it('matches a new listing once, then sends one batched alert per window', async () => {
    const owner = await user();
    const matchingSearch = await savedSearch(
      owner,
      { categoryId, priceMax: 2_000_000 },
      {
        name: 'Sofas under 20k',
      },
    );
    const tooCheap = await savedSearch(owner, { categoryId, priceMax: 100_000 });
    const sellersOwn = await savedSearch(sellerId, { categoryId });

    const first = await activeListing();
    expect(await matching.match(first.id)).toMatchObject({ skipped: false, scheduled: 1 });
    // A second delivery of the event records nothing new.
    await matching.match(first.id);

    expect(await matchesOf(matchingSearch.id)).toHaveLength(1);
    expect(await matchesOf(tooCheap.id)).toHaveLength(0);
    expect(await matchesOf(sellersOwn.id)).toHaveLength(0);
    expect(await pendingAlertJobs(matchingSearch.id)).toBe(1);

    expect(await alerts.send(matchingSearch.id)).toEqual({ outcome: 'alerted', count: 1 });
    const [alert] = await notificationsOf(owner);
    expect(alert).toMatchObject({
      type: 'saved_search.new_matches',
      readAt: null,
      data: {
        savedSearchId: matchingSearch.id,
        savedSearchName: 'Sofas under 20k',
        count: 1,
        listingIds: [first.id],
        firstListingTitle: 'Teak wood sofa, 3 seater',
      },
    });
    expect((await matchesOf(matchingSearch.id))[0]?.notifiedAt).not.toBeNull();

    // Within the window: collected, and the alert waits for the end of the window.
    const second = await activeListing({ title: 'Leather sofa, 2 seater' });
    const third = await activeListing({ title: 'Recliner sofa' });
    await matching.match(second.id);
    await matching.match(third.id);
    const rescheduled = await alerts.send(matchingSearch.id);
    expect(rescheduled.outcome).toBe('rescheduled');
    expect(await notificationsOf(owner)).toHaveLength(1);

    // A listing that was sold meanwhile is dropped from the alert.
    await db.primary
      .update(listings)
      .set({ status: 'sold', soldAt: new Date() })
      .where(eq(listings.id, third.id));
    await db.primary
      .update(savedSearches)
      .set({ lastAlertedAt: sql`now() - interval '2 hours'` })
      .where(eq(savedSearches.id, matchingSearch.id));
    expect(await alerts.send(matchingSearch.id)).toEqual({ outcome: 'alerted', count: 1 });
    const all = await notificationsOf(owner);
    expect(all).toHaveLength(2);
    expect(all.map((row) => (row.data as { listingIds: string[] }).listingIds)).toContainEqual([
      second.id,
    ]);

    // Nothing left: the next run does nothing.
    expect(await alerts.send(matchingSearch.id)).toMatchObject({ outcome: 'skipped' });
  });

  it('never alerts while alerts are off, nor about matches collected meanwhile', async () => {
    const owner = await user();
    const search = await savedSearch(owner, { categoryId });
    const listing = await activeListing();
    await matching.match(listing.id);
    await db.primary
      .update(savedSearches)
      .set({ alertsEnabled: false })
      .where(eq(savedSearches.id, search.id));

    expect(await alerts.send(search.id)).toMatchObject({
      outcome: 'skipped',
      reason: 'alerts off',
    });
    expect(await notificationsOf(owner)).toHaveLength(0);
    expect((await matchesOf(search.id)).every((match) => match.notifiedAt !== null)).toBe(true);
  });
});

describe('PriceDropAlertsService', () => {
  it('alerts users who saved the listing once per drop and interval', async () => {
    const listing = await activeListing({ pricePaise: 1_500_000, minPricePaise: null });
    const otherBuyer = await user();
    await db.primary.insert(favorites).values([
      { userId: buyerId, listingId: listing.id, priceAtSavePaise: 1_500_000 },
      // Saved at a lower price than the new one: no alert.
      { userId: otherBuyer, listingId: listing.id, priceAtSavePaise: 1_100_000 },
    ]);
    const drop = async (from: number, to: number) => {
      await db.primary.update(listings).set({ pricePaise: to }).where(eq(listings.id, listing.id));
      return priceDrops.handle(listing.id, { previousPricePaise: from, pricePaise: to });
    };
    const priceAlerts = async (userId: string) =>
      (await notificationsOf(userId)).filter((row) => row.type === 'favorite.price_drop');

    expect(await drop(1_500_000, 1_200_000)).toEqual({ skipped: false, checked: 2, alerted: 1 });
    // A retry of the same event is a no-op.
    expect(
      await priceDrops.handle(listing.id, { previousPricePaise: 1_500_000, pricePaise: 1_200_000 }),
    ).toMatchObject({ alerted: 0 });
    const [alert] = await priceAlerts(buyerId);
    expect(alert?.data).toEqual({
      listingId: listing.id,
      listingTitle: 'Teak wood sofa, 3 seater',
      previousPricePaise: 1_500_000,
      pricePaise: 1_200_000,
    });
    expect(await priceAlerts(otherBuyer)).toHaveLength(0);

    // Another drop: now below the other buyer's saved price; the first buyer is within the
    // minimum interval, so no second alert yet.
    expect(await drop(1_200_000, 1_000_000)).toMatchObject({ alerted: 1 });
    expect(await priceAlerts(buyerId)).toHaveLength(1);
    expect((await priceAlerts(otherBuyer))[0]?.data).toMatchObject({
      previousPricePaise: 1_100_000,
      pricePaise: 1_000_000,
    });

    // After the interval, the next drop alerts from the last alerted price.
    await db.primary
      .update(favorites)
      .set({ lastPriceAlertAt: sql`now() - interval '25 hours'` })
      .where(and(eq(favorites.userId, buyerId), eq(favorites.listingId, listing.id)));
    expect(await drop(1_000_000, 900_000)).toMatchObject({ alerted: 1 });
    expect(await priceAlerts(otherBuyer)).toHaveLength(1);
    const latest = (await priceAlerts(buyerId)).map((row) => row.data);
    expect(latest).toContainEqual(
      expect.objectContaining({ previousPricePaise: 1_200_000, pricePaise: 900_000 }),
    );
  });

  it('ignores price rises and listings that can no longer be bought', async () => {
    const listing = await activeListing();
    expect(
      await priceDrops.handle(listing.id, { previousPricePaise: 1_000_000, pricePaise: 1_500_000 }),
    ).toMatchObject({ skipped: true });
    await db.primary
      .update(listings)
      .set({ status: 'sold', soldAt: new Date() })
      .where(eq(listings.id, listing.id));
    expect(
      await priceDrops.handle(listing.id, { previousPricePaise: 1_600_000, pricePaise: 1_500_000 }),
    ).toMatchObject({ skipped: true });
  });
});
