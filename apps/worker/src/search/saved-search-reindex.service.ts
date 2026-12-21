import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  createSavedSearchesIndex,
  deleteUnusedSavedSearchesIndices,
  type SearchClient,
  switchSavedSearchesAlias,
} from '@bholtav/search';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env.js';
import { REDIS } from '../redis/redis.module.js';
import {
  CATCH_UP_MARGIN_MS,
  type ReindexResult,
  ReindexAlreadyRunningError,
} from './listing-reindex.service.js';
import { acquireReindexLock } from './reindex-lock.js';
import { SEARCH_CLIENT } from './search-client.provider.js';
import { SearchRepository } from './search.repository.js';
import { SavedSearchIndexRepository } from './saved-search-index.repository.js';
import { SavedSearchIndexer } from './saved-search-indexer.service.js';

/**
 * Full rebuild of the saved-searches percolator index without downtime (Step 13), the same way as
 * the listings reindex: a new index from every saved search with alerts on, an atomic alias switch,
 * then a catch-up of the saved searches changed meanwhile, then the old index is deleted.
 *
 * Needed for the first fill, and whenever the saved-searches or listings index version changes
 * (percolator queries are parsed against the listing fields of their own index). One run at a time.
 */
@Injectable()
export class SavedSearchReindexService {
  private readonly logger = new Logger('SavedSearchReindex');

  constructor(
    @Inject(SEARCH_CLIENT) private readonly client: SearchClient,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
    private readonly searchRepository: SearchRepository,
    private readonly repository: SavedSearchIndexRepository,
    private readonly indexer: SavedSearchIndexer,
  ) {}

  async reindex(): Promise<ReindexResult> {
    const prefix = this.env.OPENSEARCH_INDEX_PREFIX;
    const batchSize = this.env.SEARCH_REINDEX_BATCH_SIZE;
    const lock = await acquireReindexLock(
      this.redis,
      `search:saved-searches-reindex-lock:${prefix}`,
    );
    if (lock === undefined) throw new ReindexAlreadyRunningError('saved searches');

    const started = performance.now();
    try {
      const startedAt = await this.searchRepository.now();
      const index = await createSavedSearchesIndex(this.client, prefix, {
        replicas: this.env.OPENSEARCH_REPLICAS,
      });
      this.logger.log(`Building ${index}`);

      let indexed = 0;
      try {
        await this.client.indices.putSettings({
          index,
          body: { index: { refresh_interval: '-1' } },
        });
        const target = { index, isAlias: false };
        for (let afterId: string | null = null; ;) {
          await lock.extend();
          const ids = await this.repository.enabledIdsAfter(afterId, batchSize);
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

      const previous = await switchSavedSearchesAlias(this.client, prefix, index);
      this.logger.log(`Alias now points at ${index} (was ${previous.join(', ') || 'none'})`);

      // Replay every saved search with an event since the start (created, changed or deleted).
      let caughtUp = 0;
      const since = new Date(startedAt.getTime() - CATCH_UP_MARGIN_MS);
      for (let afterEventId: string | null = null; ;) {
        await lock.extend();
        const changes = await this.repository.changesSince(since, afterEventId, batchSize);
        if (changes.length === 0) break;
        const ids = [...new Set(changes.map((change) => change.savedSearchId))];
        await this.indexer.sync(ids);
        caughtUp += ids.length;
        afterEventId = changes[changes.length - 1]?.eventId ?? null;
      }

      const removedIndices = await deleteUnusedSavedSearchesIndices(this.client, prefix);
      const result: ReindexResult = {
        index,
        indexed,
        caughtUp,
        removedIndices,
        durationMs: Math.round(performance.now() - started),
      };
      this.logger.log(
        `Reindexed ${String(indexed)} saved searches into ${index} (${String(caughtUp)} caught ` +
          `up, ${String(removedIndices.length)} old indices removed) in ${String(result.durationMs)} ms`,
      );
      return result;
    } finally {
      await lock.release();
    }
  }
}
