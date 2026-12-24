import { Client, errors } from '@opensearch-project/opensearch';

export type SearchClient = Client;

export interface SearchClientOptions {
  readonly url: string;
  readonly username?: string | undefined;
  readonly password?: string | undefined;
  /** Per-request timeout. Default 10 s. */
  readonly requestTimeoutMs?: number;
  /** Retries on connection errors and timeouts. Default 2 (the API uses fewer: latency). */
  readonly maxRetries?: number;
}

/**
 * An OpenSearch client. Local development, tests and the single production server (brief 8.27)
 * use plain HTTP on a private network (security plugin disabled).
 * TODO(AWS move, brief 8.27): AWS OpenSearch Service with IAM (SigV4) signing.
 */
export function createSearchClient(options: SearchClientOptions): SearchClient {
  return new Client({
    node: options.url,
    ...(options.username !== undefined && options.password !== undefined
      ? { auth: { username: options.username, password: options.password } }
      : {}),
    requestTimeout: options.requestTimeoutMs ?? 10_000,
    maxRetries: options.maxRetries ?? 2,
  });
}

/** The HTTP status of an OpenSearch error response, or undefined for other errors. */
export function searchErrorStatus(error: unknown): number | undefined {
  return error instanceof errors.ResponseError ? error.statusCode : undefined;
}

/** The OpenSearch error type (e.g. `resource_already_exists_exception`), or undefined. */
export function searchErrorType(error: unknown): string | undefined {
  if (!(error instanceof errors.ResponseError)) return undefined;
  const body: unknown = error.body;
  if (typeof body !== 'object' || body === null || !('error' in body)) return undefined;
  const detail: unknown = body.error;
  if (typeof detail !== 'object' || detail === null || !('type' in detail)) return undefined;
  return typeof detail.type === 'string' ? detail.type : undefined;
}
