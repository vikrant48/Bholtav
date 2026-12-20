// Integration test: needs the PostgreSQL and Redis from docker-compose.yml.
import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import {
  categories,
  createDatabase,
  type Database,
  eq,
  LISTING_VIEWS_PENDING_KEY,
  listings,
  media,
  mediaUploadKey,
  type NewMedia,
  outboxEvents,
  publicListingCacheKey,
} from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import {
  type AuthSession,
  type MyListing,
  type MyListingsPage,
  type PublicListing,
  type ValidationErrorResponse,
  ValidationMessage,
} from '@bholtav/validation';
import { Redis } from 'ioredis';
import { configureApp, createFastifyAdapter } from '../src/app.factory.js';
import { AppModule } from '../src/app.module.js';
import { SMS_PROVIDER } from '../src/auth/sms/sms-provider.js';
import type { Env } from '../src/config/env.js';
import { RecordingSmsProvider } from './support/recording-sms-provider.js';
import { testEnv } from './support/test-env.js';

let database: TestDatabase;
let db: Database;
let app: NestFastifyApplication;
let env: Env;
let redis: Redis;
let categoryId: string;
const sms = new RecordingSmsProvider();
let counter = 0;

const EXACT = { lat: 19.13642, lng: 72.82961 };

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = createDatabase({ url: database.url, applicationName: 'bholtav-api-listings-test' });
  env = testEnv({ DATABASE_URL: database.url });
  redis = new Redis(env.REDIS_URL, { keyPrefix: env.REDIS_KEY_PREFIX });
  const [category] = await db.primary
    .insert(categories)
    .values({
      slug: 'listings-test-sofas',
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

  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(env)] })
    .overrideProvider(SMS_PROVIDER)
    .useValue(sms)
    .compile();
  const options = { rawBody: true };
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(), options);
  await configureApp(app, env);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
  await redis.quit();
  await db.close();
  await database.drop();
});

async function signIn(): Promise<AuthSession> {
  counter += 1;
  const phone = `+9182000${String(counter).padStart(5, '0')}`;
  await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone } });
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/otp/verify',
    payload: {
      phone,
      code: sms.lastCode(phone),
      device: { installationId: `listings-test-${String(counter)}`, platform: 'android' },
    },
  });
  return response.json<AuthSession>();
}

/** A signed-in seller with a profile (publishing needs one). */
async function seller(): Promise<AuthSession> {
  const session = await signIn();
  const saved = await app.inject({
    method: 'PUT',
    url: '/v1/me/profile',
    headers: auth(session),
    payload: {
      displayName: `Seller ${String(counter)}`,
      defaultLocation: null,
      defaultLocality: null,
      preferredLanguage: 'en',
    },
  });
  expect(saved.statusCode).toBe(200);
  return session;
}

const auth = (session: AuthSession) => ({ authorization: `Bearer ${session.accessToken}` });

/** Processed media rows, as the upload flow leaves them. */
async function readyMedia(
  ownerId: string,
  photos: number,
  purpose: 'listing_photo' | 'avatar' = 'listing_photo',
): Promise<{ photoIds: string[]; videoId: string }> {
  const rows: NewMedia[] = Array.from({ length: photos }, () => {
    const id = randomUUID();
    return {
      id,
      ownerId,
      purpose,
      status: 'ready',
      contentType: 'image/jpeg',
      byteSize: 1000,
      storageKey: mediaUploadKey(id),
      width: 800,
      height: 600,
      variants: {
        thumb: { key: `images/${id}/thumb.webp`, width: 200, height: 150 },
        medium: { key: `images/${id}/medium.webp`, width: 600, height: 450 },
        large: { key: `images/${id}/large.webp`, width: 800, height: 600 },
      },
      uploadExpiresAt: new Date(Date.now() + 3600_000),
      processedAt: new Date(),
    };
  });
  const videoId = randomUUID();
  rows.push({
    id: videoId,
    ownerId,
    purpose: 'listing_video',
    status: 'ready',
    contentType: 'video/mp4',
    byteSize: 5000,
    storageKey: null,
    muxUploadId: `upload-${videoId}`,
    muxPlaybackId: `playback-${videoId}`,
    durationSeconds: 7.5,
    uploadExpiresAt: new Date(Date.now() + 3600_000),
    processedAt: new Date(),
  });
  await db.primary.insert(media).values(rows);
  return { photoIds: rows.slice(0, photos).map((row) => row.id ?? ''), videoId };
}

async function completeFields(session: AuthSession): Promise<Record<string, unknown>> {
  const { photoIds, videoId } = await readyMedia(session.user.id, 3);
  return {
    categoryId,
    title: 'Three seater wooden sofa',
    description: 'Solid sheesham wood sofa with cushions, used for two years, no damage.',
    condition: 'good',
    purchaseYear: 2023,
    details: { material: 'wood' },
    pricePaise: 1_200_000,
    openToOffers: true,
    minPricePaise: 900_000,
    location: EXACT,
    locality: 'Andheri West, Mumbai',
    photoIds,
    videoId,
  };
}

function create(session: AuthSession, payload: Record<string, unknown>) {
  return app.inject({ method: 'POST', url: '/v1/listings', headers: auth(session), payload });
}

async function createListing(
  session: AuthSession,
  payload: Record<string, unknown>,
): Promise<MyListing> {
  const response = await create(session, payload);
  expect(response.statusCode).toBe(201);
  return response.json<MyListing>();
}

/** Approves a submitted listing the way the worker's moderation does. */
async function approve(id: string, expiresAt = new Date(Date.now() + 30 * 24 * 3600_000)) {
  await db.primary
    .update(listings)
    .set({ status: 'active', publishedAt: new Date(), expiresAt })
    .where(eq(listings.id, id));
  await redis.del(publicListingCacheKey(id));
}

/** A live listing of a new seller. */
async function liveListing(): Promise<{ session: AuthSession; listing: MyListing }> {
  const session = await seller();
  const listing = await createListing(session, await completeFields(session));
  const published = await app.inject({
    method: 'POST',
    url: `/v1/listings/${listing.id}/publish`,
    headers: auth(session),
  });
  expect(published.statusCode).toBe(200);
  await approve(listing.id);
  return { session, listing };
}

async function eventsOf(listingId: string): Promise<string[]> {
  const rows = await db.primary
    .select({ type: outboxEvents.eventType })
    .from(outboxEvents)
    .where(eq(outboxEvents.aggregateId, listingId));
  return rows.map((row) => row.type);
}

function getPublic(id: string, headers: Record<string, string> = {}, query = '') {
  return app.inject({ method: 'GET', url: `/v1/listings/${id}${query}`, headers });
}

describe('drafts', () => {
  it('starts an incomplete draft and returns the private fields to the seller only', async () => {
    const session = await signIn();
    const draft = await createListing(session, {
      title: 'Sofa',
      location: EXACT,
      minPricePaise: 100_000,
      pricePaise: 200_000,
    });
    expect(draft).toMatchObject({
      status: 'draft',
      title: 'Sofa',
      location: EXACT,
      minPricePaise: 100_000,
      photos: [],
      video: null,
    });
    expect(draft.approxLocation?.lat).toBeCloseTo(19.14, 6);
    expect(await eventsOf(draft.id)).toEqual(['listing.draft_created']);

    const mine = await app.inject({
      method: 'GET',
      url: `/v1/me/listings/${draft.id}`,
      headers: auth(session),
    });
    expect(mine.json<MyListing>()).toMatchObject({ id: draft.id, minPricePaise: 100_000 });

    const page = await app.inject({
      method: 'GET',
      url: '/v1/me/listings',
      headers: auth(session),
    });
    expect(page.json<MyListingsPage>().items.map((item) => item.id)).toEqual([draft.id]);
  });

  it('checks fields even in a draft', async () => {
    const session = await signIn();
    const response = await create(session, { pricePaise: 1_000, minPricePaise: 2_000 });
    expect(response.statusCode).toBe(400);
    expect(response.json<ValidationErrorResponse>().issues).toContainEqual({
      path: ['minPricePaise'],
      message: ValidationMessage.ListingMinPriceAbovePrice,
    });
    expect((await create(session, { details: { material: 'wood' } })).statusCode).toBe(400);
    expect((await create(session, { categoryId, details: { material: 'gold' } })).statusCode).toBe(
      400,
    );
    expect((await create(session, { sellerId: randomUUID() })).statusCode).toBe(400);
  });

  it("refuses another user's media and media that is not a listing photo", async () => {
    const session = await signIn();
    const other = await signIn();
    const foreign = await readyMedia(other.user.id, 1);
    const response = await create(session, { photoIds: foreign.photoIds });
    expect(response.statusCode).toBe(400);
    expect(response.json<ValidationErrorResponse>().issues[0]?.message).toBe(
      ValidationMessage.ListingMediaUnavailable,
    );
    expect((await create(session, { videoId: foreign.videoId })).statusCode).toBe(400);

    const avatar = await readyMedia(session.user.id, 1, 'avatar');
    expect((await create(session, { photoIds: avatar.photoIds })).statusCode).toBe(400);

    // Media already in one of the seller's listings cannot go in a second one.
    const own = await readyMedia(session.user.id, 1);
    await createListing(session, { photoIds: own.photoIds });
    expect((await create(session, { photoIds: own.photoIds })).statusCode).toBe(400);
  });

  it('changes only the photos and video (a media-only PATCH)', async () => {
    const session = await signIn();
    const draft = await createListing(session, { title: 'Sofa set' });
    const { photoIds, videoId } = await readyMedia(session.user.id, 2);
    const response = await app.inject({
      method: 'PATCH',
      url: `/v1/listings/${draft.id}`,
      headers: auth(session),
      payload: { photoIds, videoId },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json<MyListing>();
    expect(body.photos.map((photo) => photo.id)).toEqual(photoIds);
    expect(body.video?.id).toBe(videoId);

    // Taking a photo off deletes it; an empty PATCH changes nothing and still answers 200.
    const trimmed = await app.inject({
      method: 'PATCH',
      url: `/v1/listings/${draft.id}`,
      headers: auth(session),
      payload: { photoIds: photoIds.slice(1) },
    });
    expect(trimmed.json<MyListing>().photos).toHaveLength(1);
    const [removed] = await db.primary
      .select()
      .from(media)
      .where(eq(media.id, photoIds[0] ?? ''));
    expect(removed?.status).toBe('deleted');
    const empty = await app.inject({
      method: 'PATCH',
      url: `/v1/listings/${draft.id}`,
      headers: auth(session),
      payload: {},
    });
    expect(empty.statusCode).toBe(200);
  });

  it('caps the drafts a seller may keep', async () => {
    const session = await signIn();
    for (let index = 0; index < 20; index += 1) {
      expect((await create(session, {})).statusCode).toBe(201);
    }
    const response = await create(session, {});
    expect(response.statusCode).toBe(409);
    expect(response.json<{ message: string }>().message).toBe('listing.too_many_drafts');
  });

  it('needs a signed-in user for every seller endpoint', async () => {
    const id = randomUUID();
    const requests = [
      { method: 'POST', url: '/v1/listings' },
      { method: 'PATCH', url: `/v1/listings/${id}` },
      { method: 'POST', url: `/v1/listings/${id}/publish` },
      { method: 'POST', url: `/v1/listings/${id}/mark-sold` },
      { method: 'POST', url: `/v1/listings/${id}/renew` },
      { method: 'DELETE', url: `/v1/listings/${id}` },
      { method: 'GET', url: '/v1/me/listings' },
      { method: 'GET', url: `/v1/me/listings/${id}` },
    ] as const;
    for (const request of requests) {
      const response = await app.inject({ ...request, payload: {} });
      expect(response.statusCode, `${request.method} ${request.url}`).toBe(401);
    }
  });
});

describe('ownership', () => {
  it("answers 404 to every change of another seller's listing, and changes nothing", async () => {
    const owner = await seller();
    const listing = await createListing(owner, await completeFields(owner));
    const intruder = await seller();
    const headers = auth(intruder);

    const attempts = [
      { method: 'PATCH', url: `/v1/listings/${listing.id}`, payload: { title: 'Mine now!' } },
      { method: 'POST', url: `/v1/listings/${listing.id}/publish` },
      { method: 'POST', url: `/v1/listings/${listing.id}/mark-sold` },
      { method: 'POST', url: `/v1/listings/${listing.id}/renew` },
      { method: 'DELETE', url: `/v1/listings/${listing.id}` },
      { method: 'GET', url: `/v1/me/listings/${listing.id}` },
    ] as const;
    for (const attempt of attempts) {
      const response = await app.inject({ ...attempt, headers });
      expect(response.statusCode, `${attempt.method} ${attempt.url}`).toBe(404);
      expect(response.json<{ message: string }>().message).toBe('listing.not_found');
    }
    const page = await app.inject({ method: 'GET', url: '/v1/me/listings', headers });
    expect(page.json<MyListingsPage>().items).toEqual([]);

    const [row] = await db.primary.select().from(listings).where(eq(listings.id, listing.id));
    expect(row).toMatchObject({ status: 'draft', title: 'Three seater wooden sofa' });
    expect(await eventsOf(listing.id)).toEqual(['listing.draft_created']);
  });

  it('hides drafts and listings waiting for review from everyone, the seller included', async () => {
    const owner = await seller();
    const listing = await createListing(owner, await completeFields(owner));
    const stranger = await signIn();
    for (const headers of [{}, auth(stranger), auth(owner)]) {
      expect((await getPublic(listing.id, headers)).statusCode).toBe(404);
    }
    await app.inject({
      method: 'POST',
      url: `/v1/listings/${listing.id}/publish`,
      headers: auth(owner),
    });
    expect((await getPublic(listing.id)).statusCode).toBe(404);
  });
});

describe('publishing', () => {
  it('lists every missing field, then submits a complete listing for review', async () => {
    const session = await seller();
    const draft = await createListing(session, { title: 'Wooden sofa' });
    const incomplete = await app.inject({
      method: 'POST',
      url: `/v1/listings/${draft.id}/publish`,
      headers: auth(session),
    });
    expect(incomplete.statusCode).toBe(400);
    const messages = incomplete.json<ValidationErrorResponse>().issues.map((i) => i.message);
    expect(messages).toEqual(
      expect.arrayContaining([
        ValidationMessage.ListingCategoryRequired,
        ValidationMessage.ListingDescriptionRequired,
        ValidationMessage.ListingLocationRequired,
        ValidationMessage.ListingPhotosTooFew,
        ValidationMessage.ListingVideoRequired,
      ]),
    );

    const fields = await completeFields(session);
    const updated = await app.inject({
      method: 'PATCH',
      url: `/v1/listings/${draft.id}`,
      headers: auth(session),
      payload: fields,
    });
    expect(updated.statusCode).toBe(200);
    const submitted = await app.inject({
      method: 'POST',
      url: `/v1/listings/${draft.id}/publish`,
      headers: auth(session),
    });
    expect(submitted.statusCode).toBe(200);
    expect(submitted.json<MyListing>()).toMatchObject({ status: 'pending_review' });
    expect(await eventsOf(draft.id)).toEqual([
      'listing.draft_created',
      'listing.updated',
      'listing.submitted',
    ]);

    // While waiting for review the listing must stay complete.
    const emptied = await app.inject({
      method: 'PATCH',
      url: `/v1/listings/${draft.id}`,
      headers: auth(session),
      payload: { title: null },
    });
    expect(emptied.statusCode).toBe(400);
    // Publishing twice is a state error.
    const again = await app.inject({
      method: 'POST',
      url: `/v1/listings/${draft.id}/publish`,
      headers: auth(session),
    });
    expect(again.statusCode).toBe(409);
  });

  it('needs a profile before publishing', async () => {
    const session = await signIn();
    const listing = await createListing(session, await completeFields(session));
    const response = await app.inject({
      method: 'POST',
      url: `/v1/listings/${listing.id}/publish`,
      headers: auth(session),
    });
    expect(response.statusCode).toBe(409);
    expect(response.json<{ message: string }>().message).toBe('profile.not_found');
  });
});

describe('public listing page', () => {
  it('never shows the hidden minimum price, the exact location or private fields', async () => {
    const { listing } = await liveListing();
    const response = await getPublic(listing.id, {}, '?lat=19.0760&lng=72.8777');
    expect(response.statusCode).toBe(200);
    const body = response.json<PublicListing & Record<string, unknown>>();
    expect(body).toMatchObject({ id: listing.id, status: 'active', pricePaise: 1_200_000 });
    for (const key of ['minPricePaise', 'location', 'viewCount', 'rejectionReason', 'phone']) {
      expect(body, key).not.toHaveProperty(key);
    }
    expect(body.seller).not.toHaveProperty('phone');
    expect(body.approxLocation.lat).toBeCloseTo(19.14, 6);
    expect(body.approxLocation.lng).toBeCloseTo(72.83, 6);
    expect(response.body).not.toContain('900000');
    expect(response.body).not.toContain(String(EXACT.lat));
    expect(response.body).not.toContain(String(EXACT.lng));
    expect(body.distanceKm).toBeGreaterThan(5);
    expect(body.photos).toHaveLength(3);
    expect(body.video?.playbackId).toMatch(/^playback-/);
    expect((await getPublic(listing.id)).json<PublicListing>().distanceKm).toBeNull();
  });

  it('serves changes at once (the cache is dropped) and counts each viewer once, not the seller', async () => {
    const { session, listing } = await liveListing();
    const viewer = await signIn();
    expect((await getPublic(listing.id, auth(viewer))).statusCode).toBe(200);
    expect((await getPublic(listing.id, auth(viewer))).statusCode).toBe(200);
    expect((await getPublic(listing.id, auth(session))).statusCode).toBe(200);
    expect(await redis.hget(LISTING_VIEWS_PENDING_KEY, listing.id)).toBe('1');
    expect(await redis.exists(publicListingCacheKey(listing.id))).toBe(1);

    const repriced = await app.inject({
      method: 'PATCH',
      url: `/v1/listings/${listing.id}`,
      headers: auth(session),
      payload: { pricePaise: 1_100_000, minPricePaise: 800_000 },
    });
    expect(repriced.statusCode).toBe(200);
    expect((await getPublic(listing.id)).json<PublicListing>().pricePaise).toBe(1_100_000);
    expect(await eventsOf(listing.id)).toContain('listing.updated');
  });

  it("shows the seller's new name right after a profile change", async () => {
    const { session, listing } = await liveListing();
    expect((await getPublic(listing.id)).statusCode).toBe(200); // now cached
    const saved = await app.inject({
      method: 'PUT',
      url: '/v1/me/profile',
      headers: auth(session),
      payload: {
        displayName: 'Renamed Seller',
        defaultLocation: null,
        defaultLocality: null,
        preferredLanguage: 'en',
      },
    });
    expect(saved.statusCode).toBe(200);
    expect((await getPublic(listing.id)).json<PublicListing>().seller.displayName).toBe(
      'Renamed Seller',
    );
  });

  it('answers 404 for unknown and malformed ids', async () => {
    expect((await getPublic(randomUUID())).statusCode).toBe(404);
    expect((await getPublic('not-a-uuid')).statusCode).toBe(400);
  });

  it('ignores a bad access token on the public page (anonymous view)', async () => {
    const { listing } = await liveListing();
    const response = await getPublic(listing.id, { authorization: 'Bearer nonsense' });
    expect(response.statusCode).toBe(200);
  });
});

describe('sold, renew and delete', () => {
  it('marks a live listing sold; a sold listing cannot be edited', async () => {
    const { session, listing } = await liveListing();
    const sold = await app.inject({
      method: 'POST',
      url: `/v1/listings/${listing.id}/mark-sold`,
      headers: auth(session),
    });
    expect(sold.statusCode).toBe(200);
    expect(sold.json<MyListing>().status).toBe('sold');
    expect((await getPublic(listing.id)).json<PublicListing>().status).toBe('sold');
    const edit = await app.inject({
      method: 'PATCH',
      url: `/v1/listings/${listing.id}`,
      headers: auth(session),
      payload: { title: 'Changed after sale' },
    });
    expect(edit.statusCode).toBe(409);
    expect(await eventsOf(listing.id)).toContain('listing.sold');
  });

  it('renews an expired listing, but not one with time left', async () => {
    const { session, listing } = await liveListing();
    const early = await app.inject({
      method: 'POST',
      url: `/v1/listings/${listing.id}/renew`,
      headers: auth(session),
    });
    expect(early.statusCode).toBe(409);
    expect(early.json<{ message: string }>().message).toBe('listing.not_renewable');

    await db.primary
      .update(listings)
      .set({ status: 'expired', expiresAt: new Date(Date.now() - 1000) })
      .where(eq(listings.id, listing.id));
    expect((await getPublic(listing.id)).statusCode).toBe(404);
    const renewed = await app.inject({
      method: 'POST',
      url: `/v1/listings/${listing.id}/renew`,
      headers: auth(session),
    });
    expect(renewed.statusCode).toBe(200);
    const body = renewed.json<MyListing>();
    expect(body.status).toBe('active');
    expect(new Date(body.expiresAt ?? 0).getTime()).toBeGreaterThan(
      Date.now() + 29 * 24 * 3600_000,
    );
  });

  it('erases a draft with its media, and archives a published listing', async () => {
    const session = await seller();
    const fields = await completeFields(session);
    const draft = await createListing(session, fields);
    const erased = await app.inject({
      method: 'DELETE',
      url: `/v1/listings/${draft.id}`,
      headers: auth(session),
    });
    expect(erased.statusCode).toBe(204);
    expect(await db.primary.select().from(listings).where(eq(listings.id, draft.id))).toEqual([]);
    const photoIds = fields.photoIds as string[];
    const [photo] = await db.primary
      .select()
      .from(media)
      .where(eq(media.id, photoIds[0] ?? ''));
    expect(photo?.status).toBe('deleted');

    const { session: owner, listing } = await liveListing();
    const archived = await app.inject({
      method: 'DELETE',
      url: `/v1/listings/${listing.id}`,
      headers: auth(owner),
    });
    expect(archived.statusCode).toBe(204);
    expect((await getPublic(listing.id)).statusCode).toBe(404);
    const mine = await app.inject({
      method: 'GET',
      url: `/v1/me/listings/${listing.id}`,
      headers: auth(owner),
    });
    expect(mine.statusCode).toBe(404);
    expect(await eventsOf(listing.id)).toContain('listing.archived');
  });

  it('cannot delete a reserved listing', async () => {
    const { session, listing } = await liveListing();
    await db.primary
      .update(listings)
      .set({ status: 'reserved' })
      .where(eq(listings.id, listing.id));
    const response = await app.inject({
      method: 'DELETE',
      url: `/v1/listings/${listing.id}`,
      headers: auth(session),
    });
    expect(response.statusCode).toBe(409);
  });
});

describe('account deletion', () => {
  it("ends the seller's listings: drafts erased, published ones archived", async () => {
    const { session, listing } = await liveListing();
    const draft = await createListing(session, { title: 'Unfinished draft' });
    const deleted = await app.inject({
      method: 'DELETE',
      url: '/v1/auth/account',
      headers: auth(session),
    });
    expect(deleted.statusCode).toBe(204);
    expect(await db.primary.select().from(listings).where(eq(listings.id, draft.id))).toEqual([]);
    const [row] = await db.primary.select().from(listings).where(eq(listings.id, listing.id));
    expect(row?.status).toBe('archived');
    expect((await getPublic(listing.id)).statusCode).toBe(404);
  });
});
