import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleInit,
} from '@nestjs/common';
import type { OutboxEventMessage } from '@bholtav/db';
import { ensureListingsAlias, INDEXED_LISTING_STATUSES, type SearchClient } from '@bholtav/search';
import type { Job } from 'bullmq';
import { ENV, type Env } from '../config/env.js';
import { QueueService } from '../queue/queue.service.js';
import { ListingIndexer } from './listing-indexer.service.js';
import { ListingReindexService, ReindexAlreadyRunningError } from './listing-reindex.service.js';
import { SEARCH_CLIENT } from './search-client.provider.js';

/** Queue fed by the outbox relay with listing events (routes in outbox.routes.ts). */
export const SEARCH_INDEXING_QUEUE = 'search-indexing';
/** Job on the same queue that rebuilds the whole listings index. */
export const REINDEX_LISTINGS_JOB = 'reindex-listings';

const RETRIES = { attempts: 8, backoff: { type: 'exponential', delay: 5_000 } } as const;

/**
 * Whether an event can change the index. Only listings that are, or just were, active are in it
 * (user decision, Step 10): a draft autosave or a rejection of a never-published listing is
 * skipped without reading the database.
 */
export function eventAffectsIndex(payload: Readonly<Record<string, unknown>>): boolean {
  return [payload['status'], payload['previousStatus']].some(
    (status) => typeof status === 'string' && INDEXED_LISTING_STATUSES.includes(status),
  );
}

export type SearchJobResult =
  | { readonly skipped: true; readonly reason: string }
  | { readonly skipped: false; readonly indexed: number; readonly deleted: number }
  | { readonly skipped: false; readonly reindexed: number };

/** Keeps the OpenSearch listings index in step with the database (brief Step 10). */
@Injectable()
export class SearchProcessor implements OnModuleInit, OnApplicationBootstrap {
  private readonly logger = new Logger('SearchIndexing');
  private aliasReady: Promise<void> | undefined;

  constructor(
    @Inject(SEARCH_CLIENT) private readonly client: SearchClient,
    @Inject(ENV) private readonly env: Env,
    private readonly queues: QueueService,
    private readonly indexer: ListingIndexer,
    private readonly reindexer: ListingReindexService,
  ) {}

  /** Retries for the jobs the outbox relay adds (it starts at bootstrap, after this). */
  onModuleInit(): void {
    this.queues.setJobDefaults(SEARCH_INDEXING_QUEUE, RETRIES);
  }

  async onApplicationBootstrap(): Promise<void> {
    this.queues.createWorker(
      SEARCH_INDEXING_QUEUE,
      (job: Job<OutboxEventMessage>) => this.handle(job),
      { concurrency: 8 },
    );
    // OpenSearch may still be starting: then the first job creates the alias instead.
    await this.ensureAlias().catch((error: unknown) => {
      this.logger.warn(
        `OpenSearch not ready at start-up (${error instanceof Error ? error.message : String(error)})`,
      );
    });
  }

  async handle(job: Job<OutboxEventMessage>): Promise<SearchJobResult> {
    await this.ensureAlias();
    if (job.name === REINDEX_LISTINGS_JOB) {
      try {
        return { skipped: false, reindexed: (await this.reindexer.reindex()).indexed };
      } catch (error) {
        if (error instanceof ReindexAlreadyRunningError) {
          return { skipped: true, reason: 'reindex already running' };
        }
        throw error;
      }
    }
    if (job.data.aggregateType !== 'listing') {
      throw new Error(`Unknown job ${job.name} (${job.data.aggregateType})`);
    }
    if (!eventAffectsIndex(job.data.payload)) {
      return { skipped: true, reason: 'listing not indexed before or after' };
    }
    const result = await this.indexer.sync([job.data.aggregateId]);
    return { skipped: false, indexed: result.indexed, deleted: result.deleted };
  }

  /**
   * Creates the alias (and an empty index) the first time, then queues a full reindex to fill
   * it. Remembered once it succeeded; retried on the next job if it failed.
   */
  private ensureAlias(): Promise<void> {
    this.aliasReady ??= (async () => {
      const created = await ensureListingsAlias(this.client, this.env.OPENSEARCH_INDEX_PREFIX, {
        replicas: this.env.OPENSEARCH_REPLICAS,
      });
      if (created) {
        this.logger.log('Created the listings index; queued a full reindex to fill it');
        await this.queues.queue(SEARCH_INDEXING_QUEUE).add(
          REINDEX_LISTINGS_JOB,
          {},
          {
            jobId: `${REINDEX_LISTINGS_JOB}-initial`,
            attempts: 3,
            removeOnComplete: true,
            removeOnFail: 100,
          },
        );
      }
    })().catch((error: unknown) => {
      this.aliasReady = undefined;
      throw error;
    });
    return this.aliasReady;
  }
}
