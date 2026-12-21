import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  createListingsIndex,
  deleteUnusedListingsIndices,
  type SearchClient,
  switchListingsAlias,
} from '@bholtav/search';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env.js';
import { REDIS } from '../redis/redis.module.js';
import { ListingIndexer } from './listing-indexer.service.js';
import { acquireReindexLock } from './reindex-lock.js';
import { SEARCH_CLIENT } from './search-client.provider.js';
import { SearchRepository } from './search.repository.js';

/**
 * Catch-up starts this long before the reindex started: a transaction that committed just after
 * the start may carry an `updated_at` (its start time) slightly earlier.
 */
export const CATCH_UP_MARGIN_MS = 60_000;

export interface ReindexResult {
  readonly index: string;
  readonly indexed: number;
  readonly caughtUp: number;
  readonly removedIndices: readonly string[];
  readonly durationMs: number;
}

/** Thrown when another reindex holds the lock. */
export class ReindexAlreadyRunningError extends Error {
  constructor(what: 'listings' | 'saved searches' = 'listings') {
    super(`A ${what} reindex is already running`);
    this.name = 'ReindexAlreadyRunningError';
  }
}

/**
 * Full reindex without downtime: build a new index from every active listing in the database,
 * point the alias at it in one step, then replay listings changed meanwhile (the live index got
 * those changes from outbox events, the new one may have missed them) and delete the old index.
 * Searches keep using the old index until the switch.
 *
 * Used for the first fill of an empty cluster, after a mapping change (new index version), and
 * to repair drift. One run at a time (Redis lock).
 */
@Injectable()
export class ListingReindexService {
  private readonly logger = new Logger('ListingReindex');

  constructor(
    @Inject(SEARCH_CLIENT) private readonly client: SearchClient,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
    private readonly repository: SearchRepository,
    private readonly indexer: ListingIndexer,
  ) {}

  async reindex(): Promise<ReindexResult> {
    const prefix = this.env.OPENSEARCH_INDEX_PREFIX;
    const lock = await acquireReindexLock(this.redis, `search:reindex-lock:${prefix}`);
    if (lock === undefined) throw new ReindexAlreadyRunningError();
    const extendLock = (): Promise<void> => lock.extend();

    const started = performance.now();
    try {
      const startedAt = await this.repository.now();
      const index = await createListingsIndex(this.client, prefix, {
        replicas: this.env.OPENSEARCH_REPLICAS,
      });
      this.logger.log(`Building ${index}`);

      let indexed = 0;
      try {
        // No refreshes while filling: much faster, and nobody searches this index yet.
        await this.client.indices.putSettings({
          index,
          body: { index: { refresh_interval: '-1' } },
        });
        const target = { index, isAlias: false };
        for (let afterId: string | null = null; ;) {
          await extendLock();
          const ids = await this.repository.activeIdsAfter(
            afterId,
            this.env.SEARCH_REINDEX_BATCH_SIZE,
          );
          if (ids.length === 0) break;
          indexed += (await this.indexer.write(target, ids)).indexed;
          afterId = ids[ids.length - 1] ?? null;
        }
        await this.client.indices.putSettings({
          index,
          body: { index: { refresh_interval: '1s' } },
        });
        await this.client.indices.refresh({ index });
      } catch (error) {
        await this.client.indices.delete({ index }).catch(() => undefined);
        throw error;
      }

      const previous = await switchListingsAlias(this.client, prefix, index);
      this.logger.log(`Alias now points at ${index} (was ${previous.join(', ') || 'none'})`);

      let caughtUp = 0;
      const since = new Date(startedAt.getTime() - CATCH_UP_MARGIN_MS);
      for (let afterId: string | null = null; ;) {
        await extendLock();
        const ids = await this.repository.changedSinceAfter(
          since,
          afterId,
          this.env.SEARCH_REINDEX_BATCH_SIZE,
        );
        if (ids.length === 0) break;
        await this.indexer.sync(ids);
        caughtUp += ids.length;
        afterId = ids[ids.length - 1] ?? null;
      }

      const removedIndices = await deleteUnusedListingsIndices(this.client, prefix);
      const result: ReindexResult = {
        index,
        indexed,
        caughtUp,
        removedIndices,
        durationMs: Math.round(performance.now() - started),
      };
      this.logger.log(
        `Reindexed ${String(indexed)} listings into ${index} (${String(caughtUp)} caught up, ` +
          `${String(removedIndices.length)} old indices removed) in ${String(result.durationMs)} ms`,
      );
      return result;
    } finally {
      await lock.release();
    }
  }
}
