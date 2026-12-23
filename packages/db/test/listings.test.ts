// Integration test: needs the PostgreSQL from docker-compose.yml.
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  categories,
  createDatabase,
  type Database,
  type Listing,
  listingMedia,
  listings,
  media,
  mediaUploadKey,
  type NewListing,
  type NewMedia,
  users,
} from '../src/index.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

let database: TestDatabase;
let db: Database;
let sellerId: string;
let otherUserId: string;
let categoryId: string;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = createDatabase({ url: database.url, applicationName: 'bholtav-db-listings-test' });
  const [seller, other] = await db.primary
    .insert(users)
    .values([{ phone: '+919700000101' }, { phone: '+919700000102' }])
    .returning();
  if (seller === undefined || other === undefined) throw new Error('no users');
  sellerId = seller.id;
  otherUserId = other.id;
  const [category] = await db.primary
    .insert(categories)
    .values({ slug: 'listing-test-furniture', name: { en: 'Furniture' } })
    .returning();
  if (category === undefined) throw new Error('no category');
  categoryId = category.id;
});

afterAll(async () => {
  await db.close();
  await database.drop();
});

interface PgFailure {
  readonly code: string | undefined;
  readonly constraint: string | undefined;
}

async function failure(promise: Promise<unknown>): Promise<PgFailure | undefined> {
  try {
    await promise;
  } catch (error) {
    const cause = (error as { cause?: { code?: string; constraint?: string } }).cause ?? error;
    const pg = cause as { code?: string; constraint?: string };
    return { code: pg.code, constraint: pg.constraint };
  }
  return undefined;
}

const CHECK_VIOLATION = '23514';

/** Everything a listing needs to leave draft. */
function complete(): Partial<NewListing> {
  return {
    categoryId,
    title: 'Teak wood dining table',
    description: 'Six seater dining table, solid teak, a few light scratches on top.',
    condition: 'good',
    pricePaise: 1_500_000,
    location: { lat: 28.61394, lng: 77.20902 },
  };
}

async function draft(values: Partial<NewListing> = {}): Promise<Listing> {
  const [row] = await db.primary
    .insert(listings)
    .values({ sellerId, ...values })
    .returning();
  if (row === undefined) throw new Error('no listing');
  return row;
}

function setListing(id: string, values: Partial<NewListing>): Promise<Listing[]> {
  return db.primary.update(listings).set(values).where(eq(listings.id, id)).returning();
}

/** A complete listing moved to `active`, as moderation does. */
async function activeListing(): Promise<Listing> {
  const listing = await draft(complete());
  const now = new Date();
  await setListing(listing.id, { status: 'pending_review', submittedAt: now });
  const [active] = await setListing(listing.id, {
    status: 'active',
    publishedAt: now,
    expiresAt: new Date(now.getTime() + 30 * 24 * 3600_000),
  });
  if (active === undefined) throw new Error('not updated');
  return active;
}

describe('listings', () => {
  it('starts as an empty draft with defaults', async () => {
    const listing = await draft();
    expect(listing).toMatchObject({
      status: 'draft',
      sellerId,
      categoryId: null,
      title: null,
      details: {},
      openToOffers: true,
      viewCount: 0,
      location: null,
      approxLocation: null,
      rejectionReason: null,
    });
  });

  it('is always created as a draft', async () => {
    expect(
      await failure(
        db.primary.insert(listings).values({ sellerId, ...complete(), status: 'active' }),
      ),
    ).toEqual({ code: CHECK_VIOLATION, constraint: 'listings_status_transition_check' });
  });

  it('keeps the exact location private and derives a public point snapped to a ~1 km grid', async () => {
    const listing = await draft({ location: { lat: 28.61394, lng: 77.20902 } });
    expect(listing.location?.lat).toBeCloseTo(28.61394, 5);
    expect(listing.approxLocation?.lat).toBeCloseTo(28.61, 6);
    expect(listing.approxLocation?.lng).toBeCloseTo(77.21, 6);

    // Moving the pin a little inside the same cell reveals nothing new.
    const [moved] = await setListing(listing.id, { location: { lat: 28.6141, lng: 77.2088 } });
    expect(moved?.approxLocation).toEqual(listing.approxLocation);
    // The generated column cannot be written.
    expect(
      await failure(
        db.primary.execute(
          sql`UPDATE listings SET approx_location = location WHERE id = ${listing.id}`,
        ),
      ),
    ).toMatchObject({ code: '428C9' });
  });

  it('needs the required fields outside draft and rejected', async () => {
    const listing = await draft({ title: 'Teak wood dining table' });
    expect(
      await failure(setListing(listing.id, { status: 'pending_review', submittedAt: new Date() })),
    ).toEqual({ code: CHECK_VIOLATION, constraint: 'listings_complete_check' });
  });

  it('checks prices, texts and dates', async () => {
    expect(await failure(draft({ pricePaise: 1_000, minPricePaise: 2_000 }))).toMatchObject({
      code: CHECK_VIOLATION,
    });
    expect(await failure(draft({ pricePaise: 0 }))).toMatchObject({ code: CHECK_VIOLATION });
    expect(await failure(draft({ title: ' padded ' }))).toMatchObject({ code: CHECK_VIOLATION });
    expect(await failure(draft({ details: sql`'[]'::jsonb` as never }))).toMatchObject({
      code: CHECK_VIOLATION,
    });
    expect(await failure(draft({ purchaseYear: 1800 }))).toMatchObject({ code: CHECK_VIOLATION });
    // A rejection reason only on a rejected listing, and rejected needs one.
    expect(await failure(draft({ rejectionReason: 'listing.rejected.incomplete' }))).toMatchObject({
      code: CHECK_VIOLATION,
    });
    // pending_review without submitted_at.
    const listing = await draft(complete());
    expect(await failure(setListing(listing.id, { status: 'pending_review' }))).toMatchObject({
      code: CHECK_VIOLATION,
    });
  });

  it('follows the lifecycle: review, live, reserved, sold, archived', async () => {
    const listing = await activeListing();
    const [reserved] = await setListing(listing.id, { status: 'reserved' });
    expect(reserved?.status).toBe('reserved');
    await setListing(listing.id, { status: 'active' });
    const [sold] = await setListing(listing.id, { status: 'sold', soldAt: new Date() });
    expect(sold?.status).toBe('sold');
    // Sold only goes back to active (relist after a refunded order, Step 17; the API checks the
    // order) or to archived (deleted from "My listings").
    expect(await failure(setListing(listing.id, { status: 'reserved' }))).toEqual({
      code: CHECK_VIOLATION,
      constraint: 'listings_status_transition_check',
    });
    const [archived] = await setListing(listing.id, {
      status: 'archived',
      archivedAt: new Date(),
    });
    expect(archived?.status).toBe('archived');
    expect(await failure(setListing(listing.id, { status: 'draft' }))).toMatchObject({
      constraint: 'listings_status_transition_check',
    });
  });

  it('rejects, expires and renews only along allowed transitions', async () => {
    const pending = await draft(complete());
    await setListing(pending.id, { status: 'pending_review', submittedAt: new Date() });
    const [rejected] = await setListing(pending.id, {
      status: 'rejected',
      rejectionReason: 'listing.rejected.details_invalid',
    });
    expect(rejected?.status).toBe('rejected');
    // Rejected cannot go live without another review.
    expect(
      await failure(
        setListing(pending.id, {
          status: 'active',
          rejectionReason: null,
          publishedAt: new Date(),
          expiresAt: new Date(),
        }),
      ),
    ).toMatchObject({ constraint: 'listings_status_transition_check' });

    const active = await activeListing();
    await setListing(active.id, { status: 'expired' });
    const [renewed] = await setListing(active.id, { status: 'active' });
    expect(renewed?.status).toBe('active');

    // A draft cannot skip review.
    const fresh = await draft(complete());
    expect(
      await failure(
        setListing(fresh.id, { status: 'active', publishedAt: new Date(), expiresAt: new Date() }),
      ),
    ).toMatchObject({ constraint: 'listings_status_transition_check' });
  });

  it('never changes seller', async () => {
    const listing = await draft();
    expect(await failure(setListing(listing.id, { sellerId: otherUserId }))).toEqual({
      code: CHECK_VIOLATION,
      constraint: 'listings_seller_check',
    });
  });

  it('does not touch updated_at when only views are added', async () => {
    const listing = await draft(complete());
    await db.primary.execute(sql`SELECT pg_sleep(0.01)`);
    const [viewed] = await setListing(listing.id, { viewCount: 5 });
    expect(viewed?.updatedAt).toEqual(listing.updatedAt);
    const [edited] = await setListing(listing.id, { title: 'Teak wood dining table' });
    expect(edited?.updatedAt.getTime()).toBeGreaterThan(listing.updatedAt.getTime());
  });
});

describe('listing_media owner check', () => {
  function upload(ownerId: string, values: Partial<NewMedia> = {}): NewMedia {
    const id = randomUUID();
    return {
      id,
      ownerId,
      purpose: 'listing_photo',
      contentType: 'image/jpeg',
      byteSize: 1000,
      storageKey: mediaUploadKey(id),
      uploadExpiresAt: new Date(Date.now() + 3600_000),
      ...values,
    };
  }

  it("links only the seller's own listing photos and videos", async () => {
    const listing = await draft();
    const [own, foreign, avatar] = await db.primary
      .insert(media)
      .values([upload(sellerId), upload(otherUserId), upload(sellerId, { purpose: 'avatar' })])
      .returning();
    if (own === undefined || foreign === undefined || avatar === undefined) {
      throw new Error('no media');
    }
    await db.primary
      .insert(listingMedia)
      .values({ listingId: listing.id, mediaId: own.id, position: 0 });
    for (const item of [foreign, avatar]) {
      expect(
        await failure(
          db.primary
            .insert(listingMedia)
            .values({ listingId: listing.id, mediaId: item.id, position: 1 }),
        ),
      ).toEqual({ code: CHECK_VIOLATION, constraint: 'listing_media_owner_check' });
    }
  });

  it('removes the links when a draft is deleted', async () => {
    const listing = await draft();
    const [own] = await db.primary.insert(media).values(upload(sellerId)).returning();
    if (own === undefined) throw new Error('no media');
    await db.primary
      .insert(listingMedia)
      .values({ listingId: listing.id, mediaId: own.id, position: 0 });
    await db.primary.delete(listings).where(eq(listings.id, listing.id));
    expect(
      await db.primary.select().from(listingMedia).where(eq(listingMedia.mediaId, own.id)),
    ).toEqual([]);
  });
});
