// Integration test: needs the PostgreSQL, Redis and MinIO from docker-compose.yml.
import { createHmac, randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import {
  createDatabase,
  type Database,
  eq,
  imageVariantKey,
  media,
  outboxEvents,
} from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import type { AuthSession, Media, MediaUpload, MyProfile } from '@bholtav/validation';
import { configureApp, createFastifyAdapter } from '../src/app.factory.js';
import { AppModule } from '../src/app.module.js';
import { SMS_PROVIDER } from '../src/auth/sms/sms-provider.js';
import { MUX_CLIENT, type MuxClient } from '../src/media/mux.client.js';
import { RecordingSmsProvider } from './support/recording-sms-provider.js';
import { TEST_MUX_WEBHOOK_SECRET, testEnv } from './support/test-env.js';

let database: TestDatabase;
let db: Database;
let app: NestFastifyApplication;
const sms = new RecordingSmsProvider();
let counter = 0;

/** Stands in for the Mux API: hands out direct-upload IDs and remembers the passthrough. */
const mux = {
  uploads: new Map<string, string>(),
  createDirectUpload: vi.fn(({ passthrough }: { passthrough: string }) => {
    const id = `upload-${randomUUID()}`;
    mux.uploads.set(passthrough, id);
    return Promise.resolve({ id, url: `https://storage.googleapis.com/video-storage/${id}` });
  }),
} satisfies MuxClient & { uploads: Map<string, string> };

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = createDatabase({ url: database.url, applicationName: 'bholtav-api-media-test' });
  const env = testEnv({ DATABASE_URL: database.url });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(env)] })
    .overrideProvider(SMS_PROVIDER)
    .useValue(sms)
    .overrideProvider(MUX_CLIENT)
    .useValue(mux)
    .compile();
  // As in app.factory.ts: the webhook signature covers the raw body. (Nest's options type is a
  // class with only optional fields, so an object literal is what it expects.)
  const options = { rawBody: true };
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(), options);
  await configureApp(app, env);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
  await db.close();
  await database.drop();
});

async function signIn(): Promise<AuthSession> {
  counter += 1;
  const phone = `+9181000${String(counter).padStart(5, '0')}`;
  await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone } });
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/otp/verify',
    payload: {
      phone,
      code: sms.lastCode(phone),
      device: { installationId: `media-test-${String(counter)}`, platform: 'android' },
    },
  });
  return response.json<AuthSession>();
}

const auth = (session: AuthSession) => ({ authorization: `Bearer ${session.accessToken}` });

function createUpload(session: AuthSession, payload: Record<string, unknown>) {
  return app.inject({ method: 'POST', url: '/v1/media/uploads', headers: auth(session), payload });
}

/**
 * Sends the file the way a client does: multipart POST of the presigned fields + file. `type` is
 * sent as the form's Content-Type field (what S3 stores and checks against the policy), so a type
 * other than the declared one stands for a client that tampers with the signed fields.
 */
async function postToStorage(upload: MediaUpload['upload'], file: Buffer, type: string) {
  if (upload.method !== 'POST') throw new Error('expected a presigned POST');
  const form = new FormData();
  for (const [name, value] of Object.entries({ ...upload.fields, 'Content-Type': type })) {
    form.append(name, value);
  }
  form.append('file', new Blob([new Uint8Array(file)], { type }));
  return fetch(upload.url, { method: 'POST', body: form });
}

function webhook(event: Record<string, unknown>, secret = TEST_MUX_WEBHOOK_SECRET) {
  const body = JSON.stringify(event);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', secret)
    .update(`${String(timestamp)}.${body}`)
    .digest('hex');
  return app.inject({
    method: 'POST',
    url: '/v1/webhooks/mux',
    headers: {
      'content-type': 'application/json',
      'mux-signature': `t=${String(timestamp)},v1=${signature}`,
    },
    payload: body,
  });
}

async function eventsOf(mediaId: string): Promise<string[]> {
  const rows = await db.primary
    .select({ type: outboxEvents.eventType })
    .from(outboxEvents)
    .where(eq(outboxEvents.aggregateId, mediaId))
    .orderBy(outboxEvents.createdAt, outboxEvents.id);
  return rows.map((row) => row.type);
}

async function eventPayloadsOf(
  mediaId: string,
): Promise<{ type: string; payload: Record<string, unknown> }[]> {
  const rows = await db.primary
    .select({ type: outboxEvents.eventType, payload: outboxEvents.payload })
    .from(outboxEvents)
    .where(eq(outboxEvents.aggregateId, mediaId))
    .orderBy(outboxEvents.createdAt, outboxEvents.id);
  return rows;
}

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Buffer.from('not decoded by the API')]);

describe('image uploads', () => {
  it('issues a presigned POST, accepts the completed upload and queues processing', async () => {
    const session = await signIn();
    const created = await createUpload(session, {
      purpose: 'listing_photo',
      contentType: 'image/jpeg',
      byteSize: JPEG.length,
    });
    expect(created.statusCode).toBe(201);
    const { media: item, upload } = created.json<MediaUpload>();
    expect(item).toMatchObject({ purpose: 'listing_photo', status: 'pending_upload', image: null });

    // Not uploaded yet.
    const early = await app.inject({
      method: 'POST',
      url: `/v1/media/${item.id}/complete`,
      headers: auth(session),
    });
    expect(early.statusCode).toBe(400);
    expect(early.json<{ message: string }>().message).toBe('media.upload_missing');

    // Storage enforces the declared type and size.
    expect((await postToStorage(upload, JPEG, 'image/png')).ok).toBe(false);
    expect((await postToStorage(upload, Buffer.concat([JPEG, JPEG]), 'image/jpeg')).ok).toBe(false);
    expect((await postToStorage(upload, JPEG, 'image/jpeg')).ok).toBe(true);

    const completed = await app.inject({
      method: 'POST',
      url: `/v1/media/${item.id}/complete`,
      headers: auth(session),
    });
    expect(completed.statusCode).toBe(200);
    expect(completed.json<Media>().status).toBe('processing');
    expect(await eventsOf(item.id)).toEqual(['media.image_uploaded']);

    const again = await app.inject({
      method: 'POST',
      url: `/v1/media/${item.id}/complete`,
      headers: auth(session),
    });
    expect(again.statusCode).toBe(409);
  });

  it('refuses types and sizes outside the limits', async () => {
    const session = await signIn();
    for (const payload of [
      { purpose: 'listing_photo', contentType: 'image/svg+xml', byteSize: 100 },
      { purpose: 'listing_photo', contentType: 'image/jpeg', byteSize: 16 * 1024 * 1024 },
      { purpose: 'avatar', contentType: 'video/mp4', byteSize: 100 },
      { purpose: 'listing_photo', contentType: 'image/jpeg', byteSize: 0 },
    ]) {
      expect((await createUpload(session, payload)).statusCode).toBe(400);
    }
  });

  it("never shows or changes another user's media", async () => {
    const owner = await signIn();
    const other = await signIn();
    const { media: item } = (
      await createUpload(owner, { purpose: 'avatar', contentType: 'image/png', byteSize: 10 })
    ).json<MediaUpload>();
    for (const [method, url] of [
      ['GET', `/v1/media/${item.id}`],
      ['POST', `/v1/media/${item.id}/complete`],
      ['DELETE', `/v1/media/${item.id}`],
    ] as const) {
      const response = await app.inject({ method, url, headers: auth(other) });
      expect(response.statusCode).toBe(404);
    }
    const deleted = await app.inject({
      method: 'DELETE',
      url: `/v1/media/${item.id}`,
      headers: auth(owner),
    });
    expect(deleted.statusCode).toBe(204);
    expect(await eventsOf(item.id)).toEqual(['media.discarded']);
    const gone = await app.inject({
      method: 'GET',
      url: `/v1/media/${item.id}`,
      headers: auth(owner),
    });
    expect(gone.statusCode).toBe(404);
  });
});

describe('video uploads (Mux)', () => {
  async function createVideo(session: AuthSession): Promise<{ id: string; uploadId: string }> {
    const created = await createUpload(session, {
      purpose: 'listing_video',
      contentType: 'video/mp4',
      byteSize: 5_000_000,
    });
    expect(created.statusCode).toBe(201);
    const body = created.json<MediaUpload>();
    expect(body.upload.method).toBe('PUT');
    const uploadId = mux.uploads.get(body.media.id);
    if (uploadId === undefined) throw new Error('no Mux upload');
    return { id: body.media.id, uploadId };
  }

  function assetReady(id: string, assetId: string, duration: number) {
    return webhook({
      id: `evt-${randomUUID()}`,
      type: 'video.asset.ready',
      data: {
        id: assetId,
        passthrough: id,
        duration,
        playback_ids: [{ id: `play-${assetId}`, policy: 'public' }],
      },
    });
  }

  it('refuses unsigned or wrongly signed webhooks', async () => {
    const unsigned = await app.inject({
      method: 'POST',
      url: '/v1/webhooks/mux',
      headers: { 'content-type': 'application/json' },
      payload: { id: 'evt', type: 'video.asset.ready', data: {} },
    });
    expect(unsigned.statusCode).toBe(401);
    const forged = await webhook({ id: 'evt', type: 'video.asset.ready', data: {} }, 'guess');
    expect(forged.statusCode).toBe(401);
  });

  it('saves the playback ID of a 5–10 second video', async () => {
    const session = await signIn();
    const { id, uploadId } = await createVideo(session);
    const created = {
      id: `evt-${randomUUID()}`,
      type: 'video.upload.asset_created',
      data: { id: uploadId, asset_id: 'asset-ok', new_asset_settings: { passthrough: id } },
    };
    expect((await webhook(created)).statusCode).toBe(204);
    // A retried delivery is a no-op.
    expect((await webhook(created)).statusCode).toBe(204);
    expect((await assetReady(id, 'asset-ok', 7.2)).statusCode).toBe(204);

    const item = (
      await app.inject({ method: 'GET', url: `/v1/media/${id}`, headers: auth(session) })
    ).json<Media>();
    expect(item.status).toBe('ready');
    expect(item.video).toEqual({
      playbackId: 'play-asset-ok',
      durationSeconds: 7.2,
      streamUrl: 'https://stream.mux.com/play-asset-ok.m3u8',
      thumbnailUrl: 'https://image.mux.com/play-asset-ok/thumbnail.webp?time=1',
    });
  });

  it('fails videos shorter than 5 or longer than 10 seconds and removes them', async () => {
    const session = await signIn();
    for (const [duration, assetId] of [
      [3.9, 'asset-short'],
      [12, 'asset-long'],
    ] as const) {
      const { id } = await createVideo(session);
      expect((await assetReady(id, assetId, duration)).statusCode).toBe(204);
      const item = (
        await app.inject({ method: 'GET', url: `/v1/media/${id}`, headers: auth(session) })
      ).json<Media>();
      expect(item).toMatchObject({
        status: 'failed',
        failureReason: 'media.video_duration_out_of_range',
        video: null,
      });
      expect(await eventsOf(id)).toEqual(['media.discarded']);
    }
  });
});

describe('trimmed videos (Mux clip)', () => {
  const CLIP = { startSeconds: 30, endSeconds: 38.5 };

  async function createTrimmed(
    session: AuthSession,
    clip: { startSeconds: number; endSeconds: number } = CLIP,
  ): Promise<{ id: string; uploadId: string }> {
    const created = await createUpload(session, {
      purpose: 'listing_video',
      contentType: 'video/mp4',
      byteSize: 40_000_000,
      clip,
    });
    expect(created.statusCode).toBe(201);
    const body = created.json<MediaUpload>();
    const uploadId = mux.uploads.get(body.media.id);
    if (uploadId === undefined) throw new Error('no Mux upload');
    return { id: body.media.id, uploadId };
  }

  /** The uploaded source is ready (Mux sends the upload ID, no playback is needed). */
  function sourceReady(id: string, uploadId: string, assetId: string, duration: number) {
    return webhook({
      id: `evt-${randomUUID()}`,
      type: 'video.asset.ready',
      data: {
        id: assetId,
        upload_id: uploadId,
        passthrough: id,
        duration,
        playback_ids: [{ id: `play-${assetId}`, policy: 'public' }],
      },
    });
  }

  /** An event about a clip asset (Mux sets source_asset_id; our passthrough comes back). */
  function clipEvent(
    type: string,
    id: string,
    clipAssetId: string,
    sourceAssetId: string,
    duration?: number,
  ) {
    return webhook({
      id: `evt-${randomUUID()}`,
      type,
      data: {
        id: clipAssetId,
        source_asset_id: sourceAssetId,
        passthrough: id,
        ...(duration === undefined
          ? {}
          : { duration, playback_ids: [{ id: `play-${clipAssetId}`, policy: 'public' }] }),
      },
    });
  }

  async function mediaOf(session: AuthSession, id: string): Promise<Media> {
    return (
      await app.inject({ method: 'GET', url: `/v1/media/${id}`, headers: auth(session) })
    ).json<Media>();
  }

  async function rowOf(id: string) {
    const [row] = await db.primary.select().from(media).where(eq(media.id, id));
    if (row === undefined) throw new Error('no media row');
    return row;
  }

  it('stores the window, and refuses it for photos or outside 5–10 seconds', async () => {
    const session = await signIn();
    const { id } = await createTrimmed(session);
    expect(await rowOf(id)).toMatchObject({
      clipStartSeconds: 30,
      clipEndSeconds: 38.5,
      muxClipAssetId: null,
    });
    for (const payload of [
      { purpose: 'listing_photo', contentType: 'image/jpeg', byteSize: 100, clip: CLIP },
      {
        purpose: 'listing_video',
        contentType: 'video/mp4',
        byteSize: 100,
        clip: { startSeconds: 0, endSeconds: 3 },
      },
      {
        purpose: 'listing_video',
        contentType: 'video/mp4',
        byteSize: 100,
        clip: { startSeconds: 175, endSeconds: 185 },
      },
    ]) {
      const refused = await createUpload(session, payload);
      expect(refused.statusCode).toBe(400);
    }
  });

  it('asks for the clip once the source is ready, then serves the clip and drops the source', async () => {
    const session = await signIn();
    const { id, uploadId } = await createTrimmed(session);
    const ready = await sourceReady(id, uploadId, 'source-ok', 95.4);
    expect(ready.statusCode).toBe(204);
    expect(await eventPayloadsOf(id)).toEqual([
      {
        type: 'media.video_clip_requested',
        payload: { mediaId: id, sourceAssetId: 'source-ok', startSeconds: 30, endSeconds: 38.5 },
      },
    ]);
    // The source is not served: still processing.
    expect(await mediaOf(session, id)).toMatchObject({ status: 'processing', video: null });

    // The worker recorded the clip asset.
    await db.primary.update(media).set({ muxClipAssetId: 'clip-ok' }).where(eq(media.id, id));
    const created = await clipEvent('video.asset.created', id, 'clip-ok', 'source-ok');
    expect(created.statusCode).toBe(204);
    const clipReady = {
      id: `evt-${randomUUID()}`,
      type: 'video.asset.ready',
      data: {
        id: 'clip-ok',
        source_asset_id: 'source-ok',
        passthrough: id,
        duration: 8.52,
        playback_ids: [{ id: 'play-clip-ok', policy: 'public' }],
      },
    };
    expect((await webhook(clipReady)).statusCode).toBe(204);
    // A retried delivery is a no-op.
    expect((await webhook(clipReady)).statusCode).toBe(204);

    const item = await mediaOf(session, id);
    expect(item.status).toBe('ready');
    expect(item.video).toMatchObject({ playbackId: 'play-clip-ok', durationSeconds: 8.52 });
    expect(await eventPayloadsOf(id)).toEqual([
      expect.objectContaining({ type: 'media.video_clip_requested' }),
      {
        type: 'media.video_asset_unused',
        payload: { mediaId: id, assetId: 'source-ok' },
      },
    ]);

    // Another ready event of the source changes nothing.
    expect((await sourceReady(id, uploadId, 'source-ok', 95.4)).statusCode).toBe(204);
    expect(await eventPayloadsOf(id)).toHaveLength(2);
  });

  it('adopts a clip whose ready event arrives before the worker stored it, and deletes duplicates', async () => {
    const session = await signIn();
    const { id, uploadId } = await createTrimmed(session);
    await sourceReady(id, uploadId, 'source-race', 60);
    expect(
      (await clipEvent('video.asset.ready', id, 'clip-first', 'source-race', 8.5)).statusCode,
    ).toBe(204);
    expect(await rowOf(id)).toMatchObject({ status: 'ready', muxClipAssetId: 'clip-first' });

    // A second clip of the same media (a retried worker job): deleted at Mux.
    await clipEvent('video.asset.ready', id, 'clip-second', 'source-race', 8.5);
    await clipEvent('video.asset.errored', id, 'clip-third', 'source-race');
    expect(await rowOf(id)).toMatchObject({
      status: 'ready',
      muxClipAssetId: 'clip-first',
      muxPlaybackId: 'play-clip-first',
    });
    const unused = (await eventPayloadsOf(id))
      .filter((event) => event.type === 'media.video_asset_unused')
      .map((event) => event.payload.assetId);
    expect(unused).toEqual(['source-race', 'clip-second', 'clip-third']);
  });

  it('cuts the window to the measured end within the rounding tolerance', async () => {
    const session = await signIn();
    const { id, uploadId } = await createTrimmed(session, { startSeconds: 2, endSeconds: 12 });
    await sourceReady(id, uploadId, 'source-tol', 11.8);
    expect(await eventPayloadsOf(id)).toEqual([
      {
        type: 'media.video_clip_requested',
        payload: { mediaId: id, sourceAssetId: 'source-tol', startSeconds: 2, endSeconds: 11.8 },
      },
    ]);
  });

  it('fails a source that is too short for the window or longer than allowed', async () => {
    const session = await signIn();
    for (const [duration, assetId] of [
      [20, 'source-short'],
      [181, 'source-long'],
    ] as const) {
      const { id, uploadId } = await createTrimmed(session);
      expect((await sourceReady(id, uploadId, assetId, duration)).statusCode).toBe(204);
      expect(await mediaOf(session, id)).toMatchObject({
        status: 'failed',
        failureReason: 'media.video_duration_out_of_range',
      });
      expect(await eventsOf(id)).toEqual(['media.discarded']);
    }
  });

  it('fails a clip of the wrong length, or one Mux could not make', async () => {
    const session = await signIn();
    const wrong = await createTrimmed(session);
    await sourceReady(wrong.id, wrong.uploadId, 'source-wrong', 60);
    await clipEvent('video.asset.ready', wrong.id, 'clip-wrong', 'source-wrong', 3.2);
    expect(await mediaOf(session, wrong.id)).toMatchObject({
      status: 'failed',
      failureReason: 'media.video_duration_out_of_range',
    });
    // The discard removes both the source and the clip (recorded before failing).
    expect(await rowOf(wrong.id)).toMatchObject({
      muxAssetId: 'source-wrong',
      muxClipAssetId: 'clip-wrong',
    });
    expect(await eventsOf(wrong.id)).toEqual(['media.video_clip_requested', 'media.discarded']);

    const errored = await createTrimmed(session);
    await sourceReady(errored.id, errored.uploadId, 'source-err', 60);
    await db.primary
      .update(media)
      .set({ muxClipAssetId: 'clip-err' })
      .where(eq(media.id, errored.id));
    await clipEvent('video.asset.errored', errored.id, 'clip-err', 'source-err');
    expect(await mediaOf(session, errored.id)).toMatchObject({
      status: 'failed',
      failureReason: 'media.video_failed',
    });
  });

  it('removes a clip that becomes ready after its video was deleted', async () => {
    const session = await signIn();
    const { id, uploadId } = await createTrimmed(session);
    await sourceReady(id, uploadId, 'source-del', 60);
    await db.primary.update(media).set({ muxClipAssetId: 'clip-del' }).where(eq(media.id, id));
    const deleted = await app.inject({
      method: 'DELETE',
      url: `/v1/media/${id}`,
      headers: auth(session),
    });
    expect(deleted.statusCode).toBe(204);
    await clipEvent('video.asset.ready', id, 'clip-del', 'source-del', 8);
    // An unrecorded clip of deleted media is deleted on its own.
    await clipEvent('video.asset.ready', id, 'clip-orphan', 'source-del', 8);
    expect(await eventsOf(id)).toEqual([
      'media.video_clip_requested',
      'media.discarded',
      'media.discarded',
      'media.video_asset_unused',
    ]);
    expect((await rowOf(id)).status).toBe('deleted');
  });
});

describe('profile photo', () => {
  it('accepts only your own processed avatar, and deletes the one it replaces', async () => {
    const session = await signIn();
    const other = await signIn();
    const avatar = async (owner: AuthSession): Promise<string> =>
      (
        await createUpload(owner, { purpose: 'avatar', contentType: 'image/png', byteSize: 10 })
      ).json<MediaUpload>().media.id;
    /** What the worker does once the image is processed. */
    const markReady = async (id: string) => {
      const variant = (name: 'thumb' | 'medium' | 'large', size: number) => ({
        key: imageVariantKey(id, name),
        width: size,
        height: size,
      });
      await db.primary
        .update(media)
        .set({
          status: 'ready',
          width: 600,
          height: 600,
          variants: {
            thumb: variant('thumb', 96),
            medium: variant('medium', 256),
            large: variant('large', 512),
          },
          processedAt: new Date(),
        })
        .where(eq(media.id, id));
    };
    const save = (avatarMediaId: string | null) =>
      app.inject({
        method: 'PUT',
        url: '/v1/me/profile',
        headers: auth(session),
        payload: {
          displayName: 'Ravi',
          defaultLocation: null,
          defaultLocality: null,
          preferredLanguage: 'en',
          avatarMediaId,
        },
      });

    const first = await avatar(session);
    // Not processed yet.
    expect((await save(first)).statusCode).toBe(400);
    await markReady(first);
    // Someone else's photo.
    const foreign = await avatar(other);
    await markReady(foreign);
    expect((await save(foreign)).statusCode).toBe(400);

    const saved = await save(first);
    expect(saved.statusCode).toBe(200);
    expect(saved.json<MyProfile>().avatar).toEqual({
      mediaId: first,
      thumbUrl: `http://localhost:9000/bholtav-media/images/${first}/thumb.webp`,
      mediumUrl: `http://localhost:9000/bholtav-media/images/${first}/medium.webp`,
      largeUrl: `http://localhost:9000/bholtav-media/images/${first}/large.webp`,
    });

    const second = await avatar(session);
    await markReady(second);
    expect((await save(second)).json<MyProfile>().avatar?.mediaId).toBe(second);
    const [replaced] = await db.primary.select().from(media).where(eq(media.id, first));
    expect(replaced?.status).toBe('deleted');

    const removed = await save(null);
    expect(removed.json<MyProfile>().avatar).toBeNull();
  });
});
