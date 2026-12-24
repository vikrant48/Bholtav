// Integration test: needs the PostgreSQL and Redis from docker-compose.yml.
import { randomUUID } from 'node:crypto';
import {
  and,
  categories,
  type Database,
  eq,
  LISTING_VIEWS_FLUSHING_KEY,
  LISTING_VIEWS_LOCK_KEY,
  LISTING_VIEWS_PENDING_KEY,
  type Listing,
  listingMedia,
  listings,
  media,
  mediaUploadKey,
  type NewListing,
  type NewMedia,
  outboxEvents,
  publicListingCacheKey,
  users,
} from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import { Redis } from 'ioredis';
import type { Env } from '../src/config/env.js';
import { ListingCache } from '../src/listings/listing-cache.js';
import { EXPIRY_BATCH_SIZE, ListingExpiryService } from '../src/listings/listing-expiry.service.js';
import {
  type ListingModerationService,
  STUCK_REVIEW_AFTER_MS,
} from '../src/listings/listing-moderation.service.js';
import { ListingViewsService } from '../src/listings/listing-views.service.js';
import { ListingsRepository } from '../src/listings/listings.repository.js';
import { createListingModeration } from './support/moderation-fixtures.js';
import { openTestDatabase } from './support/test-database.js';
import { testEnv } from './support/test-env.js';

let database: TestDatabase;
let db: Database;
let env: Env;
let redis: Redis;
let moderation: ListingModerationService;
let expiry: ListingExpiryService;
let views: ListingViewsService;
let sellerId: string;
let categoryId: string;

const DAY_MS = 24 * 3600_000;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = openTestDatabase(database.url, 'bholtav-worker-listings-test');
  env = testEnv({ DATABASE_URL: database.url });
  redis = new Redis(env.REDIS_URL, { keyPrefix: env.REDIS_KEY_PREFIX });
  const repository = new ListingsRepository(db);
  const cache = new ListingCache(redis);
  moderation = createListingModeration(db, redis, env).moderation;
  expiry = new ListingExpiryService(repository, cache);
  views = new ListingViewsService(redis, repository);

  // An established account: the Step 19 new-account burst check does not apply.
  const [user] = await db.primary
    .insert(users)
    .values({ phone: '+919800000201', createdAt: new Date(Date.now() - 60 * DAY_MS) })
    .returning();
  if (user === undefined) throw new Error('no user');
  sellerId = user.id;
  const [category] = await db.primary
    .insert(categories)
    .values({
      slug: 'worker-listings-test',
      name: { en: 'Sofas' },
      attributeSchema: [
        {
          key: 'material',
          type: 'select',
          label: { en: 'Material' },
          required: true,
          filterable: true,
          options: [
            { value: 'wood', label: { en: 'Wood' } },
            { value: 'fabric', label: { en: 'Fabric' } },
          ],
        },
      ],
    })
    .returning();
  if (category === undefined) throw new Error('no category');
  categoryId = category.id;
});

afterAll(async () => {
  await redis.quit();
  await db.close();
  await database.drop();
});

function readyMedia(purpose: 'listing_photo' | 'listing_video'): NewMedia {
  const id = randomUUID();
  const base = {
    id,
    ownerId: sellerId,
    purpose,
    status: 'ready' as const,
    byteSize: 1000,
    uploadExpiresAt: new Date(Date.now() + 3600_000),
    processedAt: new Date(),
  };
  return purpose === 'listing_video'
    ? {
        ...base,
        contentType: 'video/mp4',
        storageKey: null,
        muxPlaybackId: `playback-${id}`,
        durationSeconds: 7,
      }
    : {
        ...base,
        contentType: 'image/jpeg',
        storageKey: mediaUploadKey(id),
        width: 800,
        height: 600,
        variants: {
          thumb: { key: `images/${id}/thumb.webp`, width: 200, height: 150 },
          medium: { key: `images/${id}/medium.webp`, width: 600, height: 450 },
          large: { key: `images/${id}/large.webp`, width: 800, height: 600 },
        },
      };
}

/** A complete listing with 3 photos and a video, sent to review (as the API leaves it). */
async function submitted(values: Partial<NewListing> = {}): Promise<Listing> {
  const [draft] = await db.primary
    .insert(listings)
    .values({
      sellerId,
      categoryId,
      title: 'Three seater wooden sofa',
      description: 'Solid sheesham wood sofa with cushions, used for two years.',
      condition: 'good',
      details: { material: 'wood' },
      pricePaise: 1_200_000,
      location: { lat: 19.13642, lng: 72.82961 },
      ...values,
    })
    .returning();
  if (draft === undefined) throw new Error('no listing');
  const items = await db.primary
    .insert(media)
    .values([
      readyMedia('listing_photo'),
      readyMedia('listing_photo'),
      readyMedia('listing_photo'),
      readyMedia('listing_video'),
    ])
    .returning();
  await db.primary
    .insert(listingMedia)
    .values(items.map((item, position) => ({ listingId: draft.id, mediaId: item.id, position })));
  const [pending] = await db.primary
    .update(listings)
    .set({ status: 'pending_review', submittedAt: new Date() })
    .where(eq(listings.id, draft.id))
    .returning();
  if (pending === undefined) throw new Error('not submitted');
  return pending;
}

async function load(id: string): Promise<Listing> {
  const [row] = await db.primary.select().from(listings).where(eq(listings.id, id));
  if (row === undefined) throw new Error('no listing');
  return row;
}

async function eventsOf(listingId: string): Promise<{ type: string; payload: unknown }[]> {
  return db.primary
    .select({ type: outboxEvents.eventType, payload: outboxEvents.payload })
    .from(outboxEvents)
    .where(eq(outboxEvents.aggregateId, listingId));
}

describe('ListingModerationService', () => {
  it('approves a complete listing: active for the configured days, Published event', async () => {
    const listing = await submitted();
    await redis.set(publicListingCacheKey(listing.id), '{"stale":true}');
    const now = new Date();

    const outcome = await moderation.moderate(listing.id, now);

    expect(outcome).toEqual({
      outcome: 'approved',
      expiresAt: new Date(now.getTime() + 30 * DAY_MS),
    });
    const row = await load(listing.id);
    expect(row).toMatchObject({ status: 'active', rejectionReason: null, publishedAt: now });
    expect(row.expiresAt?.getTime()).toBe(now.getTime() + 30 * DAY_MS);
    expect(await eventsOf(listing.id)).toEqual([
      {
        type: 'listing.published',
        payload: {
          listingId: listing.id,
          sellerId,
          status: 'active',
          previousStatus: 'pending_review',
          expiresAt: row.expiresAt?.toISOString(),
        },
      },
    ]);
    expect(await redis.exists(publicListingCacheKey(listing.id))).toBe(0);

    // A repeated job (at-least-once delivery) changes nothing.
    expect(await moderation.moderate(listing.id)).toEqual({ outcome: 'skipped' });
    expect(await eventsOf(listing.id)).toHaveLength(1);
  });

  it('rejects with a reason the seller can act on', async () => {
    const listing = await submitted({ details: { material: 'gold' } });
    expect(await moderation.moderate(listing.id)).toEqual({
      outcome: 'rejected',
      reason: 'listing.rejected.details_invalid',
    });
    expect(await load(listing.id)).toMatchObject({
      status: 'rejected',
      rejectionReason: 'listing.rejected.details_invalid',
      publishedAt: null,
    });
    expect((await eventsOf(listing.id)).map((event) => event.type)).toEqual(['listing.rejected']);
  });

  it('rejects when a video failed after the seller published', async () => {
    const listing = await submitted();
    const [link] = await db.primary
      .select({ mediaId: listingMedia.mediaId })
      .from(listingMedia)
      .innerJoin(media, eq(media.id, listingMedia.mediaId))
      .where(and(eq(listingMedia.listingId, listing.id), eq(media.purpose, 'listing_video')));
    if (link === undefined) throw new Error('no video');
    await db.primary
      .update(media)
      .set({ status: 'failed', failureReason: 'media.processing_failed' })
      .where(eq(media.id, link.mediaId));
    expect(await moderation.moderate(listing.id)).toEqual({
      outcome: 'rejected',
      reason: 'listing.rejected.media_not_ready',
    });
  });

  it('reviews listings whose moderation job was lost, but not fresh submissions', async () => {
    const stuck = await submitted();
    const fresh = await submitted();
    await db.primary
      .update(listings)
      .set({ submittedAt: new Date(Date.now() - STUCK_REVIEW_AFTER_MS - 60_000) })
      .where(eq(listings.id, stuck.id));

    expect(await moderation.reviewStuck()).toBeGreaterThanOrEqual(1);
    expect((await load(stuck.id)).status).toBe('active');
    expect((await load(fresh.id)).status).toBe('pending_review');
  });

  it('skips listings that are gone or no longer waiting for review', async () => {
    expect(await moderation.moderate(randomUUID())).toEqual({ outcome: 'skipped' });
    const listing = await submitted();
    await db.primary
      .update(listings)
      .set({ status: 'archived', archivedAt: new Date() })
      .where(eq(listings.id, listing.id));
    expect(await moderation.moderate(listing.id)).toEqual({ outcome: 'skipped' });
  });
});

describe('ListingExpiryService', () => {
  it('expires active listings whose time ran out, and only those', async () => {
    const due = await submitted();
    const notDue = await submitted();
    await moderation.moderate(due.id);
    await moderation.moderate(notDue.id);
    await db.primary
      .update(listings)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(listings.id, due.id));

    expect(await expiry.expireDue()).toBeGreaterThanOrEqual(1);
    expect((await load(due.id)).status).toBe('expired');
    expect((await load(notDue.id)).status).toBe('active');
    expect((await eventsOf(due.id)).map((event) => event.type)).toEqual([
      'listing.published',
      'listing.expired',
    ]);
    expect(await expiry.expireDue()).toBe(0);
  });

  it('works through more listings than one batch', async () => {
    const ids: string[] = [];
    for (let index = 0; index < EXPIRY_BATCH_SIZE + 5; index += 1) {
      const [row] = await db.primary
        .insert(listings)
        .values({
          sellerId,
          categoryId,
          title: 'Wooden chair',
          description: 'A plain wooden chair in good shape, no wobble.',
          condition: 'good',
          pricePaise: 100_000,
          location: { lat: 19.1, lng: 72.8 },
        })
        .returning({ id: listings.id });
      if (row === undefined) throw new Error('no listing');
      ids.push(row.id);
    }
    const past = new Date(Date.now() - 1000);
    for (const id of ids) {
      await db.primary
        .update(listings)
        .set({ status: 'pending_review', submittedAt: past })
        .where(eq(listings.id, id));
      await db.primary
        .update(listings)
        .set({ status: 'active', publishedAt: past, expiresAt: past })
        .where(eq(listings.id, id));
    }
    expect(await expiry.expireDue()).toBe(EXPIRY_BATCH_SIZE + 5);
  });
});

describe('ListingViewsService', () => {
  it('adds buffered views to the listings once, and leaves updated_at alone', async () => {
    const listing = await submitted();
    await moderation.moderate(listing.id);
    const before = await load(listing.id);
    await redis.hset(LISTING_VIEWS_PENDING_KEY, listing.id, '3', 'not-a-listing', '5');

    expect(await views.flush()).toBe(3);
    const after = await load(listing.id);
    expect(after.viewCount).toBe(3);
    expect(after.updatedAt).toEqual(before.updatedAt);
    expect(await redis.exists(LISTING_VIEWS_PENDING_KEY, LISTING_VIEWS_FLUSHING_KEY)).toBe(0);
    expect(await views.flush()).toBe(0);
  });

  it('writes a batch a crashed run left behind, and waits while another run holds the lock', async () => {
    const listing = await submitted();
    await redis.hset(LISTING_VIEWS_FLUSHING_KEY, listing.id, '2');
    await redis.hset(LISTING_VIEWS_PENDING_KEY, listing.id, '1');

    await redis.set(LISTING_VIEWS_LOCK_KEY, 'someone-else', 'EX', 30);
    expect(await views.flush()).toBe(0);
    await redis.del(LISTING_VIEWS_LOCK_KEY);

    expect(await views.flush()).toBe(3);
    expect((await load(listing.id)).viewCount).toBe(3);
  });
});
