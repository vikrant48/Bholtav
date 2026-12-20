import { type Client, createClient, createConfig } from './generated/client/index.js';

/**
 * `http(s)://host[:port][/path]`: a host name or IPv4 (`[A-Za-z0-9.-]`) or a bracketed IPv6 address,
 * an optional port and an optional path prefix (e.g. behind a reverse proxy). No user info, query or
 * fragment. Parsed with a regular expression rather than `URL`, so it behaves the same in Node,
 * browsers and React Native (whose `URL` is a partial polyfill).
 */
const BASE_URL =
  /^https?:\/\/(?:[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?(?:\/[^\s?#]*)?$/i;

/** Options for {@link createApiClient}. */
export interface ApiClientOptions {
  /**
   * Origin of the Bholtav API, e.g. `http://localhost:4000` or `https://api.example.com`, optionally
   * with a path prefix (`https://example.com/api`). Do not include `/v1`: every path in the OpenAPI
   * document already starts with it. Throws a `TypeError` for anything else.
   */
  baseUrl: string;
  /** Custom fetch implementation (tests, Next.js fetch caching options, instrumentation). */
  fetch?: typeof globalThis.fetch;
  /** Headers sent with every request (e.g. Accept-Language for Hindi responses later). */
  headers?: Record<string, string>;
}

/**
 * Creates an API client instance. Pass it to the generated SDK functions / query options as
 * `{ client }` instead of configuring the generated global client, so server-side code (Next.js)
 * never shares configuration between requests.
 */
export function createApiClient(options: ApiClientOptions): Client {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  if (!BASE_URL.test(baseUrl)) {
    throw new TypeError(
      `createApiClient: baseUrl must be an absolute http(s) URL without query or fragment, got "${baseUrl}"`,
    );
  }
  if (/\/v\d+$/i.test(baseUrl)) {
    throw new TypeError(
      `createApiClient: baseUrl must not end with the API version (paths already start with /v1), got "${baseUrl}"`,
    );
  }
  return createClient(
    createConfig({
      baseUrl,
      ...(options.fetch ? { fetch: options.fetch } : {}),
      ...(options.headers ? { headers: options.headers } : {}),
    }),
  );
}
