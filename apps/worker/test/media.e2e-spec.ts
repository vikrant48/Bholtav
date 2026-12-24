// Integration test: needs the PostgreSQL and MinIO from docker-compose.yml.
import { randomUUID } from 'node:crypto';
import {
  GetObjectCommand,
  HeadObjectCommand,
  NotFound,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { type Database, eq, media, mediaUploadKey, outboxEvents, sql, users } from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import sharp from 'sharp';
import type { Env } from '../src/config/env.js';
import { MediaCleanupService } from '../src/media/media-cleanup.service.js';
import { MediaImageService } from '../src/media/media-image.service.js';
import { ImageChecksService } from '../src/moderation/image-checks.service.js';
import { MediaStorageService } from '../src/media/media-storage.service.js';
import { MediaVideoService } from '../src/media/media-video.service.js';
import { MediaRepository } from '../src/media/media.repository.js';
import type { MuxApi, MuxClipInput } from '../src/media/mux-api.js';
import { openTestDatabase } from './support/test-database.js';
import { testEnv } from './support/test-env.js';

let database: TestDatabase;
let db: Database;
let env: Env;
let s3: S3Client;
let storage: MediaStorageService;
let images: MediaImageService;
let cleanup: MediaCleanupService;
let videos: MediaVideoService;
let videoCleanup: MediaCleanupService;
let ownerId: string;

/** Stands in for the Mux API: hands out clip asset IDs and records deletions. */
const mux = {
  clips: [] as MuxClipInput[],
  deleted: [] as string[],
  createClip: vi.fn((input: MuxClipInput) => {
    mux.clips.push(input);
    return Promise.resolve({ assetId: `clip-${randomUUID()}` });
  }),
  deleteAsset: vi.fn((assetId: string) => {
    mux.deleted.push(assetId);
    return Promise.resolve();
  }),
  cancelUpload: vi.fn(() => Promise.resolve()),
} satisfies MuxApi & { clips: MuxClipInput[]; deleted: string[] };

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = openTestDatabase(database.url, 'bholtav-worker-test');
  env = testEnv({ DATABASE_URL: database.url });
  s3 = new S3Client({
    region: env.S3_REGION,
    endpoint: env.S3_ENDPOINT,
    forcePathStyle: true,
    credentials: {
      accessKeyId: env.S3_ACCESS_KEY_ID ?? '',
      secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? '',
    },
  });
  storage = new MediaStorageService(env);
  const repository = new MediaRepository(db);
  // No NSFW provider in tests: listing photos get a perceptual hash and `skipped`.
  images = new MediaImageService(repository, storage, new ImageChecksService(null));
  cleanup = new MediaCleanupService(repository, storage, null);
  videos = new MediaVideoService(repository, mux);
  videoCleanup = new MediaCleanupService(repository, storage, mux);
  const [user] = await db.primary.insert(users).values({ phone: '+919800000001' }).returning();
  if (user === undefined) throw new Error('no user');
  ownerId = user.id;
});

afterAll(async () => {
  storage.onApplicationShutdown();
  s3.destroy();
  await db.close();
  await database.drop();
});

async function exists(key: string): Promise<boolean> {
  try {
    await s3.send(new HeadObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
    return true;
  } catch (error) {
    if (error instanceof NotFound) return false;
    throw error;
  }
}

/** A media row whose original was uploaded and completed (as the API leaves it). */
async function uploaded(
  body: Buffer,
  contentType: string,
  purpose: 'listing_photo' | 'chat_image' = 'listing_photo',
): Promise<string> {
  const id = randomUUID();
  await s3.send(
    new PutObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: mediaUploadKey(id),
      Body: body,
      ContentType: contentType,
    }),
  );
  await db.primary.insert(media).values({
    id,
    ownerId,
    purpose,
    status: 'processing',
    contentType,
    byteSize: body.length,
    storageKey: mediaUploadKey(id),
    uploadExpiresAt: new Date(Date.now() + 3600_000),
  });
  return id;
}

async function row(id: string) {
  const [found] = await db.primary.select().from(media).where(eq(media.id, id));
  return found;
}

async function discardEvents(id: string): Promise<number> {
  const rows = await db.primary.select().from(outboxEvents).where(eq(outboxEvents.aggregateId, id));
  return rows.filter((event) => event.eventType === 'media.discarded').length;
}

describe('media processing', () => {
  it('turns an upload into public WebP sizes without GPS data, then cleans up', async () => {
    const photo = await sharp({
      create: { width: 2400, height: 1800, channels: 3, background: '#aa5522' },
    })
      .jpeg()
      .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '19/1 7/1 3000/100' } })
      .toBuffer();
    const id = await uploaded(photo, 'image/jpeg');

    await expect(images.process(id)).resolves.toBe('ready');
    const ready = await row(id);
    expect(ready).toMatchObject({
      status: 'ready',
      width: 2400,
      height: 1800,
      moderationStatus: 'skipped',
    });
    expect(ready?.phash).not.toBeNull();
    expect(ready?.variants?.large).toEqual({
      key: `images/${id}/large.webp`,
      width: 1600,
      height: 1200,
    });
    expect(await exists(mediaUploadKey(id))).toBe(false);

    // Public without credentials (needs the docker-compose MinIO policy for images/).
    const response = await fetch(`${env.MEDIA_PUBLIC_BASE_URL}/images/${id}/medium.webp`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/webp');
    const served = Buffer.from(await response.arrayBuffer());
    expect((await sharp(served).metadata()).exif).toBeUndefined();
    // The private original is never public.
    expect((await fetch(`${env.MEDIA_PUBLIC_BASE_URL}/${mediaUploadKey(id)}`)).status).not.toBe(
      200,
    );

    // Running the job again (at-least-once delivery) changes nothing.
    await expect(images.process(id)).resolves.toBe('skipped');

    await db.primary
      .update(media)
      .set({ status: 'deleted', deletedAt: sql`now()` })
      .where(eq(media.id, id));
    await expect(cleanup.discard(id)).resolves.toBe('removed');
    expect(await exists(`images/${id}/large.webp`)).toBe(false);
  });

  it('keeps chat photos private: no public URL, no GPS data, private cache headers', async () => {
    const photo = await sharp({
      create: { width: 1200, height: 900, channels: 3, background: '#2255aa' },
    })
      .jpeg()
      .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '19/1 7/1 3000/100' } })
      .toBuffer();
    const id = await uploaded(photo, 'image/jpeg', 'chat_image');

    await expect(images.process(id)).resolves.toBe('ready');
    const ready = await row(id);
    expect(ready?.variants?.medium.key).toBe(`private/chat-images/${id}/medium.webp`);
    expect(ready?.variants?.thumb.key).toBe(`private/chat-images/${id}/thumb.webp`);
    expect(await exists(`private/chat-images/${id}/medium.webp`)).toBe(true);
    expect(await exists(`images/${id}/medium.webp`)).toBe(false);
    expect(await exists(mediaUploadKey(id))).toBe(false);

    // Not readable without credentials (the MinIO policy exposes images/ only).
    const anonymous = await fetch(
      `${env.MEDIA_PUBLIC_BASE_URL}/private/chat-images/${id}/medium.webp`,
    );
    expect(anonymous.status).toBe(403);

    const stored = await s3.send(
      new GetObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: `private/chat-images/${id}/medium.webp`,
      }),
    );
    expect(stored.CacheControl).toMatch(/^private/);
    const body = await stored.Body?.transformToByteArray();
    const bytes = Buffer.from(body ?? new Uint8Array());
    expect((await sharp(bytes).metadata()).exif).toBeUndefined();

    await db.primary
      .update(media)
      .set({ status: 'deleted', deletedAt: sql`now()` })
      .where(eq(media.id, id));
    await expect(cleanup.discard(id)).resolves.toBe('removed');
    expect(await exists(`private/chat-images/${id}/medium.webp`)).toBe(false);
  });

  it('fails a file that is not really an image and schedules its removal', async () => {
    const id = await uploaded(Buffer.from('#!/bin/sh\necho owned\n'), 'image/png');
    await expect(images.process(id)).resolves.toBe('rejected');
    expect(await row(id)).toMatchObject({
      status: 'failed',
      failureReason: 'media.unsupported_type',
    });
    expect(await discardEvents(id)).toBe(1);
    await cleanup.discard(id);
    expect(await exists(mediaUploadKey(id))).toBe(false);
  });

  it('expires uploads that were never completed', async () => {
    const id = randomUUID();
    await db.primary.insert(media).values({
      id,
      ownerId,
      purpose: 'avatar',
      contentType: 'image/png',
      byteSize: 100,
      storageKey: mediaUploadKey(id),
      uploadExpiresAt: new Date(Date.now() - 1000),
    });
    expect(await cleanup.expireUploads()).toBeGreaterThanOrEqual(1);
    expect(await row(id)).toMatchObject({
      status: 'failed',
      failureReason: 'media.upload_expired',
    });
    expect(await discardEvents(id)).toBe(1);
  });
});

describe('trimmed videos (Mux clip)', () => {
  /** A trimmed video whose uploaded source is ready (as the API leaves it). */
  async function sourceReady(): Promise<{ id: string; sourceAssetId: string }> {
    const id = randomUUID();
    const sourceAssetId = `source-${randomUUID()}`;
    await db.primary.insert(media).values({
      id,
      ownerId,
      purpose: 'listing_video',
      status: 'processing',
      contentType: 'video/mp4',
      byteSize: 20_000_000,
      storageKey: null,
      muxUploadId: `upload-${randomUUID()}`,
      muxAssetId: sourceAssetId,
      clipStartSeconds: 30,
      clipEndSeconds: 38.5,
      uploadExpiresAt: new Date(Date.now() + 3600_000),
    });
    return { id, sourceAssetId };
  }

  const request = (id: string, sourceAssetId: string) => ({
    mediaId: id,
    sourceAssetId,
    startSeconds: 30,
    endSeconds: 38.5,
  });

  it('creates the clip once and records it, also when the job runs twice', async () => {
    const { id, sourceAssetId } = await sourceReady();
    mux.clips.length = 0;
    await expect(videos.createClip(request(id, sourceAssetId))).resolves.toBe('requested');
    expect(mux.clips).toEqual([
      { sourceAssetId, startSeconds: 30, endSeconds: 38.5, passthrough: id },
    ]);
    const clipAssetId = (await row(id))?.muxClipAssetId;
    expect(clipAssetId).toMatch(/^clip-/);

    // At-least-once delivery: the second run creates nothing.
    await expect(videos.createClip(request(id, sourceAssetId))).resolves.toBe('skipped');
    expect(mux.clips).toHaveLength(1);
    expect((await row(id))?.muxClipAssetId).toBe(clipAssetId);
  });

  it('keeps the clip the webhook adopted first, and deletes a duplicate', async () => {
    const { id } = await sourceReady();
    const repository = new MediaRepository(db);
    // The clip's ready webhook arrived before the job stored its ID.
    await db.primary.update(media).set({ muxClipAssetId: 'clip-adopted' }).where(eq(media.id, id));
    await expect(repository.recordClipAsset(id, 'clip-adopted')).resolves.toBe('recorded');
    await expect(repository.recordClipAsset(id, 'clip-other')).resolves.toBe('unused');

    // Two jobs raced: the one that lost deletes its clip.
    const raced = await sourceReady();
    await db.primary
      .update(media)
      .set({ status: 'deleted', deletedAt: sql`now()` })
      .where(eq(media.id, raced.id));
    await expect(repository.recordClipAsset(raced.id, 'clip-late')).resolves.toBe('unused');
  });

  it('deletes a clip made for media deleted meanwhile', async () => {
    const { id, sourceAssetId } = await sourceReady();
    mux.deleted.length = 0;
    // The owner deletes the video while Mux creates the clip.
    mux.createClip.mockImplementationOnce(async () => {
      await db.primary
        .update(media)
        .set({ status: 'deleted', deletedAt: sql`now()` })
        .where(eq(media.id, id));
      return { assetId: 'clip-raced' };
    });
    await expect(videos.createClip(request(id, sourceAssetId))).resolves.toBe('skipped');
    expect(mux.deleted).toEqual(['clip-raced']);
    expect((await row(id))?.muxClipAssetId).toBeNull();
  });

  it('deletes the source once the clip is served, and both assets when discarded', async () => {
    const { id, sourceAssetId } = await sourceReady();
    await videos.createClip(request(id, sourceAssetId));
    const clipAssetId = (await row(id))?.muxClipAssetId ?? '';
    mux.deleted.length = 0;

    // Still being cut: the source stays.
    await expect(
      videoCleanup.deleteUnusedAsset({ mediaId: id, assetId: sourceAssetId }),
    ).resolves.toBe('skipped');
    await db.primary
      .update(media)
      .set({ status: 'ready', muxPlaybackId: 'play-clip', durationSeconds: 8.5 })
      .where(eq(media.id, id));
    await expect(
      videoCleanup.deleteUnusedAsset({ mediaId: id, assetId: clipAssetId }),
    ).resolves.toBe('skipped');
    await expect(
      videoCleanup.deleteUnusedAsset({ mediaId: id, assetId: sourceAssetId }),
    ).resolves.toBe('removed');
    expect(mux.deleted).toEqual([sourceAssetId]);

    await db.primary
      .update(media)
      .set({ status: 'deleted', deletedAt: sql`now()` })
      .where(eq(media.id, id));
    await expect(videoCleanup.discard(id)).resolves.toBe('removed');
    expect(mux.deleted).toEqual([sourceAssetId, sourceAssetId, clipAssetId]);
  });

  it('fails the video when the clip cannot be made', async () => {
    const { id } = await sourceReady();
    await videos.giveUp(id);
    expect(await row(id)).toMatchObject({ status: 'failed', failureReason: 'media.video_failed' });
    expect(await discardEvents(id)).toBe(1);
  });
});
