/** A clip of an existing asset (https://docs.mux.com/guides/create-clips-from-your-videos). */
export interface MuxClipInput {
  readonly sourceAssetId: string;
  /** Seconds from the start of the source. */
  readonly startSeconds: number;
  readonly endSeconds: number;
  /** Our media ID: comes back in every webhook of the clip asset. */
  readonly passthrough: string;
}

/** Mux Video API calls the worker makes (https://docs.mux.com/api-reference/video). */
export interface MuxApi {
  /** Deletes an asset (its stream and thumbnails). An asset already gone is fine. */
  deleteAsset(assetId: string): Promise<void>;
  /**
   * Cancels a direct upload that never produced an asset. Uploads already cancelled, timed out or
   * turned into an asset are fine (the asset is deleted separately).
   */
  cancelUpload(uploadId: string): Promise<void>;
  /** Creates a new asset from a part of an existing one; returns the new asset's ID. */
  createClip(input: MuxClipInput): Promise<{ readonly assetId: string }>;
}

/** Injection token; `null` when Mux is not configured. */
export const MUX_API = Symbol('MUX_API');

/** Mux answered with an error status. */
export class MuxRequestError extends Error {
  constructor(
    action: string,
    readonly status: number,
  ) {
    super(`Mux ${action} failed with HTTP ${String(status)}`);
    this.name = 'MuxRequestError';
  }

  /**
   * A 4xx other than 408/429: the request itself is refused (e.g. the source asset is gone), so
   * retrying cannot help.
   */
  get permanent(): boolean {
    return this.status >= 400 && this.status < 500 && this.status !== 408 && this.status !== 429;
  }
}

interface MuxAssetResponse {
  data?: { id?: unknown };
}

export class MuxHttpApi implements MuxApi {
  constructor(
    private readonly tokenId: string,
    private readonly tokenSecret: string,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly baseUrl = 'https://api.mux.com',
  ) {}

  async deleteAsset(assetId: string): Promise<void> {
    const status = await this.call('DELETE', `/video/v1/assets/${encodeURIComponent(assetId)}`);
    if (status === 404) return;
    this.check('delete asset', status);
  }

  async cancelUpload(uploadId: string): Promise<void> {
    const status = await this.call(
      'PUT',
      `/video/v1/uploads/${encodeURIComponent(uploadId)}/cancel`,
    );
    // 404: unknown upload; 400/409/422: not waiting any more (cancelled, timed out, asset created).
    if ([400, 404, 409, 422].includes(status)) return;
    this.check('cancel upload', status);
  }

  async createClip(input: MuxClipInput): Promise<{ readonly assetId: string }> {
    const response = await this.fetchFn(`${this.baseUrl}/video/v1/assets`, {
      method: 'POST',
      headers: { authorization: this.authorization(), 'content-type': 'application/json' },
      body: JSON.stringify({
        input: [
          {
            url: `mux://assets/${input.sourceAssetId}`,
            start_time: input.startSeconds,
            end_time: input.endSeconds,
          },
        ],
        playback_policy: ['public'],
        video_quality: 'basic',
        passthrough: input.passthrough,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new MuxRequestError('create clip', response.status);
    }
    const body = (await response.json()) as MuxAssetResponse;
    const assetId = body.data?.id;
    if (typeof assetId !== 'string' || assetId === '') {
      throw new Error('Mux create clip returned no asset ID');
    }
    return { assetId };
  }

  private async call(method: string, path: string): Promise<number> {
    const response = await this.fetchFn(`${this.baseUrl}${path}`, {
      method,
      headers: { authorization: this.authorization() },
      signal: AbortSignal.timeout(10_000),
    });
    await response.body?.cancel();
    return response.status;
  }

  private authorization(): string {
    return `Basic ${Buffer.from(`${this.tokenId}:${this.tokenSecret}`).toString('base64')}`;
  }

  private check(action: string, status: number): void {
    if (status < 200 || status >= 300) throw new MuxRequestError(action, status);
  }
}
