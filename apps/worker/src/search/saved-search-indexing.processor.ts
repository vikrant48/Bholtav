import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleInit,
} from '@nestjs/common';
import type { OutboxEventMessage } from '@bholtav/db';
import {
  ensureSavedSearchesAlias,
  isCurrentSavedSearchesIndex,
  LISTINGS_INDEX_VERSION,
  SAVED_SEARCHES_INDEX_VERSION,
  savedSearchesAliasTargets,
  type SearchClient,
} from '@bholtav/search';
import type { Job } from 'bullmq';
import { ENV, type Env } from '../config/env.js';
import { QueueService } from '../queue/queue.service.js';
import { ReindexAlreadyRunningError } from './listing-reindex.service.js';
import { SEARCH_CLIENT } from './search-client.provider.js';
import { SavedSearchIndexer } from './saved-search-indexer.service.js';
import { SavedSearchReindexService } from './saved-search-reindex.service.js';

/** Queue fed by the outbox relay with `saved_search.*` events (routes in outbox.routes.ts). */
export const SAVED_SEARCH_INDEXING_QUEUE = 'saved-search-indexing';
/** Job on the same queue that rebuilds the whole saved-searches index. */
export const REINDEX_SAVED_SEARCHES_JOB = 'reindex-saved-searches';

const RETRIES = { attempts: 8, backoff: { type: 'exponential', delay: 5_000 } } as const;

/** Whether the alias points only at indices built for the current index versions. */
export function savedSearchesIndexIsCurrent(prefix: string, targets: readonly string[]): boolean {
  return targets.length > 0 && targets.every((index) => isCurrentSavedSearchesIndex(prefix, index));
}

/**
 * Makes sure the saved-searches alias exists before it is written or percolated. When it had to be
 * created (first start, wiped cluster), or the index behind it was built for older index versions
 * (e.g. the listings mapping changed), a full rebuild from PostgreSQL is queued. Remembered once it
 * succeeded; retried on the next call if it failed.
 */
@Injectable()
export class SavedSearchesIndexGuard {
  private readonly logger = new Logger('SavedSearchesIndex');
  private ready: Promise<void> | undefined;

  constructor(
    @Inject(SEARCH_CLIENT) private readonly client: SearchClient,
    @Inject(ENV) private readonly env: Env,
    private readonly queues: QueueService,
  ) {}

  ensureReady(): Promise<void> {
    this.ready ??= (async () => {
      const prefix = this.env.OPENSEARCH_INDEX_PREFIX;
      const created = await ensureSavedSearchesAlias(this.client, prefix, {
        replicas: this.env.OPENSEARCH_REPLICAS,
      });
      const stale =
        !created &&
        !savedSearchesIndexIsCurrent(prefix, await savedSearchesAliasTargets(this.client, prefix));
      if (!created && !stale) return;
      this.logger.log(
        created
          ? 'Created the saved-searches index; queued a rebuild to fill it'
          : 'The saved-searches index was built for older index versions; queued a rebuild',
      );
      await this.queues.queue(SAVED_SEARCH_INDEXING_QUEUE).add(
        REINDEX_SAVED_SEARCHES_JOB,
        {},
        {
          // One rebuild per index version, even when several workers start at once.
          jobId: `${REINDEX_SAVED_SEARCHES_JOB}-v${String(SAVED_SEARCHES_INDEX_VERSION)}-l${String(LISTINGS_INDEX_VERSION)}`,
          attempts: 3,
          backoff: { type: 'exponential', delay: 30_000 },
          removeOnComplete: true,
          removeOnFail: 100,
        },
      );
    })().catch((error: unknown) => {
      this.ready = undefined;
      throw error;
    });
    return this.ready;
  }
}

export type SavedSearchIndexJobResult =
  | { readonly skipped: true; readonly reason: string }
  | { readonly skipped: false; readonly indexed: number; readonly deleted: number }
  | { readonly skipped: false; readonly reindexed: number };

/** Keeps the saved-searches percolator index in step with the database (Step 13). */
@Injectable()
export class SavedSearchIndexingProcessor implements OnModuleInit, OnApplicationBootstrap {
  private readonly logger = new Logger('SavedSearchIndexing');

  constructor(
    private readonly queues: QueueService,
    private readonly guard: SavedSearchesIndexGuard,
    private readonly indexer: SavedSearchIndexer,
    private readonly reindexer: SavedSearchReindexService,
  ) {}

  /** Retries for the jobs the outbox relay adds (it starts at bootstrap, after this). */
  onModuleInit(): void {
    this.queues.setJobDefaults(SAVED_SEARCH_INDEXING_QUEUE, RETRIES);
  }

  async onApplicationBootstrap(): Promise<void> {
    this.queues.createWorker(
      SAVED_SEARCH_INDEXING_QUEUE,
      (job: Job<OutboxEventMessage>) => this.handle(job),
      { concurrency: 8 },
    );
    // OpenSearch may still be starting: then the first job creates the alias instead.
    await this.guard.ensureReady().catch((error: unknown) => {
      this.logger.warn(
        `OpenSearch not ready at start-up (${error instanceof Error ? error.message : String(error)})`,
      );
    });
  }

  async handle(job: Job<OutboxEventMessage>): Promise<SavedSearchIndexJobResult> {
    await this.guard.ensureReady();
    if (job.name === REINDEX_SAVED_SEARCHES_JOB) {
      try {
        return { skipped: false, reindexed: (await this.reindexer.reindex()).indexed };
      } catch (error) {
        if (error instanceof ReindexAlreadyRunningError) {
          return { skipped: true, reason: 'reindex already running' };
        }
        throw error;
      }
    }
    if (job.data.aggregateType !== 'saved_search') {
      throw new Error(`Unknown job ${job.name} (${job.data.aggregateType})`);
    }
    const result = await this.indexer.sync([job.data.aggregateId]);
    return { skipped: false, indexed: result.indexed, deleted: result.deleted };
  }
}
