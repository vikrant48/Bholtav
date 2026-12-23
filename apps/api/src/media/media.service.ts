import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  eq,
  isPrivateMediaPurpose,
  listingMedia,
  type Media as MediaRow,
  mediaUploadKey,
  messages,
} from '@bholtav/db';
import {
  CHAT_IMAGE_URL_TTL_SECONDS,
  type CreateMediaUploadRequest,
  isVideoPurpose,
  MAX_IMAGE_BYTES,
  type Media,
  MediaErrorCode,
  type MediaUpload,
} from '@bholtav/validation';
import { ENV, type Env } from '../config/env.js';
import { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import {
  IMAGE_UPLOAD_EXPIRY_SECONDS,
  IMAGE_UPLOAD_URL_TTL_SECONDS,
  MAX_PENDING_UPLOADS_PER_USER,
  UPLOADS_PER_HOUR_PER_USER,
  VIDEO_UPLOAD_EXPIRY_SECONDS,
  VIDEO_UPLOAD_URL_TTL_SECONDS,
} from './media.constants.js';
import { MediaRepository } from './media.repository.js';
import { type PrivateImageUrls, toMedia } from './media.view.js';
import { MUX_CLIENT, type MuxClient } from './mux.client.js';
import { StorageService } from './storage.service.js';

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  constructor(
    private readonly repository: MediaRepository,
    private readonly storage: StorageService,
    private readonly rateLimiter: RateLimiter,
    @Inject(MUX_CLIENT) private readonly mux: MuxClient | null,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * Creates a media item and the URL to upload its file to: a presigned storage form for images,
   * a Mux direct-upload URL for the listing video.
   */
  async createUpload(
    ownerId: string,
    input: CreateMediaUploadRequest,
    now = new Date(),
  ): Promise<MediaUpload> {
    const video = isVideoPurpose(input.purpose);
    if (video && this.mux === null) {
      throw new ServiceUnavailableException(MediaErrorCode.VideoUnavailable);
    }
    await this.rateLimiter.consume('user:media-upload', ownerId, {
      limit: UPLOADS_PER_HOUR_PER_USER,
      windowSeconds: 3600,
    });
    if ((await this.repository.countPending(ownerId)) >= MAX_PENDING_UPLOADS_PER_USER) {
      throw new ConflictException(MediaErrorCode.TooManyPending);
    }

    const id = await this.repository.newId();
    const expiresAt = (seconds: number) => new Date(now.getTime() + seconds * 1000);
    const base = {
      id,
      ownerId,
      purpose: input.purpose,
      contentType: input.contentType,
      byteSize: input.byteSize,
    };

    if (video) {
      if (this.mux === null) throw new ServiceUnavailableException(MediaErrorCode.VideoUnavailable);
      const upload = await this.mux.createDirectUpload({
        passthrough: id,
        corsOrigin: this.env.MUX_CORS_ORIGIN,
        timeoutSeconds: VIDEO_UPLOAD_URL_TTL_SECONDS,
      });
      const row = await this.repository.insert({
        ...base,
        storageKey: null,
        muxUploadId: upload.id,
        // The window to keep of a longer video; the webhook asks for the clip once it is ready.
        clipStartSeconds: input.clip?.startSeconds ?? null,
        clipEndSeconds: input.clip?.endSeconds ?? null,
        uploadExpiresAt: expiresAt(VIDEO_UPLOAD_EXPIRY_SECONDS),
      });
      return {
        media: toMedia(row, this.env.MEDIA_PUBLIC_BASE_URL),
        upload: {
          method: 'PUT',
          url: upload.url,
          expiresAt: expiresAt(VIDEO_UPLOAD_URL_TTL_SECONDS).toISOString(),
        },
      };
    }

    const key = mediaUploadKey(id);
    const row = await this.repository.insert({
      ...base,
      storageKey: key,
      uploadExpiresAt: expiresAt(IMAGE_UPLOAD_EXPIRY_SECONDS),
    });
    // Storage accepts at most the declared size (never more than the limit for images).
    const post = await this.storage.presignUpload(
      key,
      input.contentType,
      Math.min(input.byteSize, MAX_IMAGE_BYTES),
      IMAGE_UPLOAD_URL_TTL_SECONDS,
    );
    return {
      media: toMedia(row, this.env.MEDIA_PUBLIC_BASE_URL),
      upload: {
        method: 'POST',
        url: post.url,
        fields: post.fields,
        expiresAt: expiresAt(IMAGE_UPLOAD_URL_TTL_SECONDS).toISOString(),
      },
    };
  }

  /** The client finished uploading an image: check it arrived, then process it. */
  async complete(ownerId: string, id: string): Promise<Media> {
    const current = await this.repository.findOwned(ownerId, id);
    if (current === undefined) throw new NotFoundException(MediaErrorCode.NotFound);
    if (current.status !== 'pending_upload' || current.storageKey === null) {
      throw new ConflictException(MediaErrorCode.NotPending);
    }
    const size = await this.storage.objectSize(current.storageKey);
    if (size === undefined || size > MAX_IMAGE_BYTES) {
      throw new BadRequestException(MediaErrorCode.UploadMissing);
    }
    const row = await this.repository.primary.transaction(async (tx) => {
      const locked = await this.repository.lockOwned(tx, ownerId, id);
      if (locked?.status !== 'pending_upload') {
        throw new ConflictException(MediaErrorCode.NotPending);
      }
      return this.repository.markUploaded(tx, id);
    });
    return toMedia(row, this.env.MEDIA_PUBLIC_BASE_URL);
  }

  async get(ownerId: string, id: string): Promise<Media> {
    const row = await this.repository.findOwned(ownerId, id);
    if (row === undefined || row.status === 'deleted') {
      throw new NotFoundException(MediaErrorCode.NotFound);
    }
    return toMedia(row, this.env.MEDIA_PUBLIC_BASE_URL, await this.privateUrls(row));
  }

  /**
   * Signed links to a ready private image (a chat photo, Step 14), for its owner only. Undefined
   * for public media and unprocessed uploads.
   */
  private async privateUrls(row: MediaRow): Promise<PrivateImageUrls | undefined> {
    if (!isPrivateMediaPurpose(row.purpose) || row.status !== 'ready' || row.variants === null) {
      return undefined;
    }
    const { thumb, medium, large } = row.variants;
    const [thumbUrl, mediumUrl, largeUrl] = await Promise.all(
      [thumb, medium, large].map((variant) =>
        this.storage.presignDownload(variant.key, CHAT_IMAGE_URL_TTL_SECONDS),
      ),
    );
    if (thumbUrl === undefined || mediumUrl === undefined || largeUrl === undefined) {
      return undefined;
    }
    return { thumb: thumbUrl, medium: mediumUrl, large: largeUrl };
  }

  /**
   * Deletes the owner's media unless a listing or a chat message uses it; its files are removed by
   * the worker.
   */
  async delete(ownerId: string, id: string): Promise<void> {
    await this.repository.primary.transaction(async (tx) => {
      const row = await this.repository.lockOwned(tx, ownerId, id);
      if (row === undefined || row.status === 'deleted') {
        throw new NotFoundException(MediaErrorCode.NotFound);
      }
      const [used] = await tx
        .select({ listingId: listingMedia.listingId })
        .from(listingMedia)
        .where(eq(listingMedia.mediaId, id))
        .limit(1);
      if (used !== undefined) throw new ConflictException(MediaErrorCode.InUse);
      // A photo sent in a chat belongs to that conversation now (the other member sees it).
      if (row.purpose === 'chat_image') {
        const [sent] = await tx
          .select({ id: messages.id })
          .from(messages)
          .where(eq(messages.mediaId, id))
          .limit(1);
        if (sent !== undefined) throw new ConflictException(MediaErrorCode.InUse);
      }
      await this.repository.markDeleted(tx, [id]);
    });
    this.logger.log(`Media ${id} deleted by its owner`);
  }
}
