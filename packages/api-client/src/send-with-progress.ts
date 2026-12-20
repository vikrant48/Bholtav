import { MediaUploadError } from './media-upload-error.js';

/**
 * A callback slot typed with method bivariance, so the platform's XMLHttpRequest (whose handlers
 * take a `ProgressEvent`) fits `XhrLike`.
 */
type Handler<E> = { bivarianceHack(event: E): void }['bivarianceHack'];

/** What an upload progress event carries. */
export interface XhrProgressEvent {
  readonly lengthComputable: boolean;
  readonly loaded: number;
  readonly total: number;
}

/**
 * A request body XMLHttpRequest can send in browsers and in React Native. In React Native a local
 * file can also be sent without reading it into memory as `{ uri, name, type }` (cast to `Blob`,
 * the same way React Native's FormData takes files).
 */
export type XhrBody = Blob | FormData | ArrayBuffer | string;

/** The part of XMLHttpRequest that `sendWithProgress` uses (a fake can stand in for tests). */
export interface XhrLike {
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(body: XhrBody): void;
  abort(): void;
  readonly status: number;
  readonly upload: { onprogress: Handler<XhrProgressEvent> | null };
  onload: Handler<unknown> | null;
  onerror: Handler<unknown> | null;
  ontimeout: Handler<unknown> | null;
}

/** Creates the XMLHttpRequest for one request. */
export type XhrFactory = () => XhrLike;

/** XMLHttpRequest exists in browsers and React Native (fetch has no upload progress in either). */
export const defaultXhrFactory: XhrFactory = () => new XMLHttpRequest();

export interface SendWithProgressOptions {
  readonly method: 'POST' | 'PUT';
  readonly body: XhrBody;
  readonly headers?: Readonly<Record<string, string>>;
  /** Called with the fraction sent so far, from 0 to 1. */
  readonly onProgress?: (fraction: number) => void;
  readonly signal?: AbortSignal;
  /** Default: the platform's XMLHttpRequest. */
  readonly createXhr?: XhrFactory;
}

/**
 * Sends a body with upload progress (XMLHttpRequest: browsers and React Native). Resolves with the
 * HTTP status once the response has arrived, whatever the status.
 *
 * @throws MediaUploadError `common.error.network` (retriable) when no response arrived.
 * @throws the abort reason when `signal` aborts.
 */
export function sendWithProgress(
  url: string,
  options: SendWithProgressOptions,
): Promise<{ readonly status: number }> {
  const { signal, onProgress } = options;
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(signal.reason as Error);
      return;
    }
    const xhr = (options.createXhr ?? defaultXhrFactory)();
    let settled = false;
    const finish = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      outcome();
    };
    const onAbort = () => {
      finish(() => {
        reject(signal?.reason as Error);
      });
      xhr.abort();
    };
    const networkError = () => {
      finish(() => {
        reject(new MediaUploadError('common.error.network', true));
      });
    };

    xhr.open(options.method, url);
    for (const [name, value] of Object.entries(options.headers ?? {})) {
      xhr.setRequestHeader(name, value);
    }
    if (onProgress !== undefined) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          onProgress(Math.min(1, Math.max(0, event.loaded / event.total)));
        }
      };
    }
    xhr.onload = () => {
      const status = xhr.status;
      // Some platforms report a failed connection as a "load" with status 0.
      if (status === 0) {
        networkError();
        return;
      }
      finish(() => {
        if (status >= 200 && status < 300) onProgress?.(1);
        resolve({ status });
      });
    };
    xhr.onerror = networkError;
    xhr.ontimeout = networkError;
    signal?.addEventListener('abort', onAbort, { once: true });
    xhr.send(options.body);
  });
}
