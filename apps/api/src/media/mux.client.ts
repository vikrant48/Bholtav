/** Mux Video API calls the API makes (https://docs.mux.com/api-reference/video). */
export interface MuxDirectUpload {
  readonly id: string;
  /** Where the client PUTs the file. */
  readonly url: string;
}

export interface MuxClient {
  /**
   * A direct upload URL for one video. `passthrough` (our media ID) comes back in every webhook of
   * the asset, so events can be matched even before the asset ID is known.
   */
  createDirectUpload(input: {
    passthrough: string;
    corsOrigin: string;
    timeoutSeconds: number;
  }): Promise<MuxDirectUpload>;
}

/** Injection token; `null` when Mux is not configured (video uploads then answer 503). */
export const MUX_CLIENT = Symbol('MUX_CLIENT');

interface MuxUploadResponse {
  data?: { id?: unknown; url?: unknown };
}

export class MuxHttpClient implements MuxClient {
  constructor(
    private readonly tokenId: string,
    private readonly tokenSecret: string,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly baseUrl = 'https://api.mux.com',
  ) {}

  async createDirectUpload(input: {
    passthrough: string;
    corsOrigin: string;
    timeoutSeconds: number;
  }): Promise<MuxDirectUpload> {
    const response = await this.fetchFn(`${this.baseUrl}/video/v1/uploads`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${this.tokenId}:${this.tokenSecret}`).toString('base64')}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        cors_origin: input.corsOrigin,
        timeout: input.timeoutSeconds,
        new_asset_settings: {
          passthrough: input.passthrough,
          playback_policy: ['public'],
          video_quality: 'basic',
          max_resolution_tier: '1080p',
          // No static MP4 renditions and no master access are requested: only the transcoded
          // stream (which carries no camera or location metadata) is ever served.
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new Error(`Mux create upload failed with HTTP ${String(response.status)}`);
    }
    const body = (await response.json()) as MuxUploadResponse;
    const id = body.data?.id;
    const url = body.data?.url;
    if (typeof id !== 'string' || typeof url !== 'string') {
      throw new Error('Mux create upload returned no upload ID or URL');
    }
    return { id, url };
  }
}
