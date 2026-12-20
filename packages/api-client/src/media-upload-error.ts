/**
 * An upload failed. `code` is a stable error code the apps translate (an API code such as
 * `media.unsupported_type` or `validation.media.too_large`, `common.error.network`, or
 * `common.error.unexpected`). `retriable` tells whether trying the same upload again may work
 * (network problems, server or storage errors), as opposed to a file the server refuses.
 */
export class MediaUploadError extends Error {
  constructor(
    readonly code: string,
    readonly retriable = false,
  ) {
    super(code);
    this.name = 'MediaUploadError';
  }
}

/** The translatable code of an API error body. */
export function errorCodeOf(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const { message, issues } = error as { message?: unknown; issues?: unknown };
    // Validation errors carry per-field codes; the first one says what is wrong with the file.
    if (Array.isArray(issues)) {
      const first: unknown = issues[0];
      if (typeof first === 'object' && first !== null) {
        const code = (first as { message?: unknown }).message;
        if (typeof code === 'string') return code;
      }
    }
    if (typeof message === 'string') return message;
  }
  return 'common.error.unexpected';
}

/** Server errors and timeouts may pass on a second try; anything else in 4xx will not. */
export function isRetriableStatus(status: number): boolean {
  return status >= 500 || status === 408;
}

/**
 * Turns a failed generated-SDK call into the error to throw: the abort reason when the caller
 * aborted, a retriable network error when there was no response, otherwise the API's code.
 */
export function apiCallError(
  result: { readonly error: unknown; readonly response?: Response | undefined },
  signal: AbortSignal | undefined,
): unknown {
  if (signal?.aborted === true) return signal.reason;
  // The generated client resolves with no response when fetch itself failed (offline, DNS, …).
  const { response } = result;
  if (response === undefined) return new MediaUploadError('common.error.network', true);
  return new MediaUploadError(errorCodeOf(result.error), isRetriableStatus(response.status));
}

/** Resolves after `ms`, or rejects with the abort reason. */
export function wait(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(signal.reason as Error);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason as Error);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
