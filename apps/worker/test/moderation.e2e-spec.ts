// Integration test: needs the PostgreSQL and Redis from docker-compose.yml (OpenSearch is not used:
// the price check is skipped, as when OpenSearch is down).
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
  moderationCases,
  type NewListing,
  type NewMedia,
  outboxEvents,
  seedModeration,
  users,
} from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import { phashToSigned } from '@bholtav/validation';
import { Redis } from 'ioredis';
import type { Env } from '../src/config/env.js';
import type { ListingModerationService } from '../src/listings/listing-moderation.service.js';
import { createListingModeration } from './support/moderation-fixtures.js';
import { openTestDatabase } from './support/test-database.js';
import { testEnv } from './support/test-env.js';

let database: TestDatabase;
let db: Database;
let env: Env;
let redis: Redis;
let moderation: ListingModerationService;
let sellerId: string;
let otherSellerId: string;
let categoryId: string;

const DAY_MS = 24 * 3600_000;
const HASH = 0x7a1c_e305_9b44_d2f6n;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = openTestDatabase(database.url, 'bholtav-worker-moderation-test');
  env = testEnv({ DATABASE_URL: database.url });
  redis = new Redis(env.REDIS_URL, { keyPrefix: env.REDIS_KEY_PREFIX });
  moderation = createListingModeration(db, redis, env).moderation;

  await seedModeration(db.primary, [
    { term: 'ganja', severity: 'block', category: 'drugs' },
    { term: 'first copy', severity: 'review', category: 'counterfeit' },
  ]);
  // Established accounts: the new-account burst check does not apply.
  const old = new Date(Date.now() - 60 * DAY_MS);
  const [seller, other] = await db.primary
    .insert(users)
    .values([
      { phone: '+919800000301', createdAt: old },
      { phone: '+919800000302', createdAt: old },
    ])
    .returning();
  if (seller === undefined || other === undefined) throw new Error('no users');
  sellerId = seller.id;
  otherSellerId = other.id;
  const [category] = await db.primary
    .insert(categories)
    .values({ slug: 'worker-moderation-test', name: { en: 'Watches' }, attributeSchema: [] })
    .returning();
  if (category === undefined) throw new Error('no category');
  categoryId = category.id;
});

afterAll(async () => {
  await redis.quit();
  await db.close();
  await database.drop();
});

function readyMedia(ownerId: string, purpose: 'listing_photo' | 'listing_video'): NewMedia {
  const id = randomUUID();
  const base = {
    id,
    ownerId,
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
        // As the image job leaves it without an NSFW provider (local development and tests).
        moderationStatus: 'skipped',
      };
}

/** A complete listing sent to review; `firstPhotoHash` sets its first photo's perceptual hash. */
async function submitted(
  owner: string,
  values: Partial<NewListing> = {},
  firstPhotoHash: bigint | null = null,
): Promise<Listing> {
  const [draft] = await db.primary
    .insert(listings)
    .values({
      sellerId: owner,
      categoryId,
      title: 'Analog wrist watch',
      description: 'Steel strap analog watch, keeps good time, small scratch on the glass.',
      condition: 'good',
      pricePaise: 250_000,
      location: { lat: 19.13642, lng: 72.82961 },
      ...values,
    })
    .returning();
  if (draft === undefined) throw new Error('no listing');
  const first: NewMedia = {
    ...readyMedia(owner, 'listing_photo'),
    phash: firstPhotoHash === null ? null : phashToSigned(firstPhotoHash),
  };
  const items = await db.primary
    .insert(media)
    .values([
      first,
      readyMedia(owner, 'listing_photo'),
      readyMedia(owner, 'listing_photo'),
      readyMedia(owner, 'listing_video'),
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

async function eventTypes(aggregateId: string): Promise<string[]> {
  const rows = await db.primary
    .select({ type: outboxEvents.eventType })
    .from(outboxEvents)
    .where(eq(outboxEvents.aggregateId, aggregateId));
  return rows.map((row) => row.type).sort();
}

async function casesOf(listingId: string) {
  return db.primary.select().from(moderationCases).where(eq(moderationCases.listingId, listingId));
}

describe('automatic listing review (Step 19)', () => {
  it('approves a clean listing', async () => {
    const listing = await submitted(sellerId);
    await expect(moderation.moderate(listing.id)).resolves.toMatchObject({ outcome: 'approved' });
    expect((await load(listing.id)).status).toBe('active');
    expect(await casesOf(listing.id)).toEqual([]);
  });

  it('rejects a seeded banned term (in leetspeak) with a category-level reason', async () => {
    const listing = await submitted(sellerId, { title: 'Pure g4nja wrist watch' });
    await expect(moderation.moderate(listing.id)).resolves.toEqual({
      outcome: 'rejected',
      reason: 'moderation.prohibited_item',
    });
    expect(await load(listing.id)).toMatchObject({
      status: 'rejected',
      rejectionReason: 'moderation.prohibited_item',
    });
    expect(await eventTypes(listing.id)).toEqual(['listing.rejected']);
    // Moderators see why in a case the system resolved; the seller only sees the reason code.
    const [record] = await casesOf(listing.id);
    expect(record).toMatchObject({ status: 'resolved', resolution: 'rejected', resolvedBy: null });
    expect(record?.reasons.map((reason) => reason.code)).toEqual(['banned_term_block']);
  });

  it('holds a listing whose photo is on another account; a re-run changes nothing', async () => {
    // The other seller's live listing with the original photo.
    const original = await submitted(otherSellerId, {}, HASH);
    await db.primary
      .update(listings)
      .set({ status: 'active', publishedAt: new Date(), expiresAt: new Date(Date.now() + DAY_MS) })
      .where(eq(listings.id, original.id));

    // The same photo, re-compressed (2 bits differ).
    const copy = await submitted(sellerId, {}, HASH ^ 0b1001n);
    const outcome = await moderation.moderate(copy.id);
    expect(outcome).toMatchObject({ outcome: 'held' });
    expect((await load(copy.id)).status).toBe('pending_review');
    const [opened] = await casesOf(copy.id);
    expect(opened).toMatchObject({ kind: 'listing_review', status: 'open' });
    expect(opened?.reasons).toEqual([
      expect.objectContaining({ code: 'duplicate_image' }) as unknown,
    ]);
    expect(opened?.reasons[0]?.detail).toContain(original.id);
    expect(await eventTypes(opened?.id ?? '')).toEqual(['moderation.case_opened']);

    // At-least-once delivery: the same job again is a no-op (no new case, event or change).
    await expect(moderation.moderate(copy.id)).resolves.toEqual({ outcome: 'skipped' });
    expect(await casesOf(copy.id)).toHaveLength(1);
    expect(await eventTypes(opened?.id ?? '')).toHaveLength(1);
    expect(await eventTypes(copy.id)).toEqual([]);
  });

  it('re-moderates an edited live listing: a review term hides it for a moderator', async () => {
    const listing = await submitted(sellerId);
    await moderation.moderate(listing.id);
    await db.primary
      .update(listings)
      .set({ description: 'Branded wrist watch, first copy, works fine.' })
      .where(eq(listings.id, listing.id));

    const payload = { status: 'active', previousStatus: 'active', fields: ['description'] };
    await expect(moderation.remoderate(listing.id, payload)).resolves.toMatchObject({
      outcome: 'held',
    });
    expect((await load(listing.id)).status).toBe('pending_review');
    expect(await eventTypes(listing.id)).toEqual(['listing.published', 'listing.updated']);
    // The same event again: the listing is no longer live, nothing changes.
    await expect(moderation.remoderate(listing.id, payload)).resolves.toEqual({
      outcome: 'skipped',
    });
  });
});
