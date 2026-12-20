import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  count,
  type Database,
  enqueueOutboxEvent,
  eq,
  inArray,
  media,
  type Media as MediaRow,
  type NewMedia,
  sql,
  type Tx,
  type VideoAssetUnusedPayload,
  type VideoClipRequestedPayload,
  webhookEvents,
} from '@bholtav/db';
import type { MediaErrorCode } from '@bholtav/validation';
import { DATABASE } from '../database/database.module.js';
import { MediaEvent } from './media.constants.js';

type Executor = Database['primary'] | Tx;

/** Changes the Mux webhook applies to a video. */
export interface VideoUpdate {
  readonly muxAssetId?: string;
  readonly muxClipAssetId?: string;
  readonly muxPlaybackId?: string;
  readonly durationSeconds?: number;
}

@Injectable()
export class MediaRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  /** A new time-ordered ID, so the storage key and Mux passthrough are known before the insert. */
  async newId(): Promise<string> {
    const result = await this.database.primary.execute<{ id: string }>(
      sql`SELECT uuid_generate_v7() AS id`,
    );
    const id = result.rows[0]?.id;
    if (id === undefined) throw new Error('uuid_generate_v7 returned no row');
    return id;
  }

  async insert(values: NewMedia): Promise<MediaRow> {
    const [row] = await this.database.primary.insert(media).values(values).returning();
    if (row === undefined) throw new Error('media insert returned no row');
    return row;
  }

  /** The owner's media item (other users' media is never returned). */
  async findOwned(
    ownerId: string,
    id: string,
    executor: Executor = this.database.primary,
  ): Promise<MediaRow | undefined> {
    const [row] = await executor
      .select()
      .from(media)
      .where(and(eq(media.id, id), eq(media.ownerId, ownerId)));
    return row;
  }

  async lockOwned(tx: Tx, ownerId: string, id: string): Promise<MediaRow | undefined> {
    const [row] = await tx
      .select()
      .from(media)
      .where(and(eq(media.id, id), eq(media.ownerId, ownerId)))
      .for('update');
    return row;
  }

  async countPending(ownerId: string): Promise<number> {
    const [row] = await this.database.primary
      .select({ value: count() })
      .from(media)
      .where(and(eq(media.ownerId, ownerId), eq(media.status, 'pending_upload')));
    return row?.value ?? 0;
  }

  /** Image upload received: processing starts (the worker picks up the event). */
  async markUploaded(tx: Tx, id: string): Promise<MediaRow> {
    const [row] = await tx
      .update(media)
      .set({ status: 'processing' })
      .where(eq(media.id, id))
      .returning();
    if (row === undefined) throw new Error(`media ${id} vanished`);
    await enqueueOutboxEvent(tx, {
      aggregateType: 'media',
      aggregateId: id,
      eventType: MediaEvent.ImageUploaded,
      payload: { mediaId: id },
    });
    return row;
  }

  /** Marks media deleted and schedules the removal of its files. */
  async markDeleted(tx: Tx, ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await tx
      .update(media)
      .set({ status: 'deleted', deletedAt: sql`now()`, failureReason: null })
      .where(inArray(media.id, [...ids]));
    for (const id of ids) await this.discard(tx, id);
  }

  /** Marks media failed (never shown) and schedules the removal of its files. */
  async markFailed(tx: Tx, id: string, reason: MediaErrorCode): Promise<void> {
    await tx.update(media).set({ status: 'failed', failureReason: reason }).where(eq(media.id, id));
    await this.discard(tx, id);
  }

  /** Every media item of a user that is not deleted yet (account deletion). */
  async liveIdsOf(tx: Tx, ownerId: string): Promise<string[]> {
    const rows = await tx
      .select({ id: media.id })
      .from(media)
      .where(and(eq(media.ownerId, ownerId), sql`${media.status} <> 'deleted'`))
      .for('update');
    return rows.map((row) => row.id);
  }

  // ---- Mux webhook ---------------------------------------------------------------------------

  /**
   * Records a webhook delivery; false if it was handled before (Mux retries deliveries). Call it in
   * the transaction that applies the event, so a failed handling is retried.
   */
  async claimWebhookEvent(tx: Tx, eventId: string, eventType: string): Promise<boolean> {
    const inserted = await tx
      .insert(webhookEvents)
      .values({ provider: 'mux', eventId, eventType })
      .onConflictDoNothing()
      .returning({ eventId: webhookEvents.eventId });
    return inserted.length > 0;
  }

  /**
   * The video a Mux event is about: by our ID (passthrough), else by upload ID, else by asset ID
   * (the uploaded asset or the clip asset).
   */
  async lockVideo(
    tx: Tx,
    ref: { mediaId?: string; muxUploadId?: string; muxAssetId?: string },
  ): Promise<MediaRow | undefined> {
    const conditions = [
      ref.mediaId === undefined ? undefined : eq(media.id, ref.mediaId),
      ref.muxUploadId === undefined ? undefined : eq(media.muxUploadId, ref.muxUploadId),
      ref.muxAssetId === undefined ? undefined : eq(media.muxAssetId, ref.muxAssetId),
      ref.muxAssetId === undefined ? undefined : eq(media.muxClipAssetId, ref.muxAssetId),
    ].filter((condition) => condition !== undefined);
    for (const condition of conditions) {
      const [row] = await tx
        .select()
        .from(media)
        .where(and(condition, eq(media.purpose, 'listing_video')))
        .for('update');
      if (row !== undefined) return row;
    }
    return undefined;
  }

  async updateVideo(tx: Tx, id: string, update: VideoUpdate, ready: boolean): Promise<void> {
    await tx
      .update(media)
      .set({
        ...update,
        ...(ready ? { status: 'ready', processedAt: sql`now()` } : {}),
      })
      .where(eq(media.id, id));
  }

  async markProcessing(tx: Tx, id: string): Promise<void> {
    await tx.update(media).set({ status: 'processing' }).where(eq(media.id, id));
  }

  /** The source of a trimmed video is ready: the worker asks Mux for the clip asset. */
  async requestClip(tx: Tx, payload: VideoClipRequestedPayload): Promise<void> {
    await enqueueOutboxEvent(tx, {
      aggregateType: 'media',
      aggregateId: payload.mediaId,
      eventType: MediaEvent.VideoClipRequested,
      payload: { ...payload },
    });
  }

  /** A Mux asset of the media is not needed (any more): the worker deletes it at Mux. */
  async discardAsset(tx: Tx, payload: VideoAssetUnusedPayload): Promise<void> {
    await enqueueOutboxEvent(tx, {
      aggregateType: 'media',
      aggregateId: payload.mediaId,
      eventType: MediaEvent.VideoAssetUnused,
      payload: { ...payload },
    });
  }

  /** Schedules file cleanup again (e.g. a video asset appeared after its media was deleted). */
  async discardAgain(tx: Tx, id: string): Promise<void> {
    await this.discard(tx, id);
  }

  private async discard(tx: Tx, id: string): Promise<void> {
    await enqueueOutboxEvent(tx, {
      aggregateType: 'media',
      aggregateId: id,
      eventType: MediaEvent.Discarded,
      payload: { mediaId: id },
    });
  }
}
