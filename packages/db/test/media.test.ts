import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabase,
  type Database,
  listingMedia,
  listings,
  media,
  mediaUploadKey,
  type NewMedia,
  profiles,
  users,
  webhookEvents,
} from '../src/index.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

let database: TestDatabase;
let db: Database;
let ownerId: string;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = createDatabase({ url: database.url, applicationName: 'bholtav-db-media-test' });
  const [user] = await db.primary.insert(users).values({ phone: '+919700000001' }).returning();
  if (user === undefined) throw new Error('no user');
  ownerId = user.id;
});

afterAll(async () => {
  await db.close();
  await database.drop();
});

async function sqlState(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    const cause = (error as { cause?: { code?: string } }).cause;
    return cause?.code ?? (error as { code?: string }).code;
  }
  return undefined;
}

const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';

function photo(values: Partial<NewMedia> = {}): NewMedia {
  const id = values.id ?? randomUUID();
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

const variants = {
  thumb: { key: 'images/x/thumb.webp', width: 1, height: 1 },
  medium: { key: 'images/x/medium.webp', width: 1, height: 1 },
  large: { key: 'images/x/large.webp', width: 1, height: 1 },
};

describe('media', () => {
  it('stores a pending upload with defaults', async () => {
    const [row] = await db.primary.insert(media).values(photo()).returning();
    expect(row).toMatchObject({ status: 'pending_upload', failureReason: null, deletedAt: null });
  });

  it('keeps videos out of our storage and images in it', async () => {
    const video = photo({ purpose: 'listing_video', contentType: 'video/mp4' });
    expect(await sqlState(db.primary.insert(media).values(video))).toBe(CHECK_VIOLATION);
    expect(await sqlState(db.primary.insert(media).values(photo({ storageKey: null })))).toBe(
      CHECK_VIOLATION,
    );
    await db.primary.insert(media).values({ ...video, storageKey: null, muxUploadId: 'up-1' });
    // Mux IDs are unique.
    expect(
      await sqlState(
        db.primary
          .insert(media)
          .values({ ...video, id: randomUUID(), storageKey: null, muxUploadId: 'up-1' }),
      ),
    ).toBe(UNIQUE_VIOLATION);
  });

  it('allows "ready" only with the processed result', async () => {
    expect(await sqlState(db.primary.insert(media).values(photo({ status: 'ready' })))).toBe(
      CHECK_VIOLATION,
    );
    await db.primary
      .insert(media)
      .values(photo({ status: 'ready', width: 10, height: 10, variants }));
    const video = {
      ...photo({ purpose: 'listing_video', contentType: 'video/mp4', storageKey: null }),
      status: 'ready' as const,
    };
    expect(await sqlState(db.primary.insert(media).values(video))).toBe(CHECK_VIOLATION);
    await db.primary.insert(media).values({ ...video, muxPlaybackId: 'play', durationSeconds: 7 });
  });

  it('requires a media.* reason exactly when failed, and deleted_at exactly when deleted', async () => {
    for (const values of [
      { status: 'failed' as const },
      { status: 'failed' as const, failureReason: 'Upload broke' },
      { failureReason: 'media.upload_expired' },
      { status: 'deleted' as const },
      { deletedAt: new Date() },
    ]) {
      expect(await sqlState(db.primary.insert(media).values(photo(values)))).toBe(CHECK_VIOLATION);
    }
    await db.primary
      .insert(media)
      .values(photo({ status: 'failed', failureReason: 'media.upload_expired' }));
    await db.primary.insert(media).values(photo({ status: 'deleted', deletedAt: new Date() }));
  });

  it('keeps a trimmed video window to listing videos, both bounds, 5–10 s from 0 on', async () => {
    const video = (values: Partial<NewMedia> = {}): NewMedia =>
      photo({
        purpose: 'listing_video',
        contentType: 'video/mp4',
        storageKey: null,
        ...values,
      });
    for (const values of [
      { clipStartSeconds: 2 },
      { clipEndSeconds: 9 },
      { clipStartSeconds: -1, clipEndSeconds: 6 },
      { clipStartSeconds: 0, clipEndSeconds: 4.9 },
      { clipStartSeconds: 10, clipEndSeconds: 20.5 },
    ]) {
      expect(await sqlState(db.primary.insert(media).values(video(values)))).toBe(CHECK_VIOLATION);
    }
    // Only listing videos have a window.
    expect(
      await sqlState(
        db.primary.insert(media).values(photo({ clipStartSeconds: 0, clipEndSeconds: 6 })),
      ),
    ).toBe(CHECK_VIOLATION);
    // Rounding slack of 1 ms on the length.
    await db.primary
      .insert(media)
      .values(video({ clipStartSeconds: 30.5, clipEndSeconds: 40.5005 }));
    await db.primary.insert(media).values(video({ clipStartSeconds: 0, clipEndSeconds: 4.9995 }));
  });

  it('has a clip asset only for trimmed videos, and serves a ready trimmed video from it', async () => {
    const video = (values: Partial<NewMedia> = {}): NewMedia =>
      photo({
        purpose: 'listing_video',
        contentType: 'video/mp4',
        storageKey: null,
        ...values,
      });
    const clip = { clipStartSeconds: 12, clipEndSeconds: 20 };
    // A clip asset without a window.
    expect(
      await sqlState(db.primary.insert(media).values(video({ muxClipAssetId: 'clip-x' }))),
    ).toBe(CHECK_VIOLATION);
    const ready = { status: 'ready' as const, muxPlaybackId: 'play', durationSeconds: 8 };
    // Ready, but still served from the uploaded source.
    expect(await sqlState(db.primary.insert(media).values(video({ ...clip, ...ready })))).toBe(
      CHECK_VIOLATION,
    );
    await db.primary
      .insert(media)
      .values(video({ ...clip, ...ready, muxAssetId: 'src-1', muxClipAssetId: 'clip-1' }));
    // Clip asset IDs are unique.
    expect(
      await sqlState(db.primary.insert(media).values(video({ ...clip, muxClipAssetId: 'clip-1' }))),
    ).toBe(UNIQUE_VIOLATION);
  });

  it('refuses odd content types and sizes', async () => {
    for (const values of [{ contentType: 'text/html; x' }, { byteSize: 0 }]) {
      expect(await sqlState(db.primary.insert(media).values(photo(values)))).toBe(CHECK_VIOLATION);
    }
  });

  it('keeps updated_at current', async () => {
    const [row] = await db.primary.insert(media).values(photo()).returning();
    if (row === undefined) throw new Error('no row');
    await db.primary.execute(sql`SELECT pg_sleep(0.01)`);
    const [updated] = await db.primary
      .update(media)
      .set({ status: 'processing' })
      .where(eq(media.id, row.id))
      .returning();
    expect(updated?.updatedAt.getTime()).toBeGreaterThan(row.updatedAt.getTime());
  });

  it('clears a profile photo whose media row is removed', async () => {
    const [user] = await db.primary.insert(users).values({ phone: '+919700000002' }).returning();
    if (user === undefined) throw new Error('no user');
    const [avatar] = await db.primary
      .insert(media)
      .values(photo({ ownerId: user.id, purpose: 'avatar' }))
      .returning();
    if (avatar === undefined) throw new Error('no media');
    await db.primary
      .insert(profiles)
      .values({ userId: user.id, displayName: 'Meera', avatarMediaId: avatar.id });
    await db.primary.delete(media).where(eq(media.id, avatar.id));
    const [profile] = await db.primary.select().from(profiles).where(eq(profiles.userId, user.id));
    expect(profile?.avatarMediaId).toBeNull();
  });
});

async function draftListing(): Promise<string> {
  const [row] = await db.primary.insert(listings).values({ sellerId: ownerId }).returning();
  if (row === undefined) throw new Error('no listing');
  return row.id;
}

describe('listing_media', () => {
  it('links each media item once, keeps positions unique per listing (checked at commit)', async () => {
    const listingId = await draftListing();
    const otherListingId = await draftListing();
    const rows = await db.primary.insert(media).values([photo(), photo()]).returning();
    const [first, second] = rows.map((row) => row.id);
    if (first === undefined || second === undefined) throw new Error('no media');
    await db.primary.insert(listingMedia).values([
      { listingId, mediaId: first, position: 0 },
      { listingId, mediaId: second, position: 1 },
    ]);

    // Swapping two positions works inside one transaction (the unique check is deferred).
    await db.primary.transaction(async (tx) => {
      await tx.update(listingMedia).set({ position: 1 }).where(eq(listingMedia.mediaId, first));
      await tx.update(listingMedia).set({ position: 0 }).where(eq(listingMedia.mediaId, second));
    });
    expect(
      await sqlState(
        db.primary.transaction(async (tx) => {
          await tx.update(listingMedia).set({ position: 0 }).where(eq(listingMedia.mediaId, first));
        }),
      ),
    ).toBe(UNIQUE_VIOLATION);

    // The same media in another listing.
    expect(
      await sqlState(
        db.primary
          .insert(listingMedia)
          .values({ listingId: otherListingId, mediaId: first, position: 0 }),
      ),
    ).toBe(UNIQUE_VIOLATION);
    expect(
      await sqlState(
        db.primary.insert(listingMedia).values({ listingId, mediaId: randomUUID(), position: 5 }),
      ),
      // The owner trigger (listing_media_owner_check) runs before the foreign key checks.
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(
        db.primary.insert(listingMedia).values({
          listingId: otherListingId,
          mediaId: (await db.primary.insert(media).values(photo()).returning())[0]?.id ?? '',
          position: 100,
        }),
      ),
    ).toBe(CHECK_VIOLATION);
    // Only listings that exist (refused by the owner trigger, before the foreign key check).
    expect(
      await sqlState(
        db.primary.insert(listingMedia).values({
          listingId: randomUUID(),
          mediaId: (await db.primary.insert(media).values(photo()).returning())[0]?.id ?? '',
          position: 0,
        }),
      ),
    ).toBe(CHECK_VIOLATION);
    // Linked media cannot be removed.
    expect(await sqlState(db.primary.delete(media).where(eq(media.id, first)))).toBe(
      FOREIGN_KEY_VIOLATION,
    );
  });
});

describe('webhook_events', () => {
  it('records a delivery once per provider', async () => {
    const event = { provider: 'mux', eventId: 'evt-1', eventType: 'video.asset.ready' };
    await db.primary.insert(webhookEvents).values(event);
    expect(await sqlState(db.primary.insert(webhookEvents).values(event))).toBe(UNIQUE_VIOLATION);
    await db.primary.insert(webhookEvents).values({ ...event, provider: 'razorpay' });
    expect(
      await sqlState(db.primary.insert(webhookEvents).values({ ...event, provider: 'stripe' })),
    ).toBe(CHECK_VIOLATION);
  });
});
