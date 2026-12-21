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
 * An OpenSearch client. Local development and tests use plain HTTP (security plugin disabled).
 * TODO(Step 21): AWS OpenSearch Service with IAM (SigV4) signing instead of basic auth.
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
