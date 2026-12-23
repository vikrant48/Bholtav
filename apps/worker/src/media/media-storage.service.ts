import type { Readable } from 'node:stream';
import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { ENV, type Env } from '../config/env.js';

/** The object is larger than the caller allows (it is never read whole into memory). */
export class ObjectTooLargeError extends Error {
  constructor(key: string, maxBytes: number) {
    super(`${key} is larger than ${String(maxBytes)} bytes`);
  }
}

/** Processed images never change (new upload = new media ID), so CDNs may keep them forever. */
const IMMUTABLE = 'public, max-age=31536000, immutable';
/**
 * Private images (chat photos) are read through presigned links only: browsers may keep them, no
 * shared cache (CDN, proxy) may.
 */
const PRIVATE_IMMUTABLE = 'private, max-age=86400, immutable';

/** `public`: served by the CDN (`images/`). `private`: signed links only (`private/`). */
export type ImageVisibility = 'public' | 'private';

/** The media bucket, as the worker uses it: read uploads, write processed images, delete files. */
@Injectable()
export class MediaStorageService implements OnApplicationShutdown {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(@Inject(ENV) env: Env) {
    this.bucket = env.S3_BUCKET;
    this.client = new S3Client({
      region: env.S3_REGION,
      ...(env.S3_ENDPOINT === undefined ? {} : { endpoint: env.S3_ENDPOINT }),
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      ...(env.S3_ACCESS_KEY_ID !== undefined && env.S3_SECRET_ACCESS_KEY !== undefined
        ? {
            credentials: {
              accessKeyId: env.S3_ACCESS_KEY_ID,
              secretAccessKey: env.S3_SECRET_ACCESS_KEY,
            },
          }
        : {}),
    });
  }

  /**
   * The object's bytes, or undefined if it does not exist. Stops reading (and throws
   * ObjectTooLargeError) past `maxBytes`, whatever size the object claims.
   */
  async read(key: string, maxBytes: number): Promise<Buffer | undefined> {
    let response;
    try {
      response = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (error) {
      if (error instanceof NoSuchKey) return undefined;
      throw error;
    }
    // In Node.js the body is a Readable stream.
    const body = response.Body as Readable | undefined;
    if (body === undefined) return Buffer.alloc(0);
    if (response.ContentLength !== undefined && response.ContentLength > maxBytes) {
      body.destroy();
      throw new ObjectTooLargeError(key, maxBytes);
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of body as AsyncIterable<Buffer>) {
      size += chunk.byteLength;
      if (size > maxBytes) {
        body.destroy();
        throw new ObjectTooLargeError(key, maxBytes);
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  }

  async writeImage(
    key: string,
    data: Buffer,
    visibility: ImageVisibility = 'public',
  ): Promise<void> {
    const isPublicKey = key.startsWith('images/');
    if (isPublicKey !== (visibility === 'public')) {
      // A private image under the public prefix would be readable by anyone (and vice versa).
      throw new Error(`${visibility} image cannot be stored at ${key}`);
    }
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: data,
        ContentType: 'image/webp',
        CacheControl: visibility === 'public' ? IMMUTABLE : PRIVATE_IMMUTABLE,
      }),
    );
  }

  /** Deletes the objects (missing ones are fine). */
  async delete(keys: readonly string[]): Promise<void> {
    if (keys.length === 0) return;
    const response = await this.client.send(
      new DeleteObjectsCommand({
        Bucket: this.bucket,
        Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
      }),
    );
    const failed = response.Errors ?? [];
    if (failed.length > 0) {
      const detail = failed.map((error) => `${error.Key ?? '?'}: ${error.Code ?? '?'}`).join(', ');
      throw new Error(`Could not delete ${detail}`);
    }
  }

  onApplicationShutdown(): void {
    this.client.destroy();
  }
}
