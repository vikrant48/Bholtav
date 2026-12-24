// Integration test: needs the PostgreSQL, Redis and OpenSearch (with analysis-icu) from
// docker-compose.yml. Rebuild the OpenSearch image after pulling: docker compose up -d --build.
import { randomUUID } from 'node:crypto';
import {
  categories,
  type Database,
  eq,
  type Listing,
  listingMedia,
  listings,
  media,
  mediaUploadKey,
  type NewListing,
  users,
} from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import {
  createSearchClient,
  ensureListingsAlias,
  listingsAlias,
  listingsAliasTargets,
  type SearchClient,
} from '@bholtav/search';
import { Redis } from 'ioredis';
import type { Env } from '../src/config/env.js';
import { ListingIndexer } from '../src/search/listing-indexer.service.js';
import {
  ListingReindexService,
  ReindexAlreadyRunningError,
} from '../src/search/listing-reindex.service.js';
import { SearchRepository } from '../src/search/search.repository.js';
import { openTestDatabase } from './support/test-database.js';
import { dropTestSearchIndices, testEnv } from './support/test-env.js';

let database: TestDatabase;
let db: Database;
let env: Env;
let redis: Redis;
let client: SearchClient;
let indexer: ListingIndexer;
let reindexer: ListingReindexService;
let alias: string;
let sellerId: string;
let parentId: string;
let categoryId: string;

const DAY_MS = 24 * 3600_000;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = openTestDatabase(database.url, 'bholtav-worker-search-test');
  env = testEnv({ DATABASE_URL: database.url, SEARCH_REINDEX_BATCH_SIZE: '10' });
  redis = new Redis(env.REDIS_URL, { keyPrefix: env.REDIS_KEY_PREFIX });
  client = createSearchClient({ url: env.OPENSEARCH_URL });
  const repository = new SearchRepository(db, env);
  indexer = new ListingIndexer(client, env, repository);
  reindexer = new ListingReindexService(client, redis, env, repository, indexer);
  alias = listingsAlias(env.OPENSEARCH_INDEX_PREFIX);
  await ensureListingsAlias(client, env.OPENSEARCH_INDEX_PREFIX);

  const [user] = await db.primary.insert(users).values({ phone: '+919800000301' }).returning();
  if (user === undefined) throw new Error('no user');
  sellerId = user.id;
  const [parent] = await db.primary
    .insert(categories)
    .values({
      slug: 'search-test-electronics',
      name: { en: 'Electronics', hi: 'इलेक्ट्रॉनिक्स' },
      attributeSchema: [
        {
          key: 'brand',
          type: 'select',
          label: { en: 'Brand' },
          required: true,
          filterable: true,
          options: [
            { value: 'samsung', label: { en: 'Samsung', hi: 'सैमसंग' } },
            { value: 'apple', label: { en: 'Apple' } },
          ],
        },
      ],
    })
    .returning();
  if (parent === undefined) throw new Error('no category');
  parentId = parent.id;
  const [category] = await db.primary
    .insert(categories)
    .values({
      slug: 'search-test-mobiles',
      name: { en: 'Mobiles' },
      parentId,
      attributeSchema: [
        {
          key: 'ram_gb',
          type: 'integer',
          label: { en: 'RAM (GB)' },
          required: true,
          filterable: true,
        },
      ],
    })
    .returning();
  if (category === undefined) throw new Error('no category');
  categoryId = category.id;
});

afterAll(async () => {
  await dropTestSearchIndices(env);
  await client.close();
  await redis.quit();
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
      title: 'Samsung Galaxy mobile, 8 GB RAM',
      description: 'Used for one year, no scratches, with charger and box.',
      condition: 'good',
      details: { brand: 'samsung', ram_gb: 8 },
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
      ownerId: draft.sellerId,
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

async function indexed(id: string): Promise<Record<string, unknown> | undefined> {
  try {
    const response = await client.get({ index: alias, id });
    return response.body._source as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

async function searchIds(query: Record<string, unknown>): Promise<string[]> {
  await client.indices.refresh({ index: alias });
  const response = await client.search({ index: alias, body: { query, size: 100 } });
  return response.body.hits.hits.map((hit) => hit._id ?? '');
}

describe('ListingIndexer', () => {
  it('indexes an active listing with public fields only', async () => {
    const listing = await activeListing();

    expect(await indexer.sync([listing.id])).toEqual({ indexed: 1, deleted: 0, stale: 0 });

    const document = await indexed(listing.id);
    expect(document).toMatchObject({
      id: listing.id,
      sellerId,
      status: 'active',
      categoryId,
      categoryIds: [categoryId, parentId],
      pricePaise: 1_500_000,
      condition: 'good',
      locality: 'Andheri West',
      photoCount: 1,
      hasVideo: false,
      sellerTrustScore: null,
      sellerVerified: false,
      attributes: expect.arrayContaining([
        { key: 'brand', value: 'samsung' },
        { key: 'ram_gb', number: 8 },
      ]) as unknown,
    });
    // The approximate point only (~1 km grid), never the exact one or the hidden minimum.
    const point = document?.['approxLocation'] as { lat: number; lon: number };
    expect(point.lat).toBeCloseTo(19.14, 6);
    expect(point.lon).toBeCloseTo(72.83, 6);
    const json = JSON.stringify(document);
    expect(json).not.toContain('minPrice');
    expect(json).not.toContain('1200000');
    expect(json).not.toContain('19.13642');
    expect(json).not.toContain('72.82961');
    expect(document?.['coverPhoto']).toMatchObject({
      url: `${env.MEDIA_PUBLIC_BASE_URL}/images/${listing.id}/medium.webp`,
    });
  });

  it('finds English listings with Hindi words, and Hindi listings with English words', async () => {
    const english = await activeListing({ title: 'Old mobile phone for sale' });
    const hindi = await activeListing({
      title: 'पुराना सोफा बिक्री के लिए',
      description: 'तीन सीट वाला सोफा, अच्छी हालत में।',
    });
    await indexer.sync([english.id, hindi.id]);

    expect(await searchIds({ match: { title: 'मोबाइल' } })).toContain(english.id);
    expect(await searchIds({ match: { title: 'sofa' } })).toContain(hindi.id);
    // Option labels in every language are searchable ("सैमसंग" → brand Samsung).
    expect(await searchIds({ match: { attributeText: 'सैमसंग' } })).toContain(english.id);
  });

  it('removes a listing that is no longer active, and skips one that never was', async () => {
    const listing = await activeListing();
    await indexer.sync([listing.id]);
    expect(await indexed(listing.id)).toBeDefined();

    await db.primary
      .update(listings)
      .set({ status: 'archived', archivedAt: new Date() })
      .where(eq(listings.id, listing.id));
    expect(await indexer.sync([listing.id])).toMatchObject({ deleted: 1, indexed: 0 });
    expect(await indexed(listing.id)).toBeUndefined();

    // A missing listing (e.g. a deleted draft) is a no-op delete.
    expect(await indexer.sync([randomUUID()])).toMatchObject({ deleted: 1 });
  });

  it('removes the listings of a seller who is no longer active', async () => {
    const [other] = await db.primary.insert(users).values({ phone: '+919800000302' }).returning();
    if (other === undefined) throw new Error('no user');
    const listing = await activeListing({ sellerId: other.id });
    await indexer.sync([listing.id]);
    expect(await indexed(listing.id)).toBeDefined();

    await db.primary.update(users).set({ status: 'suspended' }).where(eq(users.id, other.id));
    await indexer.sync([listing.id]);
    expect(await indexed(listing.id)).toBeUndefined();
  });

  it('never replaces a newer document with an older row', async () => {
    const listing = await activeListing();
    await indexer.sync([listing.id]);
    const newer = listing.updatedAt.getTime() + 60_000;
    await client.index({
      index: alias,
      id: listing.id,
      version: newer,
      version_type: 'external_gte',
      body: { ...(await indexed(listing.id)), title: 'newer' },
      refresh: true,
    });

    expect(await indexer.sync([listing.id])).toMatchObject({ stale: 1 });
    expect((await indexed(listing.id))?.['title']).toBe('newer');
  });
});

describe('ListingReindexService', () => {
  it('rebuilds the index from the database and switches the alias', async () => {
    const listings = await Promise.all(Array.from({ length: 12 }, () => activeListing()));
    const before = await listingsAliasTargets(client, env.OPENSEARCH_INDEX_PREFIX);

    const result = await reindexer.reindex();

    const after = await listingsAliasTargets(client, env.OPENSEARCH_INDEX_PREFIX);
    expect(after).toEqual([result.index]);
    // Every index behind the alias before is removed (plus any empty leftover of a retried create).
    expect(result.removedIndices).toEqual(expect.arrayContaining(before));
    expect(result.removedIndices).not.toContain(result.index);
    expect(result.indexed).toBeGreaterThanOrEqual(12);
    for (const listing of listings) {
      expect(await indexed(listing.id)).toBeDefined();
    }
    const count = await client.count({ index: alias });
    expect(count.body.count).toBe(result.indexed);
  });

  it('runs one reindex at a time', async () => {
    const first = reindexer.reindex();
    await expect(reindexer.reindex()).rejects.toBeInstanceOf(ReindexAlreadyRunningError);
    await first;
  });
});
