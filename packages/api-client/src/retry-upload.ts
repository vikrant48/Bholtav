import { MediaUploadError, wait } from './media-upload-error.js';

/** Read through a call so TypeScript does not keep a narrowed `aborted` across awaits. */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

export interface RetryUploadOptions {
  /** Tries in total, including the first. Default 3. */
  readonly attempts?: number;
  /** Wait before the second try; doubles before each further try. Default 1 s. */
  readonly baseDelayMs?: number;
  readonly signal?: AbortSignal;
}

/**
 * Runs an upload, and runs it again (after 1 s, then 2 s, …) when it fails with a retriable
 * `MediaUploadError` (network problems, server or storage errors). Errors the server reports about
 * the file itself, aborts and anything else are thrown at once. `fn` gets the attempt number
 * (1, 2, …) and must start the upload from the beginning.
 *
 * ```ts
 * const media = await retryUpload(() => uploadImage({ client, purpose, file, signal }), { signal });
 * ```
 */
export async function retryUpload<T>(
  fn: (attempt: number) => Promise<T>,
  options: RetryUploadOptions = {},
): Promise<T> {
  const attempts = Math.max(1, Math.floor(options.attempts ?? 3));
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 1000);
  const { signal } = options;
  for (let attempt = 1; ; attempt += 1) {
    if (signal !== undefined && isAborted(signal)) throw signal.reason as Error;
    try {
      return await fn(attempt);
    } catch (error) {
      const retriable = error instanceof MediaUploadError && error.retriable;
      if (!retriable || attempt >= attempts || isAborted(signal)) throw error;
      await wait(baseDelayMs * 2 ** (attempt - 1), signal);
    }
  }
}
