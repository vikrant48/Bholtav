import { Inject, Injectable, type OnApplicationShutdown, type Provider } from '@nestjs/common';
import { createSearchClient, type SearchClient } from '@bholtav/search';
import { ENV, type Env } from '../config/env.js';

/** Injection token for the process-wide OpenSearch client (read-only use in the API). */
export const SEARCH_CLIENT = Symbol('SEARCH_CLIENT');

export const searchClientProvider: Provider = {
  provide: SEARCH_CLIENT,
  inject: [ENV],
  useFactory: (env: Env): SearchClient =>
    createSearchClient({
      url: env.OPENSEARCH_URL,
      requestTimeoutMs: env.SEARCH_REQUEST_TIMEOUT_MS,
      // One retry at most: a search must answer quickly or fail (503) so the app can retry.
      maxRetries: 1,
      ...(env.OPENSEARCH_USERNAME !== undefined && env.OPENSEARCH_PASSWORD !== undefined
        ? { username: env.OPENSEARCH_USERNAME, password: env.OPENSEARCH_PASSWORD }
        : {}),
    }),
};

/** Closes the client's connections on shutdown. */
@Injectable()
export class SearchClientShutdown implements OnApplicationShutdown {
  constructor(@Inject(SEARCH_CLIENT) private readonly client: SearchClient) {}

  async onApplicationShutdown(): Promise<void> {
    await this.client.close();
  }
}
