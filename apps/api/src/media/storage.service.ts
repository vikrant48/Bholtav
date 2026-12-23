import {
  GetObjectCommand,
  HeadObjectCommand,
  NotFound,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';

export interface PresignedPost {
  readonly url: string;
  readonly fields: Record<string, string>;
}

function clientConfig(env: Env, endpoint: string | undefined): S3ClientConfig {
  return {
    region: env.S3_REGION,
    ...(endpoint === undefined ? {} : { endpoint }),
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    ...(env.S3_ACCESS_KEY_ID !== undefined && env.S3_SECRET_ACCESS_KEY !== undefined
      ? {
          credentials: {
            accessKeyId: env.S3_ACCESS_KEY_ID,
            secretAccessKey: env.S3_SECRET_ACCESS_KEY,
          },
        }
      : {}),
  };
}

/** The media bucket (S3; MinIO locally). */
@Injectable()
export class StorageService implements OnApplicationShutdown {
  private readonly client: S3Client;
  /** Signs URLs with the endpoint clients can reach (POST policies are not bound to the host). */
  private readonly publicClient: S3Client;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.client = new S3Client(clientConfig(env, env.S3_ENDPOINT));
    this.publicClient = new S3Client(clientConfig(env, env.S3_PUBLIC_ENDPOINT ?? env.S3_ENDPOINT));
  }

  /**
   * A browser/app form upload straight to storage. Storage itself refuses a different key, a
   * different Content-Type or a file outside 1..maxBytes, and the URL expires after `expiresIn`.
   */
  presignUpload(
    key: string,
    contentType: string,
    maxBytes: number,
    expiresIn: number,
  ): Promise<PresignedPost> {
    return createPresignedPost(this.publicClient, {
      Bucket: this.env.S3_BUCKET,
      Key: key,
      Conditions: [
        ['eq', '$key', key],
        ['eq', '$Content-Type', contentType],
        ['content-length-range', 1, maxBytes],
      ],
      Fields: { 'Content-Type': contentType },
      Expires: expiresIn,
    });
  }

  /**
   * A short-lived download link to a private object (chat photos, Step 14). Signed with the
   * endpoint clients can reach. Made locally (no request to storage), so it is cheap to make one
   * per response; never cache it in a shared cache.
   */
  presignDownload(key: string, expiresIn: number): Promise<string> {
    return getSignedUrl(
      this.publicClient,
      new GetObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key }),
      { expiresIn },
    );
  }

  /** Size of an uploaded object, or undefined if there is none. */
  async objectSize(key: string): Promise<number | undefined> {
    try {
      const head = await this.client.send(
        new HeadObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key }),
      );
      return head.ContentLength;
    } catch (error) {
      if (error instanceof NotFound || (error as { name?: string }).name === 'NotFound')
        return undefined;
      throw error;
    }
  }

  onApplicationShutdown(): void {
    this.client.destroy();
    this.publicClient.destroy();
  }
}
